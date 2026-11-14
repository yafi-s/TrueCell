"""Pydantic models shared by the store and the HTTP layer."""

from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

Role = Literal["clinician", "patient"]
Permission = Literal["upload", "annotate", "finalize", "audit"]
CaseStatus = Literal["queued", "analyzing", "awaiting_review", "in_review", "finalized"]
Verdict = Literal["concur", "override"]
NoteVisibility = Literal["internal", "patient"]
AnnotationKind = Literal["point", "box"]


# ---------------------------------------------------------------- people


class User(BaseModel):
    id: str
    name: str
    role: Role
    title: str
    permissions: list[Permission] = []
    patient_id: Optional[str] = None


class Patient(BaseModel):
    id: str
    name: str
    mrn: str
    dob: str
    sex: str


# ---------------------------------------------------------------- model output


class ClassInfo(BaseModel):
    id: str
    label: str
    short: str
    malignant: bool
    description: str = ""


class ClassProbability(BaseModel):
    id: str
    label: str
    malignant: bool
    probability: float


class Region(BaseModel):
    """One candidate cell the model attended to. Coordinates are normalized 0-1."""

    id: str
    polygon: list[tuple[float, float]]
    bbox: tuple[float, float, float, float]  # x, y, w, h
    area: float
    attention: float  # share of Grad-CAM mass inside the region, 0-1
    confidence: float  # region-level confidence for the predicted class
    suspicious: bool  # predicted class is malignant and the region carries attention


class Analysis(BaseModel):
    sample_id: str
    specimen: str
    model_name: str
    model_version: str
    top_class: str
    top_label: str
    top_malignant: bool
    confidence: float
    malignant_probability: float
    probabilities: list[ClassProbability]
    threshold: float
    meets_threshold: bool  # FR-3
    flags: list[str]  # FR-9: e.g. "below_threshold"
    regions: list[Region]
    heatmap_url: Optional[str]
    inference_ms: float
    completed_at: datetime


# ---------------------------------------------------------------- review work


class Annotation(BaseModel):
    id: str
    kind: AnnotationKind
    x: float
    y: float
    w: float = 0.0
    h: float = 0.0
    label: str = ""
    text: str = ""
    author_id: str
    author_name: str
    created_at: datetime
    updated_at: datetime


class Note(BaseModel):
    id: str
    text: str
    visibility: NoteVisibility
    author_id: str
    author_name: str
    created_at: datetime


class Review(BaseModel):
    reviewer_id: str  # FR-8
    reviewer_name: str
    reviewer_title: str
    verdict: Verdict
    final_diagnosis: str
    final_label: str
    final_malignant: bool
    patient_summary: str
    finalized_at: datetime


class Case(BaseModel):
    id: str
    patient_id: str
    specimen: str
    specimen_name: str
    sample_id: str
    image_url: str
    image_name: str
    width: int
    height: int
    status: CaseStatus
    created_by: str
    created_by_name: str
    created_at: datetime
    updated_at: datetime
    analysis: Optional[Analysis] = None
    annotations: list[Annotation] = []
    notes: list[Note] = []
    review: Optional[Review] = None
    # Demo-only: the dataset's label, so the audience can see whether the AI
    # and the reviewer were right. A production system would not have this.
    dataset_label: Optional[str] = None


class CaseSummary(BaseModel):
    id: str
    patient_id: str
    patient_name: str
    specimen: str
    specimen_short: str
    status: CaseStatus
    image_url: str
    created_at: datetime
    updated_at: datetime
    top_label: Optional[str] = None
    top_malignant: Optional[bool] = None
    confidence: Optional[float] = None
    meets_threshold: Optional[bool] = None
    final_label: Optional[str] = None
    annotation_count: int = 0
    note_count: int = 0


# ---------------------------------------------------------------- patient view


class TimelineStep(BaseModel):
    label: str
    done: bool
    at: Optional[datetime] = None


class PatientResult(BaseModel):
    label: str
    malignant: bool
    summary: str


class Reviewer(BaseModel):
    name: str
    title: str


class PatientCaseView(BaseModel):
    """What a patient may see. Unreviewed AI output and internal notes never appear here."""

    id: str
    specimen: str
    specimen_short: str
    status: Literal["in_progress", "ready"]
    status_label: str
    created_at: datetime
    finalized_at: Optional[datetime] = None
    image_url: Optional[str] = None
    width: Optional[int] = None
    height: Optional[int] = None
    regions: list[Region] = []
    result: Optional[PatientResult] = None
    notes: list[Note] = []
    reviewer: Optional[Reviewer] = None
    timeline: list[TimelineStep] = []


# ---------------------------------------------------------------- requests


class AnnotationIn(BaseModel):
    kind: AnnotationKind = "point"
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(default=0, ge=0, le=1)
    h: float = Field(default=0, ge=0, le=1)
    label: str = Field(default="", max_length=80)
    text: str = Field(default="", max_length=2000)


class AnnotationPatch(BaseModel):
    x: Optional[float] = Field(default=None, ge=0, le=1)
    y: Optional[float] = Field(default=None, ge=0, le=1)
    w: Optional[float] = Field(default=None, ge=0, le=1)
    h: Optional[float] = Field(default=None, ge=0, le=1)
    label: Optional[str] = Field(default=None, max_length=80)
    text: Optional[str] = Field(default=None, max_length=2000)


class NoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    visibility: NoteVisibility = "internal"


class FinalizeIn(BaseModel):
    # Everything is optional at the schema level so the API can report every
    # missing field at once (UC-3: "any missing information will raise an error").
    verdict: Optional[Verdict] = None
    final_diagnosis: Optional[str] = None
    patient_summary: Optional[str] = None


# ---------------------------------------------------------------- audit


class AuditEvent(BaseModel):
    id: int
    at: datetime
    actor_id: Optional[str]
    actor_name: str
    action: str
    case_id: Optional[str] = None
    detail: str = ""


# ---------------------------------------------------------------- reports


class ReportOut(BaseModel):
    """FR-10: original image, AI results, confidence scores and reviewer notes."""

    case: Case
    patient: Patient
    classes: list[ClassInfo]
    model: dict
    notes: list[Note]
    generated_at: datetime
    generated_by: str
