"""Specimen types the demo supports: one dataset + one model each."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from .data import CLASS_FOLDERS


@dataclass(frozen=True)
class ClassSpec:
    id: str
    label: str
    short: str
    malignant: bool
    description: str


@dataclass(frozen=True)
class Specimen:
    id: str
    name: str  # e.g. "Peripheral blood smear"
    short: str  # e.g. "Blood smear"
    kaggle: str
    source_url: str
    dataset_name: str
    classes: dict[str, ClassSpec]  # folder (relative to the dataset root) -> class
    input_size: tuple[int, int]  # width, height fed to the network
    mask_scale_bar: bool
    region_mode: str  # "cells": stained-cell segmentation; "attention": Grad-CAM hot spots
    limitations: list[str] = field(default_factory=list)

    @property
    def class_ids(self) -> list[str]:
        return [c.id for c in self.classes.values()]

    def class_table(self) -> list[dict]:
        return [
            {"id": c.id, "label": c.label, "short": c.short, "malignant": c.malignant, "description": c.description}
            for c in self.classes.values()
        ]


BLOOD = Specimen(
    id="blood",
    name="Peripheral blood smear",
    short="Blood smear",
    kaggle="mohammadamireshraghi/blood-cell-cancer-all-4class",
    source_url="https://www.kaggle.com/datasets/mohammadamireshraghi/blood-cell-cancer-all-4class",
    dataset_name="Blood Cell Cancer [ALL] — 4 classes",
    classes={folder: ClassSpec(*row) for folder, row in CLASS_FOLDERS.items()},
    input_size=(320, 240),
    mask_scale_bar=True,
    region_mode="cells",
)

TISSUE = Specimen(
    id="tissue",
    name="Lung and colon tissue section (H&E)",
    short="Tissue section",
    kaggle="andrewmvd/lung-and-colon-cancer-histopathological-images",
    source_url="https://www.kaggle.com/datasets/andrewmvd/lung-and-colon-cancer-histopathological-images",
    dataset_name="LC25000 — lung and colon histopathology, 5 classes",
    classes={
        "lung_image_sets/lung_aca": ClassSpec(
            "lung_aca", "Lung adenocarcinoma", "Lung ACA", True,
            "Malignant glandular epithelial tumour of the lung.",
        ),
        "lung_image_sets/lung_scc": ClassSpec(
            "lung_scc", "Lung squamous cell carcinoma", "Lung SCC", True,
            "Malignant tumour of squamous epithelial cells of the lung.",
        ),
        "lung_image_sets/lung_n": ClassSpec(
            "lung_n", "Benign lung tissue", "Lung benign", False,
            "Normal lung parenchyma; no malignancy identified.",
        ),
        "colon_image_sets/colon_aca": ClassSpec(
            "colon_aca", "Colon adenocarcinoma", "Colon ACA", True,
            "Malignant glandular tumour of the colonic epithelium.",
        ),
        "colon_image_sets/colon_n": ClassSpec(
            "colon_n", "Benign colonic tissue", "Colon benign", False,
            "Normal colonic mucosa; no malignancy identified.",
        ),
    },
    input_size=(256, 256),
    mask_scale_bar=False,
    region_mode="attention",
)

SPECIMENS = {s.id: s for s in (BLOOD, TISSUE)}


def find_root(spec: Specimen, base: Path) -> Path:
    """The folder under `base` that contains every class folder of `spec`."""
    for candidate in [base, *base.rglob("*")]:
        if candidate.is_dir() and all((candidate / folder).is_dir() for folder in spec.classes):
            return candidate
    raise FileNotFoundError(f"No {spec.id} class folders under {base}")
