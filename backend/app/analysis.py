"""Turns a precomputed prediction into an Analysis, and scripts the progress stream.

FR-3: say whether inference meets the confidence threshold.
FR-9: mark results that fall below it.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from .catalog import Catalog, Sample
from .schemas import Analysis

BELOW_THRESHOLD = "below_threshold"
MALIGNANT_FINDING = "malignant_finding"


def meets_threshold(confidence: float, threshold: float) -> bool:
    """A result meets the threshold when its top-class confidence is at least the threshold.

    Rounded to 4 places so float noise such as 0.8999999 vs 0.9 cannot flip the outcome.
    """
    if not 0.0 <= threshold <= 1.0:
        raise ValueError("threshold must be between 0 and 1")
    return round(confidence, 4) >= round(threshold, 4)


def analysis_flags(confidence: float, threshold: float, top_malignant: bool) -> list[str]:
    flags: list[str] = []
    if not meets_threshold(confidence, threshold):
        flags.append(BELOW_THRESHOLD)
    if top_malignant:
        flags.append(MALIGNANT_FINDING)
    return flags


def build_analysis(catalog: Catalog, sample: Sample, now: datetime | None = None) -> Analysis:
    spec = catalog.spec_of(sample)
    threshold = spec.threshold
    top_malignant = catalog.is_malignant(sample.top_class)
    return Analysis(
        sample_id=sample.id,
        specimen=spec.id,
        model_name=str(spec.model.get("name", "")),
        model_version=str(spec.model.get("version", "unknown")),
        top_class=sample.top_class,
        top_label=catalog.class_label(sample.top_class),
        top_malignant=top_malignant,
        confidence=sample.confidence,
        malignant_probability=round(catalog.malignant_probability(sample), 6),
        probabilities=catalog.ranked_probabilities(sample),
        threshold=threshold,
        meets_threshold=meets_threshold(sample.confidence, threshold),
        flags=analysis_flags(sample.confidence, threshold, top_malignant),
        regions=list(sample.regions),
        heatmap_url=sample.heatmap_url,
        inference_ms=sample.inference_ms,
        completed_at=now or datetime.now(timezone.utc),
    )


@dataclass(frozen=True)
class Stage:
    key: str
    label: str
    detail: str
    progress: float


def analysis_stages(catalog: Catalog, sample: Sample) -> list[Stage]:
    """The steps the real pipeline in ml/precompute.py performs, in order.

    The details are taken from the stored result so the stream describes this
    image rather than generic filler.
    """
    spec = catalog.spec_of(sample)
    arch = spec.model.get("architecture", "CNN classifier")
    suspicious = sum(1 for r in sample.regions if r.suspicious)
    n = len(sample.regions)
    plural = "s" if n != 1 else ""
    if spec.region_mode == "cells":
        locate = Stage("segment", "Locating candidate cells", f"{n} cell region{plural} found", 0.82)
    else:
        locate = Stage("segment", "Mapping regions of interest", f"{n} region{plural} of high attention", 0.82)
    return [
        Stage(
            "received",
            "Image received",
            f"{sample.width}×{sample.height} · sha256 {sample.sha256[:12]}…",
            0.08,
        ),
        Stage(
            "preprocess",
            "Normalizing and resizing",
            f"resize to {spec.model.get('input_size', 224)} px, ImageNet normalization",
            0.24,
        ),
        Stage(
            "classify",
            "Running classifier",
            f"{arch} · {len(spec.classes)} classes",
            0.48,
        ),
        Stage(
            "attention",
            "Computing attention map",
            "Grad-CAM on the last convolutional block",
            0.66,
        ),
        locate,
        Stage(
            "score",
            "Scoring regions",
            f"{suspicious} region{'s' if suspicious != 1 else ''} flagged for review",
            0.94,
        ),
    ]
