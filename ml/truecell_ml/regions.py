"""Cell localization and region scoring.

The classifier labels the whole field of view. To give FR-5/FR-6 a per-region
answer we:

1. find stained white cells (blasts, lymphocytes) by colour: their nuclei are
   strongly saturated purple, while red cells and background are pale;
2. measure how much of the Grad-CAM attention falls on each cell;
3. score each cell as  confidence = P(top class) x (cell attention / strongest cell attention).

The top-attention cell therefore carries the image-level confidence and other
cells are scaled down by how little the model looked at them. Grad-CAM is a
coarse explanation, so these scores are an aid for the reviewer, not a
per-cell diagnosis.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np


@dataclass
class CellRegion:
    polygon: list[tuple[float, float]]  # normalized (x, y)
    bbox: tuple[float, float, float, float]  # normalized x, y, w, h
    area: float  # fraction of the image
    mask: np.ndarray  # bool (H, W)


def stained_cell_mask(rgb: np.ndarray) -> np.ndarray:
    """Boolean mask of strongly stained (purple / pink) pixels, holes filled."""
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    sat = hsv[..., 1]
    hue = hsv[..., 0].astype(np.int16)  # OpenCV hue is 0-179
    # Otsu picks the split between pale (background, red cells) and stained pixels;
    # the floor stops it from splitting background noise on fields with no stained cell.
    otsu, _ = cv2.threshold(sat, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    # Stain intensity varies a lot between captures (pale pink Pro-B fields vs. deep
    # blue Pre-B fields), so the cut-off is relative to this image's background.
    s_min = max(float(otsu), float(np.median(sat)) + 28.0, 40.0)
    purple = (hue >= 110) & (hue <= 175)
    mask = ((sat >= s_min) & purple).astype(np.uint8) * 255
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, k, iterations=1)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, k, iterations=2)
    # Fill pale holes inside nuclei. Pad first so the flood always starts on
    # background, even when a cell touches the corner.
    padded = cv2.copyMakeBorder(mask, 1, 1, 1, 1, cv2.BORDER_CONSTANT, value=0)
    flood = padded.copy()
    h, w = padded.shape
    cv2.floodFill(flood, np.zeros((h + 2, w + 2), np.uint8), (0, 0), 255)
    holes = cv2.bitwise_not(flood)[1:-1, 1:-1]
    return (mask | holes) > 0


def split_touching(mask: np.ndarray) -> list[np.ndarray]:
    """Split touching nuclei into one boolean mask per cell.

    Each blob's distance-transform peaks mark nucleus centres (peaks closer than
    the larger radius are merged, so an oval nucleus is not cut in two). Pixels
    then go to the centre whose disc they sit deepest inside: argmax(r_i - |p - c_i|).
    For round cells this cuts along the neck between them.
    """
    h, w = mask.shape
    m = mask.astype(np.uint8)
    dist = cv2.distanceTransform(m, cv2.DIST_L2, 5)
    r_min = max(6, int(0.018 * w))  # smallest nucleus radius worth separating
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r_min + 1, 2 * r_min + 1))
    peak_px = ((dist >= cv2.dilate(dist, kernel)) & (dist > 0.8 * r_min)).astype(np.uint8)
    n_peaks, peak_lbl, _, peak_xy = cv2.connectedComponentsWithStats(peak_px)

    n_blobs, blob_lbl = cv2.connectedComponents(m)
    cells: list[np.ndarray] = []
    for b in range(1, n_blobs):
        blob = blob_lbl == b
        centres: list[tuple[float, float, float]] = []  # x, y, radius
        for p in range(1, n_peaks):
            x, y = peak_xy[p]
            if blob[int(round(y)), int(round(x))]:
                centres.append((x, y, float(dist[peak_lbl == p].max())))
        centres.sort(key=lambda c: c[2], reverse=True)
        kept: list[tuple[float, float, float]] = []
        for c in centres:
            if all(np.hypot(c[0] - k[0], c[1] - k[1]) >= 0.8 * max(c[2], k[2]) for k in kept):
                kept.append(c)
        if len(kept) <= 1:
            cells.append(blob)
            continue
        ys, xs = np.nonzero(blob)
        depth = np.stack([k[2] - np.hypot(xs - k[0], ys - k[1]) for k in kept])
        owner = depth.argmax(axis=0)
        for i in range(len(kept)):
            part = np.zeros_like(blob)
            part[ys[owner == i], xs[owner == i]] = True
            cells.append(part)
    return cells


def find_cells(
    rgb: np.ndarray, min_area_frac: float = 0.002, min_solidity: float = 0.75, max_cells: int = 12
) -> list[CellRegion]:
    h, w = rgb.shape[:2]
    mask = stained_cell_mask(rgb)
    regions: list[CellRegion] = []
    for part in split_touching(mask):
        comp = part.astype(np.uint8)
        area_px = int(comp.sum())
        if area_px < min_area_frac * h * w:
            continue
        contours, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        contour = max(contours, key=cv2.contourArea)
        hull = cv2.convexHull(contour)
        hull_area = cv2.contourArea(hull)
        # Ragged shapes are smudge cells, platelet clumps or debris, not intact nuclei.
        if hull_area <= 0 or cv2.contourArea(contour) / hull_area < min_solidity:
            continue
        poly = cv2.approxPolyDP(hull, 0.004 * cv2.arcLength(hull, True), True)[:, 0, :]
        x, y, bw, bh = cv2.boundingRect(hull)
        filled = np.zeros_like(comp)
        cv2.fillPoly(filled, [hull], 1)
        regions.append(
            CellRegion(
                polygon=[(round(px / w, 4), round(py / h, 4)) for px, py in poly],
                bbox=(round(x / w, 4), round(y / h, 4), round(bw / w, 4), round(bh / h, 4)),
                area=round(area_px / (h * w), 5),
                mask=filled.astype(bool),
            )
        )
    regions.sort(key=lambda r: r.area, reverse=True)
    return regions[:max_cells]


def attention_regions(
    cam: np.ndarray, threshold: float = 0.5, min_area_frac: float = 0.01, max_regions: int = 4
) -> list[CellRegion]:
    """Regions of interest for tissue: contiguous areas where Grad-CAM attention is
    at least `threshold` of its peak. Tissue cancers are recognised by architecture
    (glands, sheets of cells) rather than single cells, so the hot spots themselves
    are outlined instead of segmented nuclei."""
    h, w = cam.shape
    smooth = cv2.GaussianBlur(cam.astype(np.float32), (0, 0), sigmaX=w / 80)
    peak = float(smooth.max())
    if peak <= 0:
        return []
    hot = (smooth >= threshold * peak).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(hot, connectivity=8)
    regions: list[CellRegion] = []
    for i in range(1, n):
        area_px = int(stats[i, cv2.CC_STAT_AREA])
        if area_px < min_area_frac * h * w:
            continue
        comp = (labels == i).astype(np.uint8)
        contours, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        contour = max(contours, key=cv2.contourArea)
        poly = cv2.approxPolyDP(contour, 0.006 * cv2.arcLength(contour, True), True)[:, 0, :]
        if len(poly) < 3:
            continue
        x, y, bw, bh = cv2.boundingRect(contour)
        regions.append(
            CellRegion(
                polygon=[(round(px / w, 4), round(py / h, 4)) for px, py in poly],
                bbox=(round(x / w, 4), round(y / h, 4), round(bw / w, 4), round(bh / h, 4)),
                area=round(area_px / (h * w), 5),
                mask=comp.astype(bool),
            )
        )
    regions.sort(key=lambda r: float(smooth[r.mask].mean()), reverse=True)
    return regions[:max_regions]


def score_regions(
    cam: np.ndarray, regions: list[CellRegion], top_probability: float, top_malignant: bool,
    suspicious_ratio: float = 0.35,
) -> list[dict]:
    """Attach attention and confidence to each region (see module docstring)."""
    if not regions:
        return []
    total = float(cam.sum()) or 1.0
    means = []
    shares = []
    for r in regions:
        vals = cam[r.mask]
        means.append(float(vals.mean()) if vals.size else 0.0)
        shares.append(float(vals.sum()) / total if vals.size else 0.0)
    peak = max(means) or 1.0
    scored = []
    for i, (r, mean, share) in enumerate(zip(regions, means, shares), start=1):
        rel = mean / peak
        scored.append(
            {
                "id": f"r{i}",
                "polygon": r.polygon,
                "bbox": r.bbox,
                "area": r.area,
                "attention": round(share, 4),
                "confidence": round(top_probability * rel, 4),
                "suspicious": bool(top_malignant and rel >= suspicious_ratio),
            }
        )
    return scored


def heatmap_rgba(cam: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    """Colour the attention map (transparent where cold) at `size` = (width, height)."""
    cam = cv2.resize(cam.astype(np.float32), size, interpolation=cv2.INTER_CUBIC)
    cam = cv2.GaussianBlur(cam, (0, 0), sigmaX=size[0] / 120)
    cam = np.clip(cam / (cam.max() or 1.0), 0, 1)
    # Warm ramp: amber -> coral -> magenta.
    stops = np.array([[255, 196, 92], [255, 112, 87], [214, 51, 132]], dtype=np.float32)
    t = cam * (len(stops) - 1)
    lo = np.floor(t).astype(int).clip(0, len(stops) - 2)
    frac = (t - lo)[..., None]
    rgb = stops[lo] * (1 - frac) + stops[lo + 1] * frac
    alpha = (np.clip((cam - 0.15) / 0.85, 0, 1) ** 1.2) * 210
    return np.dstack([rgb, alpha]).astype(np.uint8)
