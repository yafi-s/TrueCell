"""Runtime settings for the TrueCell demo API.

Everything is driven by environment variables so tests can point the app at a
fixture data directory and turn the simulated streaming delay off.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DATA_DIR = BACKEND_DIR / "data"

# FR-4: PNG or JPEG up to 20 MB.
MAX_UPLOAD_BYTES = 20 * 1024 * 1024

# NFR (Dependability): the classifier must reach 90% confidence or say so.
DEFAULT_CONFIDENCE_THRESHOLD = 0.90


@dataclass(frozen=True)
class Settings:
    data_dir: Path = DEFAULT_DATA_DIR
    # Seconds between streamed analysis stages. The real model answers in
    # milliseconds; the delay only exists so the UI can show progress.
    stream_delay: float = 0.55
    max_upload_bytes: int = MAX_UPLOAD_BYTES


def load_settings() -> Settings:
    return Settings(
        data_dir=Path(os.environ.get("TRUECELL_DATA_DIR", DEFAULT_DATA_DIR)),
        stream_delay=float(os.environ.get("TRUECELL_STREAM_DELAY", "0.55")),
    )
