"""Dataset indexing, de-duplication, leakage-aware splitting and image preprocessing.

Dataset: "Blood Cell Cancer [ALL]" (Kaggle: mohammadamireshraghi/blood-cell-cancer-all-4class),
3,242 peripheral blood smear images in four classes.
"""

from __future__ import annotations

import hashlib
import random
import re
from collections import defaultdict
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterable

import numpy as np
from PIL import Image

KAGGLE_HANDLE = "mohammadamireshraghi/blood-cell-cancer-all-4class"

# Folder name in the Kaggle archive -> (class id, label, short label, malignant, description)
CLASS_FOLDERS: dict[str, tuple[str, str, str, bool, str]] = {
    "Benign": (
        "benign",
        "Benign (hematogones)",
        "Benign",
        False,
        "Normal B-lymphocyte precursors. Common in children and after recovery; not cancerous.",
    ),
    "[Malignant] early Pre-B": (
        "early_pre_b",
        "Early Pre-B ALL",
        "Early Pre-B",
        True,
        "Acute lymphoblastic leukemia, early precursor B-cell blasts.",
    ),
    "[Malignant] Pre-B": (
        "pre_b",
        "Pre-B ALL",
        "Pre-B",
        True,
        "Acute lymphoblastic leukemia, precursor B-cell blasts.",
    ),
    "[Malignant] Pro-B": (
        "pro_b",
        "Pro-B ALL",
        "Pro-B",
        True,
        "Acute lymphoblastic leukemia, pro-B (most immature) blasts.",
    ),
}
CLASS_IDS = [v[0] for v in CLASS_FOLDERS.values()]


def class_table() -> list[dict]:
    return [
        {"id": cid, "label": label, "short": short, "malignant": malignant, "description": desc}
        for cid, label, short, malignant, desc in CLASS_FOLDERS.values()
    ]


@dataclass(frozen=True)
class Item:
    path: str  # relative to the dataset root
    label: int
    group: str
    sha256: str


_GROUP_SUFFIX = re.compile(r"(\s*\(\d+\))?(\s*-\s*Copy)?$", re.IGNORECASE)


def group_key(class_id: str, filename: str) -> str:
    """Images that share a capture name ("Sap_148 (1)", "Sap_148 (7)", "Snap_002 - Copy")
    come from the same smear, so they must land in the same split."""
    stem = Path(filename).stem
    return f"{class_id}/{_GROUP_SUFFIX.sub('', stem).strip().lower()}"


def find_root(base: Path) -> Path:
    """Locate the folder that directly contains the four class folders."""
    for candidate in [base, *base.rglob("*")]:
        if candidate.is_dir() and all((candidate / name).is_dir() for name in CLASS_FOLDERS):
            return candidate
    raise FileNotFoundError(f"No class folders found under {base}")


def index_dataset(
    root: Path, spec=None, groups: dict[str, str] | None = None
) -> tuple[list[Item], list[tuple[str, str]]]:
    """Return unique items plus (kept, dropped) pairs for exact-duplicate files.

    `spec` is a `specimens.Specimen` (default: blood). `groups` maps a relative
    path to a group id; without it, groups come from the capture name.
    """
    if spec is None:
        from .specimens import BLOOD as spec  # lazy: specimens imports this module
    class_ids = spec.class_ids
    items: list[Item] = []
    seen: dict[str, str] = {}
    dropped: list[tuple[str, str]] = []
    for folder, cls in spec.classes.items():
        label = class_ids.index(cls.id)
        paths = sorted([*(root / folder).glob("*.jpg"), *(root / folder).glob("*.jpeg")])
        for path in paths:
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            rel = path.relative_to(root).as_posix()
            if digest in seen:
                dropped.append((seen[digest], rel))
                continue
            seen[digest] = rel
            group = groups[rel] if groups is not None else group_key(cls.id, path.name)
            items.append(Item(rel, label, group, digest))
    return items, dropped


def cap_per_group(items: list[Item], per_group: int, seed: int = 3354) -> list[Item]:
    """Keep at most `per_group` images from each group (LC25000 has 20 near-copies each)."""
    rng = random.Random(seed)
    by_group: dict[str, list[Item]] = defaultdict(list)
    for it in items:
        by_group[it.group].append(it)
    kept: list[Item] = []
    for g in sorted(by_group):
        members = sorted(by_group[g], key=lambda it: it.path)
        rng.shuffle(members)
        kept.extend(members[:per_group])
    return kept


def split_by_group(
    items: Iterable[Item], fractions=(0.7, 0.15, 0.15), seed: int = 3354
) -> dict[str, list[Item]]:
    """Stratified, group-aware split: every group goes wholly to one split, and each
    class is split in roughly the requested proportions."""
    by_class: dict[int, dict[str, list[Item]]] = defaultdict(lambda: defaultdict(list))
    for it in items:
        by_class[it.label][it.group].append(it)

    rng = random.Random(seed)
    out: dict[str, list[Item]] = {"train": [], "val": [], "test": []}
    for label in sorted(by_class):
        groups = sorted(by_class[label].items())
        rng.shuffle(groups)
        total = sum(len(g) for _, g in groups)
        val_target = fractions[1] * total
        test_target = fractions[2] * total
        n_test = n_val = 0
        for _, members in groups:
            if n_test < test_target:
                out["test"].extend(members)
                n_test += len(members)
            elif n_val < val_target:
                out["val"].extend(members)
                n_val += len(members)
            else:
                out["train"].extend(members)
    return out


def splits_to_json(splits: dict[str, list[Item]]) -> dict:
    return {name: [asdict(it) for it in members] for name, members in splits.items()}


def splits_from_json(raw: dict) -> dict[str, list[Item]]:
    return {name: [Item(**it) for it in members] for name, members in raw.items()}


# ---------------------------------------------------------------- preprocessing

# The images carry a "100 pixel" / "200 pixel" scale bar in the bottom-right corner,
# and the bar's size tracks the capture resolution, which differs between classes.
# A model could learn the bar instead of the cells, so it is painted out.
SCALE_BAR_BOX = (0.84, 0.89, 1.0, 1.0)  # x0, y0, x1, y1 as fractions of width/height


def mask_scale_bar(img: np.ndarray) -> np.ndarray:
    h, w = img.shape[:2]
    x0, y0 = int(SCALE_BAR_BOX[0] * w), int(SCALE_BAR_BOX[1] * h)
    out = img.copy()
    # Fill with the median colour of the strip just above the box (smear background).
    strip = img[max(0, y0 - h // 20) : y0, x0:]
    fill = np.median(strip.reshape(-1, img.shape[2]), axis=0) if strip.size else np.array([235, 235, 235])
    out[y0:, x0:] = fill.astype(img.dtype)
    return out


def load_image(path: Path, size: tuple[int, int], mask_bar: bool = True) -> np.ndarray:
    """Load an RGB image, paint out the scale bar (blood smears), and resize to `size` = (width, height)."""
    with Image.open(path) as im:
        arr = np.asarray(im.convert("RGB"))
    if mask_bar:
        arr = mask_scale_bar(arr)
    return np.asarray(Image.fromarray(arr).resize(size, Image.Resampling.BILINEAR))
