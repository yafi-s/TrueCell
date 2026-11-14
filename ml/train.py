"""Train a TrueCell classifier for one specimen type.

    python train.py                       # blood smears (Kaggle "Blood Cell Cancer [ALL]")
    python train.py --specimen tissue     # lung/colon tissue (Kaggle LC25000); run group_lc25000.py first
    python train.py --data PATH           # use an already-extracted copy

Outputs (in ml/artifacts/<specimen>/):
    model.pt       weights, temperature, class table
    splits.json    the exact train/val/test file lists (test images are what the demo uses)
    metrics.json   held-out test metrics, quoted by the demo's model card
"""

from __future__ import annotations

import argparse
import json
import math
import os
import random
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from sklearn.metrics import classification_report, confusion_matrix, f1_score

from truecell_ml.data import cap_per_group, index_dataset, load_image, split_by_group, splits_to_json
from truecell_ml.model import ARCHITECTURE, build_model, fit_temperature, to_tensor
from truecell_ml.specimens import SPECIMENS, Specimen, find_root

HERE = Path(__file__).resolve().parent


def resolve_dataset(spec: Specimen, arg: str | None) -> Path:
    if arg:
        return find_root(spec, Path(arg))
    os.environ.setdefault("KAGGLEHUB_CACHE", str(HERE / ".kagglehub"))
    import kagglehub

    return find_root(spec, Path(kagglehub.dataset_download(spec.kaggle)))


def preload(spec: Specimen, root: Path, items, workers: int = 8) -> tuple[torch.Tensor, torch.Tensor]:
    with ThreadPoolExecutor(workers) as pool:
        arrays = list(pool.map(lambda it: load_image(root / it.path, spec.input_size, spec.mask_scale_bar), items))
    x = torch.from_numpy(np.stack(arrays))  # (N, H, W, 3) uint8
    y = torch.tensor([it.label for it in items], dtype=torch.long)
    return x, y


def augment(x: torch.Tensor) -> torch.Tensor:
    """GPU batch augmentation: flips, small affine jitter, mild colour jitter.
    Smear images have no canonical orientation, so flips and rotations are safe."""
    n = x.shape[0]
    dev = x.device
    flip_h = torch.rand(n, device=dev) < 0.5
    flip_v = torch.rand(n, device=dev) < 0.5
    x = torch.where(flip_h.view(-1, 1, 1, 1), x.flip(3), x)
    x = torch.where(flip_v.view(-1, 1, 1, 1), x.flip(2), x)

    angle = (torch.rand(n, device=dev) - 0.5) * (math.pi / 6)  # +-15 degrees
    scale = 1 / (0.85 + 0.15 * torch.rand(n, device=dev))  # zoom in up to ~18%
    tx, ty = [(torch.rand(n, device=dev) - 0.5) * 0.2 for _ in range(2)]
    cos, sin = torch.cos(angle) / scale, torch.sin(angle) / scale
    theta = torch.stack([torch.stack([cos, -sin, tx], 1), torch.stack([sin, cos, ty], 1)], 1)
    grid = F.affine_grid(theta, x.shape, align_corners=False)
    x = F.grid_sample(x, grid, mode="bilinear", padding_mode="reflection", align_corners=False)

    b = 1 + (torch.rand(n, 1, 1, 1, device=dev) - 0.5) * 0.2
    c = 1 + (torch.rand(n, 1, 1, 1, device=dev) - 0.5) * 0.2
    mean = x.mean(dim=(1, 2, 3), keepdim=True)
    return (x - mean) * c + mean * b


NEAR_COPY = 0.97  # cosine similarity above which two LC25000 images are treated as copies


def load_embeddings(spec: Specimen, root: Path, artifacts: Path) -> tuple[dict[str, int], torch.Tensor]:
    """Embeddings written by group_lc25000.py, indexed by relative path."""
    index: dict[str, int] = {}
    vecs = []
    for folder, cls in spec.classes.items():
        paths = sorted((root / folder).glob("*.jp*g"))
        emb = np.load(artifacts / f"emb_{cls.id}.npy").astype(np.float32)
        assert len(emb) == len(paths), f"embeddings for {cls.id} do not match the files"
        for path, vec in zip(paths, emb):
            index[path.relative_to(root).as_posix()] = len(vecs)
            vecs.append(vec)
    return index, F.normalize(torch.from_numpy(np.stack(vecs)), dim=1)


@torch.no_grad()
def max_similarity(emb: torch.Tensor, index: dict[str, int], queries, refs, device) -> np.ndarray:
    q = emb[[index[it.path] for it in queries]].to(device)
    r = emb[[index[it.path] for it in refs]].to(device)
    return torch.cat([(chunk @ r.T).max(1).values.cpu() for chunk in q.split(2048)]).numpy()


def drop_near_copies(spec, root, artifacts, splits, items, seed, device):
    """Remove val/test images that still have a near-copy in train, and record how
    much leakage a random split would have had, for the model card."""
    index, emb = load_embeddings(spec, root, artifacts)
    rng = random.Random(seed)
    shuffled = list(items)
    rng.shuffle(shuffled)
    n = len(shuffled)
    rand_train, rand_test = shuffled[: int(0.7 * n)], shuffled[int(0.85 * n):]
    random_share = float((max_similarity(emb, index, rand_test, rand_train, device) >= NEAR_COPY).mean())

    report = {"near_copy_threshold": NEAR_COPY, "random_split_test_share": round(random_share, 4)}
    for name in ("val", "test"):
        sims = max_similarity(emb, index, splits[name], splits["train"], device)
        report[f"grouped_split_{name}_share"] = round(float((sims >= NEAR_COPY).mean()), 4)
        report[f"{name}_removed"] = int((sims >= NEAR_COPY).sum())
        splits[name] = [it for it, sim in zip(splits[name], sims) if sim < NEAR_COPY]
    return splits, report


@torch.no_grad()
def predict_logits(model, x_all: torch.Tensor, device, batch: int = 64) -> torch.Tensor:
    model.eval()
    out = []
    for i in range(0, len(x_all), batch):
        xb = to_tensor(x_all[i : i + batch].to(device, non_blocking=True))
        with torch.autocast(device_type=device.type, dtype=torch.float16, enabled=device.type == "cuda"):
            out.append(model(xb).float().cpu())
    return torch.cat(out)


def expected_calibration_error(probs: np.ndarray, labels: np.ndarray, bins: int = 10) -> float:
    conf = probs.max(1)
    correct = probs.argmax(1) == labels
    ece = 0.0
    edges = np.linspace(0, 1, bins + 1)
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (conf > lo) & (conf <= hi)
        if m.any():
            ece += m.mean() * abs(correct[m].mean() - conf[m].mean())
    return float(ece)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--specimen", choices=sorted(SPECIMENS), default="blood")
    ap.add_argument("--data", help="path containing the class folders")
    ap.add_argument("--epochs", type=int, help="default: 14 for blood, 8 for tissue")
    ap.add_argument("--per-group", type=int, help="keep at most N images per group (default: all; tissue 8)")
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--seed", type=int, default=3354)
    ap.add_argument("--threshold", type=float, default=0.90)
    args = ap.parse_args()
    spec = SPECIMENS[args.specimen]
    if args.epochs is None:
        args.epochs = 8 if spec.id == "tissue" else 14
    if args.per_group is None and spec.id == "tissue":
        args.per_group = 8
    class_ids = spec.class_ids
    artifacts = HERE / "artifacts" / spec.id

    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    device_name = torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU"
    print(f"device: {device_name}")

    root = resolve_dataset(spec, args.data)
    groups = None
    group_file = artifacts / "groups.json"
    if spec.id == "tissue":
        if not group_file.exists():
            raise SystemExit("Run group_lc25000.py first: LC25000 needs near-duplicate groups for a fair split.")
        groups = json.loads(group_file.read_text())["groups"]
    items, dropped = index_dataset(root, spec, groups)
    n_all = len(items)
    if args.per_group:
        items = cap_per_group(items, args.per_group, seed=args.seed)
    splits = split_by_group(items, seed=args.seed)
    leakage = None
    if spec.id == "tissue":
        splits, leakage = drop_near_copies(spec, root, artifacts, splits, items, args.seed, device)
        print(f"leakage check: random split would put a near-copy in train for "
              f"{leakage['random_split_test_share']:.1%} of test images; grouped split "
              f"{leakage['grouped_split_test_share']:.1%} -> removed {leakage['test_removed']} test, "
              f"{leakage['val_removed']} val images")
    artifacts.mkdir(parents=True, exist_ok=True)
    (artifacts / "splits.json").write_text(
        json.dumps({"root": str(root), "dropped_duplicates": dropped, **splits_to_json(splits)}, indent=1)
    )
    print(f"{spec.id}: {n_all} unique images ({len(dropped)} exact duplicates dropped), {len(items)} used, "
          f"{len({it.group for it in items})} groups; " + ", ".join(f"{k}={len(v)}" for k, v in splits.items()))

    t0 = time.time()
    data = {name: preload(spec, root, members) for name, members in splits.items()}
    print(f"preloaded in {time.time() - t0:.1f}s")

    x_train, y_train = data["train"]
    counts = torch.bincount(y_train, minlength=len(class_ids)).float()
    class_weights = (counts.sum() / (len(counts) * counts)).to(device)

    model = build_model(len(class_ids)).to(device)
    head = list(model.classifier.parameters())
    body = [p for n, p in model.named_parameters() if not n.startswith("classifier")]
    opt = torch.optim.AdamW(
        [{"params": body, "lr": args.lr * 0.3}, {"params": head, "lr": args.lr}], weight_decay=1e-4
    )
    steps_per_epoch = math.ceil(len(x_train) / args.batch)
    total_steps = args.epochs * steps_per_epoch
    warmup = steps_per_epoch
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt,
        lambda s: (s + 1) / warmup if s < warmup else 0.5 * (1 + math.cos(math.pi * (s - warmup) / (total_steps - warmup))),
    )
    scaler = torch.amp.GradScaler(enabled=device.type == "cuda")

    best_f1, best_state, history = -1.0, None, []
    for epoch in range(1, args.epochs + 1):
        model.train()
        perm = torch.randperm(len(x_train))
        running, t_epoch = 0.0, time.time()
        for i in range(0, len(perm), args.batch):
            idx = perm[i : i + args.batch]
            xb = augment(to_tensor(x_train[idx].to(device, non_blocking=True)))
            yb = y_train[idx].to(device)
            with torch.autocast(device_type=device.type, dtype=torch.float16, enabled=device.type == "cuda"):
                loss = F.cross_entropy(model(xb), yb, weight=class_weights)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            sched.step()
            running += loss.item() * len(idx)

        x_val, y_val = data["val"]
        val_pred = predict_logits(model, x_val, device).argmax(1)
        val_f1 = f1_score(y_val, val_pred, average="macro")
        val_acc = (val_pred == y_val).float().mean().item()
        history.append({"epoch": epoch, "loss": running / len(perm), "val_acc": val_acc, "val_macro_f1": val_f1})
        print(f"epoch {epoch:2d}  loss {running / len(perm):.4f}  val acc {val_acc:.4f}  "
              f"macro-F1 {val_f1:.4f}  ({time.time() - t_epoch:.1f}s)")
        if val_f1 > best_f1:
            best_f1 = val_f1
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

    assert best_state is not None
    model.load_state_dict(best_state)

    # Calibrate on validation, report on test.
    x_val, y_val = data["val"]
    temperature = fit_temperature(predict_logits(model, x_val, device), y_val)
    x_test, y_test = data["test"]
    test_logits = predict_logits(model, x_test, device)
    raw_probs = F.softmax(test_logits, 1).numpy()
    probs = F.softmax(test_logits / temperature, 1).numpy()
    pred = probs.argmax(1)
    y = y_test.numpy()
    conf = probs.max(1)
    above = conf >= args.threshold

    # Stress test: if accuracy collapses without colour, the model leans on stain
    # colour, which in this dataset tracks the patient / slide batch per class.
    gray = x_test.float() @ torch.tensor([0.299, 0.587, 0.114])
    x_gray = gray.round().clamp(0, 255).to(torch.uint8).unsqueeze(-1).expand(-1, -1, -1, 3).contiguous()
    gray_pred = predict_logits(model, x_gray, device).argmax(1).numpy()

    report = classification_report(y, pred, target_names=class_ids, output_dict=True, zero_division=0)
    metrics = {
        "test_accuracy": float((pred == y).mean()),
        "macro_f1": float(f1_score(y, pred, average="macro")),
        "per_class": {
            cid: {k: round(float(report[cid][k]), 4) for k in ("precision", "recall", "f1-score", "support")}
            for cid in class_ids
        },
        "confusion_matrix": confusion_matrix(y, pred, labels=list(range(len(class_ids)))).tolist(),
        "temperature": round(temperature, 4),
        "ece_before_calibration": round(expected_calibration_error(raw_probs, y), 4),
        "ece_after_calibration": round(expected_calibration_error(probs, y), 4),
        "threshold": args.threshold,
        "share_meeting_threshold": round(float(above.mean()), 4),
        "accuracy_meeting_threshold": round(float((pred[above] == y[above]).mean()), 4) if above.any() else None,
        "accuracy_below_threshold": round(float((pred[~above] == y[~above]).mean()), 4) if (~above).any() else None,
        "grayscale_test_accuracy": round(float((gray_pred == y).mean()), 4),
        "best_val_macro_f1": round(best_f1, 4),
        "history": history,
    }
    meta = {
        "architecture": ARCHITECTURE,
        "specimen": spec.id,
        "input_size": list(spec.input_size),
        "classes": spec.class_table(),
        "temperature": temperature,
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "device": device_name,
        "epochs": args.epochs,
        "seed": args.seed,
        "split_sizes": {k: len(v) for k, v in splits.items()},
        "duplicates_dropped": len(dropped),
        "images_available": n_all + len(dropped),
        "images_used": len(items),
        "groups": len({it.group for it in items}),
        "per_group_cap": args.per_group,
        "leakage": leakage,
    }
    torch.save({"state_dict": best_state, **meta}, artifacts / "model.pt")
    (artifacts / "metrics.json").write_text(json.dumps({**meta, "metrics": metrics}, indent=2))
    print(json.dumps({k: v for k, v in metrics.items() if k not in ("history", "per_class")}, indent=2))


if __name__ == "__main__":
    main()
