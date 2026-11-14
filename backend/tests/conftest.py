"""Shared fixtures: a tiny synthetic catalog (blood + tissue) so tests never depend on the trained models."""

from __future__ import annotations

import hashlib
import io
import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

BLOOD_CLASSES = [
    {"id": "benign", "label": "Benign (hematogones)", "short": "Benign", "malignant": False},
    {"id": "early_pre_b", "label": "Early Pre-B ALL", "short": "Early Pre-B", "malignant": True},
    {"id": "pre_b", "label": "Pre-B ALL", "short": "Pre-B", "malignant": True},
    {"id": "pro_b", "label": "Pro-B ALL", "short": "Pro-B", "malignant": True},
]
TISSUE_CLASSES = [
    {"id": "lung_aca", "label": "Lung adenocarcinoma", "short": "Lung ACA", "malignant": True},
    {"id": "lung_n", "label": "Benign lung tissue", "short": "Lung benign", "malignant": False},
]

SPECIMENS = {
    "blood": {
        "specimen": {"id": "blood", "name": "Peripheral blood smear", "short": "Blood smear", "region_mode": "cells"},
        "classes": BLOOD_CLASSES,
        # id, image format, colour, ground truth, top class, confidence
        "samples": [
            ("s01", "png", (120, 40, 160), "pro_b", "pro_b", 0.98),
            ("s02", "jpeg", (200, 180, 190), "benign", "benign", 0.97),
            ("s03", "png", (90, 60, 140), "early_pre_b", "pre_b", 0.62),
            ("s04", "png", (150, 90, 170), "early_pre_b", "early_pre_b", 0.95),
        ],
    },
    "tissue": {
        "specimen": {"id": "tissue", "name": "Lung and colon tissue section (H&E)", "short": "Tissue section", "region_mode": "attention"},
        "classes": TISSUE_CLASSES,
        "samples": [
            ("t01", "jpeg", (210, 120, 170), "lung_aca", "lung_aca", 0.97),
            ("t02", "png", (230, 170, 200), "lung_n", "lung_n", 0.55),
        ],
    },
}


def _probs(classes: list[dict], top: str, conf: float) -> dict[str, float]:
    rest = (1 - conf) / (len(classes) - 1)
    return {c["id"]: (conf if c["id"] == top else rest) for c in classes}


def _region(rid: str, x: float, y: float, attention: float, conf: float, suspicious: bool) -> dict:
    w = h = 0.2
    return {
        "id": rid,
        "polygon": [[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
        "bbox": [x, y, w, h],
        "area": w * h,
        "attention": attention,
        "confidence": conf,
        "suspicious": suspicious,
    }


def _image_bytes(fmt: str, colour: tuple[int, int, int]) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (16, 12), colour).save(buf, format="PNG" if fmt == "png" else "JPEG")
    return buf.getvalue()


@pytest.fixture()
def data_dir(tmp_path: Path) -> Path:
    for spec_id, spec in SPECIMENS.items():
        root = tmp_path / "specimens" / spec_id
        (root / "samples").mkdir(parents=True)
        (root / "heatmaps").mkdir()
        malignant = {c["id"]: c["malignant"] for c in spec["classes"]}
        samples = []
        for sid, fmt, colour, gt, top, conf in spec["samples"]:
            data = _image_bytes(fmt, colour)
            fname = f"{sid}.{'png' if fmt == 'png' else 'jpg'}"
            (root / "samples" / fname).write_bytes(data)
            samples.append(
                {
                    "id": sid,
                    "file": fname,
                    "sha256": hashlib.sha256(data).hexdigest(),
                    "width": 16,
                    "height": 12,
                    "ground_truth": gt,
                    "prediction": {
                        "probabilities": _probs(spec["classes"], top, conf),
                        "top_class": top,
                        "confidence": conf,
                        "inference_ms": 7.5,
                    },
                    "heatmap": None,
                    "regions": [
                        _region("r1", 0.1, 0.1, 0.7, round(conf * 0.7, 4), malignant[top]),
                        _region("r2", 0.6, 0.5, 0.3, round(conf * 0.3, 4), False),
                    ],
                }
            )
        predictions = {
            "specimen": spec["specimen"],
            "model": {
                "name": f"TrueCell {spec_id} test model",
                "version": f"{spec_id}-test-1",
                "architecture": "TinyNet",
                "input_size": "224×224",
                "threshold": 0.9,
                "classes": spec["classes"],
                "metrics": {"test_accuracy": 0.97},
                "dataset": {"name": f"{spec_id} fixture"},
                "hero_sample": spec["samples"][0][0],
            },
            "samples": samples,
        }
        (root / "predictions.json").write_text(json.dumps(predictions), encoding="utf-8")
    return tmp_path


@pytest.fixture()
def app(data_dir: Path):
    return create_app(Settings(data_dir=data_dir, stream_delay=0))


@pytest.fixture()
def client(app) -> TestClient:
    return TestClient(app)


def as_user(user_id: str) -> dict[str, str]:
    return {"X-Demo-User": user_id}


DOCTOR = as_user("u-park")
TECH = as_user("u-hale")


@pytest.fixture()
def sample_bytes(data_dir: Path):
    def read(sample_id: str) -> tuple[str, bytes]:
        path = next((data_dir / "specimens").glob(f"*/samples/{sample_id}.*"))
        return path.name, path.read_bytes()

    return read
