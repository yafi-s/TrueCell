"""Recover the original-image groups in LC25000 so train/test splits are fair.

LC25000 was built from 1,250 original images (250 per class), each augmented
into 20 images with small rotations and flips. Filenames do not say which
images share an original, so a random split puts copies of the same image in
train and test and inflates accuracy.

Method: embed every image with an ImageNet-pretrained EfficientNet-B0, averaging
over the 8 flips/90-degree rotations so the embedding ignores orientation, then
cluster each class into 250 groups (average-linkage, cosine distance). If the
grouping is real, clusters come out close to 20 images each; the script prints
the size distribution so this can be checked.

    python group_lc25000.py          # writes artifacts/tissue/groups.json
"""

from __future__ import annotations

import json
import os
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from sklearn.cluster import AgglomerativeClustering
from torchvision import models
from torchvision.transforms import functional as TF

from truecell_ml.model import to_tensor
from truecell_ml.specimens import TISSUE, find_root

HERE = Path(__file__).resolve().parent
OUT = HERE / "artifacts" / "tissue"
ORIGINALS_PER_CLASS = 250
SIZE = 224


def load(path: Path) -> np.ndarray:
    with Image.open(path) as im:
        return np.asarray(im.convert("RGB").resize((SIZE, SIZE), Image.Resampling.BILINEAR))


@torch.no_grad()
def embed(paths: list[Path], device: torch.device, batch: int = 128) -> np.ndarray:
    net = models.efficientnet_b0(weights=models.EfficientNet_B0_Weights.IMAGENET1K_V1)
    net.classifier = torch.nn.Identity()
    net.eval().to(device)
    feats = []
    with ThreadPoolExecutor(8) as pool:
        for i in range(0, len(paths), batch):
            arr = np.stack(list(pool.map(load, paths[i : i + batch])))
            x = to_tensor(torch.from_numpy(arr).to(device))
            views = []
            for k in range(4):
                r = torch.rot90(x, k, dims=(2, 3))
                views += [r, r.flip(3)]
            # LC25000's augmentation also rotated by up to 25 degrees.
            for angle in (-12.0, 12.0):
                views.append(TF.rotate(x, angle, interpolation=TF.InterpolationMode.BILINEAR))
            with torch.autocast(device_type=device.type, dtype=torch.float16, enabled=device.type == "cuda"):
                f = torch.stack([net(v).float() for v in views]).mean(0)
            feats.append(torch.nn.functional.normalize(f, dim=1).cpu().numpy())
            if (i // batch) % 20 == 0:
                print(f"  embedded {i + len(arr)}/{len(paths)}", flush=True)
    return np.concatenate(feats)


def main() -> None:
    os.environ.setdefault("KAGGLEHUB_CACHE", str(HERE / ".kagglehub"))
    root = find_root(TISSUE, HERE / ".kagglehub")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    OUT.mkdir(parents=True, exist_ok=True)

    groups: dict[str, str] = {}
    report: dict[str, dict] = {}
    for folder, info in TISSUE.classes.items():
        paths = sorted((root / folder).glob("*.jp*g"))
        t0 = time.time()
        print(f"{info.id}: {len(paths)} images", flush=True)
        emb = embed(paths, device)
        np.save(OUT / f"emb_{info.id}.npy", emb.astype(np.float16))
        labels = AgglomerativeClustering(
            n_clusters=ORIGINALS_PER_CLASS, metric="cosine", linkage="average"
        ).fit_predict(emb)
        sizes = sorted(Counter(labels).values())
        q = np.percentile(sizes, [5, 25, 50, 75, 95]).tolist()
        near20 = float(np.mean([15 <= s <= 25 for s in sizes]))
        report[info.id] = {
            "clusters": len(sizes),
            "size_percentiles_5_25_50_75_95": q,
            "share_of_clusters_15_to_25": round(near20, 3),
            "min": sizes[0],
            "max": sizes[-1],
        }
        print(f"  cluster sizes p5/25/50/75/95 = {q}, 15-25: {near20:.0%}, min {sizes[0]}, max {sizes[-1]} "
              f"({time.time() - t0:.0f}s)", flush=True)
        for p, lab in zip(paths, labels):
            groups[p.relative_to(root).as_posix()] = f"{info.id}/g{lab:03d}"

    (OUT / "groups.json").write_text(json.dumps({"report": report, "groups": groups}, indent=0))
    print(f"wrote {OUT / 'groups.json'}")


if __name__ == "__main__":
    main()
