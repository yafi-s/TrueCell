"""FR-4: accept PNG or JPEG images up to 20 MB.

The file's own bytes decide the format. Extensions and the browser-supplied
content type are easy to spoof, so they are ignored.
"""

from __future__ import annotations

import io
from dataclasses import dataclass

from PIL import Image, UnidentifiedImageError

from .config import MAX_UPLOAD_BYTES

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
JPEG_MAGIC = b"\xff\xd8\xff"


@dataclass
class UploadRejected(Exception):
    code: str
    message: str

    def __str__(self) -> str:  # pragma: no cover - debugging aid
        return f"{self.code}: {self.message}"


@dataclass(frozen=True)
class ValidatedImage:
    format: str  # "png" | "jpeg"
    width: int
    height: int
    size_bytes: int


def detect_format(data: bytes) -> str | None:
    if data.startswith(PNG_MAGIC):
        return "png"
    if data.startswith(JPEG_MAGIC):
        return "jpeg"
    return None


def human_size(n: int) -> str:
    if n >= 1024 * 1024:
        return f"{n / (1024 * 1024):.1f} MB"
    if n >= 1024:
        return f"{n / 1024:.0f} KB"
    return f"{n} B"


def validate_upload(data: bytes, max_bytes: int = MAX_UPLOAD_BYTES) -> ValidatedImage:
    if not data:
        raise UploadRejected("empty_file", "The file is empty.")
    if len(data) > max_bytes:
        raise UploadRejected(
            "too_large",
            f"The file is {human_size(len(data))}; the limit is {human_size(max_bytes)}.",
        )
    fmt = detect_format(data)
    if fmt is None:
        raise UploadRejected("unsupported_format", "Only PNG and JPEG images are accepted.")
    try:
        with Image.open(io.BytesIO(data)) as img:
            img.verify()
        with Image.open(io.BytesIO(data)) as img:
            width, height = img.size
    except (UnidentifiedImageError, OSError, SyntaxError) as exc:
        raise UploadRejected("corrupt_image", "The image could not be decoded.") from exc
    return ValidatedImage(format=fmt, width=width, height=height, size_bytes=len(data))
