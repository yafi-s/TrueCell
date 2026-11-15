"""Render the deck to a PDF (one page per slide, every build in its final state).

    python presentation/tools/export_pdf.py              # writes the submission PDF
    python presentation/tools/export_pdf.py --png out/   # also keeps one PNG per slide

Needs: pip install playwright pymupdf  (drives your installed Chrome; no browser download).
Slides are rasterised so the 3D layer stacks and gradients print exactly as on screen.
"""

from __future__ import annotations

import argparse
import functools
import http.server
import io
import socketserver
import sys
import threading
from pathlib import Path

import fitz  # PyMuPDF
from PIL import Image
from playwright.sync_api import sync_playwright

DECK = Path(__file__).resolve().parents[1]
OUT_PDF = DECK / "Team_02_SE3354_F26_Project_Class_Presentation.pdf"


def serve(directory: Path) -> tuple[socketserver.TCPServer, int]:
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(directory))
    handler.log_message = lambda *a, **k: None  # type: ignore[assignment]
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--png", type=Path, help="also write slide PNGs to this folder")
    ap.add_argument("--scale", type=float, default=1.5, help="device scale factor (1.5 = 2880x1620)")
    ap.add_argument("--out", type=Path, default=OUT_PDF)
    args = ap.parse_args()

    httpd, port = serve(DECK)
    pages: list[bytes] = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome")
            page = browser.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=args.scale)
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(f"http://127.0.0.1:{port}/index.html?static#/1")
            page.wait_for_function("window.deck && document.fonts.status === 'loaded'")
            page.evaluate(
                "Promise.all([document.fonts.load('400 20px Geist'), document.fonts.load('500 20px Geist'),"
                " document.fonts.load('400 20px \"Geist Mono\"')]).then(() => document.fonts.ready)"
            )
            n = page.evaluate("window.deck.count")
            for i in range(n):
                page.evaluate(f"window.deck.go({i})")
                page.wait_for_timeout(350)
                if not page.evaluate("document.getElementById('persona-name').textContent.trim()"):
                    errors.append(f"slide {i + 1}: presenter name is empty (notes.js failed to load?)")
                png = page.locator("#stage").screenshot()
                pages.append(png)
                if args.png:
                    args.png.mkdir(parents=True, exist_ok=True)
                    (args.png / f"slide-{i + 1:02d}.png").write_bytes(png)
                print(f"  slide {i + 1:2d}/{n}")
            browser.close()
            if errors:
                print("page errors:", *errors, sep="\n  ")
                return 1
    finally:
        httpd.shutdown()

    doc = fitz.open()
    for png in pages:
        im = Image.open(io.BytesIO(png)).convert("RGB")
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=90, optimize=True)
        pg = doc.new_page(width=1920 * 0.5, height=1080 * 0.5)  # 960 x 540 pt, 16:9
        pg.insert_image(pg.rect, stream=buf.getvalue())
    doc.set_metadata({"title": "TrueCell · Team 02 · SE 3354 Final Presentation", "author": "Team 02"})
    doc.save(args.out, deflate=True, garbage=3)
    print(f"wrote {args.out} ({args.out.stat().st_size / 1e6:.1f} MB, {len(pages)} pages)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
