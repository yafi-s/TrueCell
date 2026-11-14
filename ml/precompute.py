"""Run a trained model over a curated set of held-out test images and write the
results the demo API replays.

    python precompute.py                     # blood smears (after train.py)
    python precompute.py --specimen tissue   # tissue sections (after train.py --specimen tissue)

Writes into backend/data/specimens/<specimen>/:
    samples/<specimen>-NN.jpg   byte-identical copies of dataset files (the API matches uploads by SHA-256)
    heatmaps/<specimen>-NN.png  Grad-CAM attention, coloured, transparent where cold
    predictions.json            specimen + model card + per-image probabilities, regions and scores
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import shutil
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image

from truecell_ml.data import load_image, mask_scale_bar, splits_from_json
from truecell_ml.model import ARCHITECTURE, GradCAM, build_model, to_tensor
from truecell_ml.regions import attention_regions, find_cells, heatmap_rgba, score_regions, stained_cell_mask
from truecell_ml.specimens import SPECIMENS, Specimen

HERE = Path(__file__).resolve().parent
BACKEND_DATA = HERE.parent / "backend" / "data" / "specimens"

# Per specimen: working size for region finding, heatmap size, and how many demo images to pick.
SETTINGS = {
    "blood": {
        "seg_size": (1024, 768),
        "heatmap_size": (512, 384),
        "per_class": {"benign": 3, "early_pre_b": 2, "pre_b": 3, "pro_b": 3},
        "n_low": 2,
        "name": "TrueCell ALL screening model",
        "split_method": "Stratified by class, grouped by capture name so near-duplicates never cross splits",
        "limitations": [
            "Trained and tested on one public dataset (3,242 images from 89 patients at one hospital). "
            "Patient IDs are not published, so the split is by capture group rather than by patient and "
            "the held-out score is likely optimistic.",
            "Each class tends to share staining and capture conditions. Converting test images to grayscale "
            "lowers accuracy, so the model relies partly on colour.",
            "Region outlines come from a colour-based cell finder, and region scores from Grad-CAM attention. "
            "They show where the model looked, not a per-cell diagnosis.",
            "Screening aid only. Every result needs review and sign-off by a qualified clinician.",
        ],
    },
    "tissue": {
        "seg_size": (512, 512),
        "heatmap_size": (512, 512),
        "per_class": {"lung_aca": 2, "lung_scc": 2, "lung_n": 2, "colon_aca": 2, "colon_n": 2},
        "n_low": 2,
        "name": "TrueCell lung and colon tissue model",
        "split_method": (
            "Stratified by class, grouped by recovered original image (LC25000 augments each original 20 times) "
            "so copies never cross splits"
        ),
        "limitations": [
            "LC25000 holds 1,250 original images (250 per class), each augmented 20 times by rotation and "
            "flipping. Copies were grouped by image similarity and kept within one split; any grouping errors "
            "would still inflate the test score.",
            "All images come from one source and one staining protocol. Variation between laboratories and "
            "scanners is not represented.",
            "Regions are the areas of highest Grad-CAM attention, not segmented tumour boundaries.",
            "Screening aid only. Every result needs review and sign-off by a qualified clinician.",
        ],
    },
}


def pick_samples(spec: Specimen, candidates: list[dict], per_class: dict[str, int], n_low: int, seed: int) -> list[dict]:
    """Choose demo images: the lowest-confidence test images (so the threshold flag is
    real) plus confidently-classified images with clear regions for each class."""
    rng = random.Random(seed)
    low = sorted(candidates, key=lambda c: c["confidence"])[:n_low]
    chosen = list(low)
    taken = {c["path"] for c in chosen}
    for cid, n in per_class.items():
        if spec.region_mode == "cells":
            pool = [
                c for c in candidates
                if c["true"] == cid and c["path"] not in taken
                and c["pred"] == c["true"] and 2 <= c["regions"] <= 7 and c["size"] == SETTINGS["blood"]["seg_size"]
                and c["coverage"] >= 0.7
            ]
        else:
            pool = [
                c for c in candidates
                if c["true"] == cid and c["path"] not in taken and c["pred"] == c["true"] and 1 <= c["regions"] <= 3
            ]
        rng.shuffle(pool)
        for c in pool[:n]:
            chosen.append(c)
            taken.add(c["path"])
    return chosen


def find_regions(spec: Specimen, src: Path, cam_map: np.ndarray, seg_size: tuple[int, int]):
    """Cell outlines (blood) or attention hot spots (tissue), at `seg_size`, plus the CAM at that size."""
    cam_seg = np.asarray(
        Image.fromarray((cam_map * 255).astype(np.uint8)).resize(seg_size, Image.Resampling.BILINEAR)
    ) / 255.0
    if spec.region_mode == "cells":
        rgb = mask_scale_bar(np.asarray(Image.open(src).convert("RGB").resize(seg_size)))
        return find_cells(rgb), cam_seg, rgb
    return attention_regions(cam_seg), cam_seg, None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--specimen", choices=sorted(SPECIMENS), default="blood")
    ap.add_argument("--threshold", type=float, default=0.90)
    ap.add_argument("--seed", type=int, default=11)
    args = ap.parse_args()
    spec = SPECIMENS[args.specimen]
    cfg = SETTINGS[spec.id]
    artifacts = HERE / "artifacts" / spec.id
    out = BACKEND_DATA / spec.id
    class_ids = spec.class_ids

    ckpt = torch.load(artifacts / "model.pt", map_location="cpu", weights_only=False)
    metrics_file = json.loads((artifacts / "metrics.json").read_text())
    raw_splits = json.loads((artifacts / "splits.json").read_text())
    root = Path(raw_splits["root"])
    test_items = splits_from_json({"test": raw_splits["test"]})["test"]

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = build_model(len(class_ids), pretrained=False)
    model.load_state_dict(ckpt["state_dict"])
    model.to(device).eval()
    cam = GradCAM(model, temperature=float(ckpt.get("temperature", 1.0)))
    malignant = {c.id: c.malignant for c in spec.classes.values()}

    def tensor(path: Path) -> torch.Tensor:
        return to_tensor(torch.from_numpy(load_image(path, spec.input_size, spec.mask_scale_bar))[None].to(device))

    # Pass 1: score every test image so the low-confidence picks are genuinely the lowest.
    candidates = []
    for it in test_items:
        src = root / it.path
        if spec.region_mode == "cells":
            with torch.no_grad():
                probs = torch.softmax(model(tensor(src)).float() / cam.temperature, 1)[0].cpu().numpy()
            regions, _, rgb = find_regions(spec, src, np.zeros((8, 8), np.float32), cfg["seg_size"])
            stained = stained_cell_mask(rgb)
            covered = np.zeros_like(stained)
            for r in regions:
                covered |= r.mask
            # Share of stained pixels inside an outlined cell: low on dense fields where cells are missed.
            coverage = float((covered & stained).sum() / max(int(stained.sum()), 1))
        else:
            pred = cam(tensor(src))
            probs = pred.probabilities
            regions, _, _ = find_regions(spec, src, pred.cam, cfg["seg_size"])
            coverage = 1.0
        with Image.open(src) as im:
            size = im.size
        candidates.append({
            "path": it.path, "sha256": it.sha256, "true": class_ids[it.label],
            "pred": class_ids[int(probs.argmax())], "confidence": float(probs.max()),
            "regions": len(regions), "size": size, "coverage": coverage,
        })
    below = sum(c["confidence"] < args.threshold for c in candidates)
    wrong = sum(c["pred"] != c["true"] for c in candidates)
    print(f"{spec.id}: scored {len(candidates)} test images; {below} below {args.threshold:.0%}; {wrong} misclassified")

    chosen = pick_samples(spec, candidates, cfg["per_class"], cfg["n_low"], args.seed)

    for sub in ("samples", "heatmaps"):
        shutil.rmtree(out / sub, ignore_errors=True)
        (out / sub).mkdir(parents=True)

    # Warm up (CUDA context, cuDNN autotuning) so the first timing is not inflated.
    warm = tensor(root / chosen[0]["path"])
    for _ in range(3):
        cam(warm)

    samples = []
    for n, c in enumerate(chosen, start=1):
        sid = f"{spec.id}-{n:02d}"
        name = f"{sid}.jpg"
        src = root / c["path"]
        shutil.copyfile(src, out / "samples" / name)
        assert hashlib.sha256((out / "samples" / name).read_bytes()).hexdigest() == c["sha256"]

        x = tensor(src)
        if device.type == "cuda":
            torch.cuda.synchronize()
        t0 = time.perf_counter()
        pred = cam(x)
        if device.type == "cuda":
            torch.cuda.synchronize()
        ms = (time.perf_counter() - t0) * 1000

        cells, cam_seg, _ = find_regions(spec, src, pred.cam, cfg["seg_size"])
        top_id = class_ids[pred.top]
        regions = score_regions(cam_seg, cells, float(pred.probabilities[pred.top]), malignant[top_id])
        Image.fromarray(heatmap_rgba(pred.cam, cfg["heatmap_size"]), "RGBA").save(out / "heatmaps" / f"{sid}.png", optimize=True)

        with Image.open(src) as im:
            width, height = im.size
        samples.append({
            "id": sid,
            "file": name,
            "source_file": c["path"],
            "sha256": c["sha256"],
            "width": width,
            "height": height,
            "ground_truth": c["true"],
            "split": "test",
            "prediction": {
                "probabilities": {cid: round(float(p), 6) for cid, p in zip(class_ids, pred.probabilities)},
                "top_class": top_id,
                "confidence": round(float(pred.probabilities[pred.top]), 6),
                "inference_ms": round(ms, 1),
            },
            "heatmap": f"{sid}.png",
            "regions": regions,
        })
        flag = "  < threshold" if pred.probabilities[pred.top] < args.threshold else ""
        print(f"{sid} {c['path']:<46} true={c['true']:<12} pred={top_id:<12} "
              f"conf={pred.probabilities[pred.top]:.4f} regions={len(regions)}{flag}")

    # Landing-page image: a confident malignant field with a few clear regions.
    hero = max(
        (s for s in samples if malignant[s["prediction"]["top_class"]] and 3 <= len(s["regions"]) <= 6),
        key=lambda s: s["prediction"]["confidence"],
        default=samples[0],
    )

    m = metrics_file["metrics"]
    split = metrics_file["split_sizes"]
    leakage = metrics_file.get("leakage")
    limitations = list(cfg["limitations"])
    if leakage:
        limitations[0] = (
            "LC25000 holds 1,250 original images (250 per class), each augmented 20 times by rotation and "
            f"flipping. With a random split, {leakage['random_split_test_share']:.0%} of test images would have a "
            "near-copy in training. Images were grouped by visual similarity before splitting "
            f"({leakage['grouped_split_test_share']:.1%} of test images still had a near-copy) and those "
            f"{leakage['test_removed']} test images were removed. Residual similarity may still flatter the score."
        )
    model_card = {
        "name": cfg["name"],
        "version": f"1.0.0+{metrics_file['trained_at'][:10]}",
        "architecture": ARCHITECTURE,
        "framework": f"PyTorch {torch.__version__.split('+')[0]}",
        "input_size": f"{spec.input_size[0]}×{spec.input_size[1]}",
        "threshold": args.threshold,
        "temperature": metrics_file["temperature"],
        "trained_at": metrics_file["trained_at"],
        "device": metrics_file["device"],
        "classes": spec.class_table(),
        "hero_sample": hero["id"],
        "dataset": {
            "name": spec.dataset_name,
            "source": spec.source_url,
            "images": metrics_file.get("images_available", sum(split.values()) + metrics_file["duplicates_dropped"]),
            "unique_images": metrics_file.get("images_available", sum(split.values()) + metrics_file["duplicates_dropped"])
            - metrics_file["duplicates_dropped"],
            "images_used": metrics_file.get("images_used", sum(split.values())),
            "groups": metrics_file.get("groups"),
            "duplicates_dropped": metrics_file["duplicates_dropped"],
            "split": split,
            "split_method": cfg["split_method"],
        },
        "metrics": {
            k: m[k]
            for k in (
                "test_accuracy", "macro_f1", "per_class", "confusion_matrix", "share_meeting_threshold",
                "accuracy_meeting_threshold", "grayscale_test_accuracy", "ece_after_calibration",
            )
        },
        "limitations": limitations,
        "leakage": leakage,
    }
    specimen = {"id": spec.id, "name": spec.name, "short": spec.short, "region_mode": spec.region_mode}
    (out / "predictions.json").write_text(
        json.dumps({"specimen": specimen, "model": model_card, "samples": samples}, indent=1), encoding="utf-8"
    )
    print(f"wrote {len(samples)} samples to {out}")


if __name__ == "__main__":
    main()
