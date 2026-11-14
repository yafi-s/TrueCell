"""The curated sample sets and each model's precomputed results.

`ml/precompute.py --specimen <id>` runs a trained classifier over a fixed set of
held-out images and writes `data/specimens/<id>/predictions.json`. The API never
runs a network at request time: it looks the uploaded image up by content hash
and replays the stored result. That is the main trade-off of the demo, and it
keeps the API free of PyTorch and GPU requirements.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

from .schemas import ClassInfo, ClassProbability, Region

# Display order when several specimen types are installed.
SPECIMEN_ORDER = ["blood", "tissue"]


class CatalogError(RuntimeError):
    pass


@dataclass(frozen=True)
class Sample:
    id: str
    specimen: str
    file: str
    sha256: str
    width: int
    height: int
    ground_truth: str
    probabilities: dict[str, float]
    top_class: str
    confidence: float
    inference_ms: float
    heatmap: Optional[str]
    regions: tuple[Region, ...]

    @property
    def image_url(self) -> str:
        return f"/static/specimens/{self.specimen}/samples/{self.file}"

    @property
    def heatmap_url(self) -> Optional[str]:
        return f"/static/specimens/{self.specimen}/heatmaps/{self.heatmap}" if self.heatmap else None


@dataclass(frozen=True)
class SpecimenModel:
    """One specimen type and the model that reads it."""

    id: str
    name: str  # "Peripheral blood smear"
    short: str  # "Blood smear"
    region_mode: str  # "cells" | "attention"
    model: dict[str, Any]
    threshold: float
    classes: dict[str, ClassInfo]
    sample_ids: tuple[str, ...]

    def card(self) -> dict[str, Any]:
        card = dict(self.model)
        card["specimen"] = {"id": self.id, "name": self.name, "short": self.short, "region_mode": self.region_mode}
        card["sample_count"] = len(self.sample_ids)
        return card


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class Catalog:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir
        files = sorted((data_dir / "specimens").glob("*/predictions.json"))
        if not files:
            raise CatalogError(
                f"No {data_dir / 'specimens' / '<specimen>' / 'predictions.json'} found. "
                "Run ml/precompute.py (see ml/README section in the main README) to generate it."
            )
        self.specimens: dict[str, SpecimenModel] = {}
        self.classes: dict[str, ClassInfo] = {}
        self.samples: dict[str, Sample] = {}
        self._by_hash: dict[str, Sample] = {}

        loaded = [json.loads(f.read_text(encoding="utf-8")) for f in files]
        loaded.sort(key=lambda raw: SPECIMEN_ORDER.index(raw["specimen"]["id"]) if raw["specimen"]["id"] in SPECIMEN_ORDER else 99)
        for raw in loaded:
            self._load(raw)

    def _load(self, raw: dict[str, Any]) -> None:
        spec = raw["specimen"]
        sid = spec["id"]
        model = raw["model"]
        classes = {c["id"]: ClassInfo(**c) for c in model["classes"]}
        clash = set(classes) & set(self.classes)
        if clash:
            raise CatalogError(f"class ids {sorted(clash)} are used by more than one specimen")
        self.classes.update(classes)

        ids: list[str] = []
        for s in raw["samples"]:
            sample = Sample(
                id=s["id"],
                specimen=sid,
                file=s["file"],
                sha256=s["sha256"],
                width=int(s["width"]),
                height=int(s["height"]),
                ground_truth=s["ground_truth"],
                probabilities={k: float(v) for k, v in s["prediction"]["probabilities"].items()},
                top_class=s["prediction"]["top_class"],
                confidence=float(s["prediction"]["confidence"]),
                inference_ms=float(s["prediction"].get("inference_ms", 0.0)),
                heatmap=s.get("heatmap"),
                regions=tuple(Region(**r) for r in s.get("regions", [])),
            )
            if sample.top_class not in classes:
                raise CatalogError(f"sample {sample.id}: unknown class {sample.top_class!r}")
            if sample.id in self.samples:
                raise CatalogError(f"duplicate sample id {sample.id}")
            self.samples[sample.id] = sample
            self._by_hash[sample.sha256] = sample
            ids.append(sample.id)

        self.specimens[sid] = SpecimenModel(
            id=sid,
            name=spec["name"],
            short=spec["short"],
            region_mode=spec.get("region_mode", "cells"),
            model=model,
            threshold=float(model.get("threshold", 0.9)),
            classes=classes,
            sample_ids=tuple(ids),
        )

    # ------------------------------------------------------------ lookups

    @property
    def default_specimen(self) -> SpecimenModel:
        return next(iter(self.specimens.values()))

    def specimen(self, specimen_id: str) -> SpecimenModel:
        return self.specimens[specimen_id]

    def spec_of(self, sample: Sample) -> SpecimenModel:
        return self.specimens[sample.specimen]

    def match(self, data: bytes) -> Optional[Sample]:
        """Return the curated sample whose bytes are identical to `data`, if any."""
        return self._by_hash.get(sha256_hex(data))

    def get(self, sample_id: str) -> Sample:
        return self.samples[sample_id]

    def image_path(self, sample: Sample) -> Path:
        return self.data_dir / "specimens" / sample.specimen / "samples" / sample.file

    def class_label(self, class_id: str) -> str:
        return self.classes[class_id].label

    def is_malignant(self, class_id: str) -> bool:
        return self.classes[class_id].malignant

    def ranked_probabilities(self, sample: Sample) -> list[ClassProbability]:
        ranked = sorted(sample.probabilities.items(), key=lambda kv: kv[1], reverse=True)
        return [
            ClassProbability(
                id=cid,
                label=self.classes[cid].label,
                malignant=self.classes[cid].malignant,
                probability=p,
            )
            for cid, p in ranked
        ]

    def malignant_probability(self, sample: Sample) -> float:
        return sum(p for cid, p in sample.probabilities.items() if self.classes[cid].malignant)

    def model_cards(self) -> list[dict[str, Any]]:
        return [s.card() for s in self.specimens.values()]
