"""FR-4: the program accepts PNG or JPEG images up to 20 MB."""

import io

import pytest
from PIL import Image

from app.validation import UploadRejected, detect_format, validate_upload


def encode(fmt: str, size=(8, 8)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, (10, 20, 30)).save(buf, format=fmt)
    return buf.getvalue()


@pytest.mark.parametrize("fmt, expected", [("PNG", "png"), ("JPEG", "jpeg")])
def test_accepts_png_and_jpeg(fmt, expected):
    result = validate_upload(encode(fmt, (12, 9)))
    assert result.format == expected
    assert (result.width, result.height) == (12, 9)


@pytest.mark.parametrize("fmt", ["GIF", "BMP", "WEBP"])
def test_rejects_other_image_formats(fmt):
    with pytest.raises(UploadRejected) as err:
        validate_upload(encode(fmt))
    assert err.value.code == "unsupported_format"


def test_rejects_non_image_bytes_even_with_image_name():
    # The extension is irrelevant; only the bytes are inspected.
    with pytest.raises(UploadRejected) as err:
        validate_upload(b"%PDF-1.7 not really an image")
    assert err.value.code == "unsupported_format"


def test_rejects_empty_file():
    with pytest.raises(UploadRejected) as err:
        validate_upload(b"")
    assert err.value.code == "empty_file"


def test_size_limit_is_inclusive():
    data = encode("PNG")
    assert validate_upload(data, max_bytes=len(data)).size_bytes == len(data)
    with pytest.raises(UploadRejected) as err:
        validate_upload(data, max_bytes=len(data) - 1)
    assert err.value.code == "too_large"


def test_default_limit_is_20_mb():
    over = b"\x89PNG\r\n\x1a\n" + b"\0" * (20 * 1024 * 1024)
    with pytest.raises(UploadRejected) as err:
        validate_upload(over)
    assert err.value.code == "too_large"
    assert "20.0 MB" in err.value.message


def test_rejects_truncated_image_with_valid_magic():
    data = encode("PNG")[:20]
    with pytest.raises(UploadRejected) as err:
        validate_upload(data)
    assert err.value.code == "corrupt_image"


def test_detect_format():
    assert detect_format(encode("PNG")) == "png"
    assert detect_format(encode("JPEG")) == "jpeg"
    assert detect_format(b"GIF89a") is None
