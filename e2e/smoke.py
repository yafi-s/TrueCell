"""End-to-end smoke test of the whole demo workflow in a real browser.

Prerequisites: the API on :8000 and the web app on :5173 are running (see README),
plus `pip install playwright` (it drives your installed Chrome; no browser download).

    python e2e/smoke.py            # headless
    python e2e/smoke.py --headed   # watch it run
"""

from __future__ import annotations

import io
import re
import sys
import zlib
import struct

from playwright.sync_api import Page, expect, sync_playwright

BASE = "http://localhost:5173"
API = "http://localhost:8000"


def tiny_png() -> bytes:
    """A valid 2x2 PNG that is not in the curated sample set."""
    raw = b"\x00\xff\x00\x00\xff\x00\x00" * 2
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def step(msg: str) -> None:
    print(f"  - {msg}")


def run(page: Page) -> None:
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.request.post(f"{API}/api/demo/reset")

    print("Technician uploads and annotates")
    page.goto(f"{BASE}/clinician/new?as=u-hale")
    page.get_by_label("Patient").select_option("P-002")

    step("reject a non-image file (client-side FR-4 check)")
    page.locator("input[type=file]").set_input_files({"name": "notes.txt", "mimeType": "text/plain", "buffer": b"hello"})
    expect(page.get_by_role("alert")).to_contain_text("Only PNG and JPEG")

    step("reject a valid PNG that is not in the demo set (server check)")
    page.locator("input[type=file]").set_input_files({"name": "mine.png", "mimeType": "image/png", "buffer": tiny_png()})
    expect(page.get_by_role("alert")).to_contain_text("curated sample images")

    step("analyze a sample from the tray and watch the stream")
    page.locator(".tray-item").nth(2).click()
    expect(page.get_by_text("Analysis in progress")).to_be_visible()
    expect(page.get_by_text("Running classifier")).to_be_visible(timeout=10_000)
    page.wait_for_url(re.compile(r"/clinician/cases/TC-\d+"), timeout=20_000)
    case_id = page.url.rsplit("/", 1)[-1]
    expect(page.get_by_text("Model output")).to_be_visible()
    step(f"created {case_id}")

    surface = page.get_by_test_id("slide-surface")
    img = surface.bounding_box()
    assert img

    step("click an outlined cell: it gets a box and a note card")
    cell = page.locator(".cell .line").first.bounding_box()
    assert cell
    cell_xy = (cell["x"] + cell["width"] / 2, cell["y"] + cell["height"] / 2)
    page.mouse.click(*cell_xy)
    card = page.get_by_role("dialog", name="New annotation")
    expect(card).to_contain_text("Cell r")
    card.get_by_role("button", name="Blast").click()
    card.get_by_label("Note").fill("Large nucleus, fine chromatin.")
    card.get_by_role("button", name="Add note").click()
    expect(page.locator(".ann-list li")).to_have_count(1)
    expect(page.locator(".ann-list")).to_contain_text("Large nucleus")

    step("drag a box anywhere and attach a note (Ctrl+Enter saves)")
    page.mouse.move(img["x"] + img["width"] * 0.05, img["y"] + img["height"] * 0.55)
    page.mouse.down()
    page.mouse.move(img["x"] + img["width"] * 0.25, img["y"] + img["height"] * 0.8, steps=6)
    page.mouse.up()
    card = page.get_by_role("dialog", name="New annotation")
    card.get_by_label("Note").fill("Smudge artifact, ignore.")
    card.get_by_label("Note").press("Control+Enter")
    expect(page.locator(".ann-list li")).to_have_count(2)

    step("click the boxed cell again: its note opens for editing (FR-7)")
    page.mouse.click(*cell_xy)
    card = page.get_by_role("dialog", name="Edit annotation")
    expect(card.get_by_label("Note")).to_have_value("Large nucleus, fine chromatin.")
    card.get_by_label("Note").fill("Large nucleus, fine chromatin. Edited.")
    card.get_by_role("button", name="Save").click()
    expect(page.locator(".ann-list")).to_contain_text("Edited.")

    step("delete a note from its card")
    page.locator(".ann-row", has_text="Smudge").click()
    page.get_by_role("dialog", name="Edit annotation").get_by_role("button", name="Delete").click()
    expect(page.locator(".ann-list li")).to_have_count(1)

    step("add a patient-visible case note")
    page.get_by_role("button", name="Visible to patient").click()
    page.get_by_label("New note").fill("We will call you to discuss next steps.")
    page.locator(".note-composer").get_by_role("button", name="Add note").click()
    expect(page.locator(".note-list")).to_contain_text("We will call you")

    step("technician cannot sign off; switch to the physician")
    expect(page.get_by_text("Sign-off requires a physician")).to_be_visible()
    page.get_by_role("button", name="Switch to Dr. Elena Park").click()

    print("Physician signs off")
    page.goto(f"{BASE}/clinician/cases/{case_id}")
    step("missing fields are reported (UC-3)")
    page.get_by_role("button", name="Sign and finalize").click()
    expect(page.locator(".field-error")).to_have_count(3)

    step("concur and finalize (FR-8)")
    page.get_by_role("button", name="Concur").click()
    page.get_by_placeholder("Plain-language explanation").fill("Your sample shows changes that need follow-up tests.")
    page.get_by_role("button", name="Sign and finalize").click()
    expect(page.locator(".signed")).to_contain_text("Concurred with model")
    expect(page.locator(".signed")).to_contain_text("u-park")

    step("export the report (FR-10)")
    page.goto(f"{BASE}/report/{case_id}")
    expect(page.get_by_text("Electronically signed")).to_be_visible()
    expect(page.get_by_text("We will call you")).to_be_visible()

    print("Patient sees the signed result")
    page.goto(f"{BASE}/patient?as=u-p-002")
    page.locator(".result-card.ready").first.click()
    expect(page.get_by_text("Notes from your care team")).to_be_visible()
    expect(page.get_by_text("We will call you")).to_be_visible()
    expect(page.get_by_text("Large nucleus")).to_have_count(0)  # annotations stay internal

    step("patient cannot open the clinician workspace (FR-2)")
    page.goto(f"{BASE}/clinician")
    expect(page.get_by_text("This area is for clinicians")).to_be_visible()

    print("Audit trail")
    page.goto(f"{BASE}/clinician/activity?as=u-park")
    expect(page.locator("table")).to_contain_text("Finalized case")
    expect(page.locator("table")).to_contain_text("Rejected upload")

    print("Tissue specimen")
    page.goto(f"{BASE}/clinician/new?as=u-hale")
    page.get_by_label("Patient").select_option("P-005")
    page.get_by_role("button", name="Tissue section").click()

    step("a blood smear is rejected when the specimen type is tissue")
    blood_url = page.evaluate(
        "fetch('/api/samples', {headers: {'X-Demo-User': 'u-hale'}}).then(r => r.json())"
        ".then(s => s.find(x => x.specimen === 'blood').image_url)"
    )
    blood_bytes = page.request.get(BASE + blood_url).body()
    page.locator("input[type=file]").set_input_files({"name": "smear.jpg", "mimeType": "image/jpeg", "buffer": blood_bytes})
    expect(page.get_by_role("alert")).to_contain_text("Blood smear")

    step("analyze a tissue sample from the tray")
    page.locator(".tray-item").first.click()
    expect(page.get_by_text("Mapping regions of interest")).to_be_visible(timeout=10_000)
    page.wait_for_url(re.compile(r"/clinician/cases/TC-\d+"), timeout=20_000)
    expect(page.get_by_text("Regions of interest")).to_be_visible()
    expect(page.locator(".viewer-title")).to_contain_text("Tissue section")

    step("the tissue patient sees a signed biopsy result")
    page.goto(f"{BASE}/patient?as=u-p-005")
    expect(page.locator(".result-card.ready").first).to_contain_text("Tissue section")

    assert not errors, f"page errors: {errors}"


def main() -> int:
    headed = "--headed" in sys.argv
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=not headed, slow_mo=150 if headed else 0)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        try:
            run(page)
        except Exception:
            page.screenshot(path="e2e-failure.png")
            print("FAILED (screenshot: e2e-failure.png)")
            raise
        finally:
            browser.close()
    print("PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
