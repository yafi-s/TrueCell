"""Unit tests for the ML pipeline pieces that do not need the dataset or a GPU."""

from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np
import pytest
import torch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from truecell_ml.data import (  # noqa: E402
    CLASS_FOLDERS,
    Item,
    SCALE_BAR_BOX,
    group_key,
    index_dataset,
    mask_scale_bar,
    split_by_group,
)
from truecell_ml.model import GradCAM, build_model, fit_temperature  # noqa: E402
from truecell_ml.regions import attention_regions, find_cells, heatmap_rgba, score_regions  # noqa: E402


# ---------------------------------------------------------------- data


@pytest.mark.parametrize(
    "name, expected",
    [
        ("Sap_148 (1).jpg", "pro_b/sap_148"),
        ("Sap_148 (17).jpg", "pro_b/sap_148"),
        ("Snap_002 - Copy.jpg", "pro_b/snap_002"),
        ("Snap_002.jpg", "pro_b/snap_002"),
        ("Snap_0s05.jpg", "pro_b/snap_0s05"),
    ],
)
def test_group_key_collapses_copies_and_numbered_captures(name, expected):
    assert group_key("pro_b", name) == expected


def test_index_drops_exact_duplicates(tmp_path):
    for folder in CLASS_FOLDERS:
        (tmp_path / folder).mkdir()
    folder = next(iter(CLASS_FOLDERS))
    Image.new("RGB", (8, 8), (200, 100, 200)).save(tmp_path / folder / "Snap_001.jpg")
    (tmp_path / folder / "Snap_001 - Copy.jpg").write_bytes((tmp_path / folder / "Snap_001.jpg").read_bytes())
    Image.new("RGB", (8, 8), (10, 100, 200)).save(tmp_path / folder / "Snap_002.jpg")
    items, dropped = index_dataset(tmp_path)
    assert len(items) == 2
    assert len(dropped) == 1


def _items(n_groups: int, per_group: int, labels: int = 2) -> list[Item]:
    out = []
    for label in range(labels):
        for g in range(n_groups):
            for k in range(per_group):
                out.append(Item(f"{label}/{g}-{k}.jpg", label, f"{label}/g{g}", f"{label}{g}{k}"))
    return out


def test_split_keeps_groups_together_and_stratifies():
    items = _items(n_groups=40, per_group=3)
    splits = split_by_group(items, seed=1)
    seen: dict[str, str] = {}
    for name, members in splits.items():
        for it in members:
            assert seen.setdefault(it.group, name) == name, "a group crossed splits"
    assert sum(len(v) for v in splits.values()) == len(items)
    for label in (0, 1):
        n = sum(1 for it in items if it.label == label)
        test_share = sum(1 for it in splits["test"] if it.label == label) / n
        assert 0.1 <= test_share <= 0.25


def test_split_is_deterministic():
    items = _items(20, 2)
    assert split_by_group(items, seed=7) == split_by_group(items, seed=7)


def test_scale_bar_is_painted_out():
    img = np.full((100, 200, 3), 230, np.uint8)
    img[95:98, 180:195] = 0  # a black "scale bar"
    out = mask_scale_bar(img)
    y0, x0 = int(SCALE_BAR_BOX[1] * 100), int(SCALE_BAR_BOX[0] * 200)
    assert out[y0:, x0:].min() > 200
    assert np.array_equal(out[:y0], img[:y0])  # the rest is untouched


# ---------------------------------------------------------------- regions


def synthetic_smear() -> np.ndarray:
    """Pale background, a few pale 'red cells' and two purple 'blasts'."""
    img = np.full((384, 512, 3), (238, 236, 245), np.uint8)
    for cx, cy in [(60, 60), (420, 300), (300, 80)]:
        cv2.circle(img, (cx, cy), 22, (205, 190, 215), -1)  # low-saturation red cells
    cv2.circle(img, (150, 200), 40, (120, 60, 170), -1)  # blast 1
    cv2.circle(img, (360, 180), 30, (130, 70, 180), -1)  # blast 2
    return img


def test_find_cells_locates_stained_cells_only():
    cells = find_cells(synthetic_smear())
    assert len(cells) == 2
    centers = sorted((round((c.bbox[0] + c.bbox[2] / 2) * 512), round((c.bbox[1] + c.bbox[3] / 2) * 384)) for c in cells)
    assert abs(centers[0][0] - 150) < 6 and abs(centers[0][1] - 200) < 6
    assert abs(centers[1][0] - 360) < 6 and abs(centers[1][1] - 180) < 6
    assert all(0 <= x <= 1 and 0 <= y <= 1 for c in cells for x, y in c.polygon)


def test_touching_cells_are_split():
    img = np.full((384, 512, 3), (238, 236, 245), np.uint8)
    cv2.circle(img, (200, 190), 42, (120, 60, 170), -1)
    cv2.circle(img, (272, 190), 38, (120, 60, 170), -1)  # overlaps the first
    cells = sorted(find_cells(img), key=lambda c: c.bbox[0])
    assert len(cells) == 2
    total = sum(int(c.mask.sum()) for c in cells)
    # Both halves together cover the whole blob (no pixels lost to the split).
    assert total >= 0.95 * int(((img != (238, 236, 245)).any(axis=2)).sum())


def test_find_cells_on_blank_field_is_empty():
    assert find_cells(np.full((200, 300, 3), 240, np.uint8)) == []


def test_score_regions_scales_by_attention():
    cells = find_cells(synthetic_smear())
    cam = np.zeros((384, 512), np.float32)
    cv2.circle(cam, (150, 200), 40, 1.0, -1)  # all attention on blast 1
    cv2.circle(cam, (360, 180), 30, 0.2, -1)
    scored = score_regions(cam, cells, top_probability=0.95, top_malignant=True)
    by_x = sorted(scored, key=lambda r: r["bbox"][0])
    assert by_x[0]["confidence"] == pytest.approx(0.95)
    assert by_x[1]["confidence"] == pytest.approx(0.95 * 0.2, abs=0.02)
    assert by_x[0]["suspicious"] and not by_x[1]["suspicious"]
    assert sum(r["attention"] for r in scored) == pytest.approx(1.0, abs=1e-3)


def test_benign_prediction_never_marks_regions_suspicious():
    cells = find_cells(synthetic_smear())
    cam = np.ones((384, 512), np.float32)
    assert not any(r["suspicious"] for r in score_regions(cam, cells, 0.99, top_malignant=False))


def test_attention_regions_outline_hot_spots_strongest_first():
    cam = np.zeros((200, 200), np.float32)
    cv2.circle(cam, (50, 60), 25, 0.6, -1)  # weaker hot spot
    cv2.circle(cam, (140, 130), 30, 1.0, -1)  # strongest hot spot
    cam[5:7, 5:7] = 0.9  # speck: too small to count
    regions = attention_regions(cam, threshold=0.4)
    assert len(regions) == 2
    cx = [r.bbox[0] + r.bbox[2] / 2 for r in regions]
    assert cx[0] > 0.6 and cx[1] < 0.4  # strongest first
    assert all(len(r.polygon) >= 3 for r in regions)


def test_attention_regions_empty_map():
    assert attention_regions(np.zeros((50, 50), np.float32)) == []


def test_heatmap_is_transparent_where_attention_is_cold():
    cam = np.zeros((24, 32), np.float32)
    cam[10:14, 14:18] = 1
    rgba = heatmap_rgba(cam, (64, 48))
    assert rgba.shape == (48, 64, 4)
    assert rgba[0, 0, 3] == 0
    assert rgba[24, 32, 3] > 100


# ---------------------------------------------------------------- model


def test_temperature_never_sharpens():
    logits = torch.tensor([[8.0, -8.0], [-8.0, 8.0]] * 10)  # perfectly separated
    labels = torch.tensor([0, 1] * 10)
    assert fit_temperature(logits, labels) == pytest.approx(1.0)


def test_temperature_softens_overconfident_mistakes():
    logits = torch.tensor([[6.0, -6.0]] * 6 + [[-6.0, 6.0]] * 4)
    labels = torch.tensor([0] * 6 + [0] * 4)  # 40% confidently wrong
    assert fit_temperature(logits, labels) > 1.5


def test_gradcam_returns_probabilities_and_a_normalized_map():
    torch.manual_seed(0)
    model = build_model(4, pretrained=False)
    cam = GradCAM(model)
    pred = cam(torch.randn(1, 3, 64, 96))
    assert pred.probabilities.shape == (4,)
    assert pred.probabilities.sum() == pytest.approx(1.0, abs=1e-5)
    assert pred.cam.shape == (64, 96)
    assert 0.0 <= pred.cam.min() and pred.cam.max() <= 1.0 + 1e-6
