"""In-memory demo state: people, cases, annotations, notes, reviews and the audit log.

There is no database. State lives in this process and is rebuilt from
`seed.py` on startup and on POST /api/demo/reset. Every mutation goes through a
lock so concurrent requests cannot interleave half-finished updates.
"""

from __future__ import annotations

import itertools
import threading
from datetime import datetime, timezone
from typing import Callable, Iterable, Optional

from .analysis import build_analysis
from .catalog import Catalog, Sample
from .schemas import (
    Annotation,
    AnnotationIn,
    AnnotationPatch,
    AuditEvent,
    Case,
    CaseSummary,
    FinalizeIn,
    Note,
    NoteIn,
    Patient,
    PatientCaseView,
    PatientResult,
    Permission,
    Review,
    Reviewer,
    TimelineStep,
    User,
)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------- errors


class StoreError(Exception):
    status = 400

    def __init__(self, code: str, message: str, fields: Optional[dict[str, str]] = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.fields = fields or {}


class Unauthorized(StoreError):
    status = 401


class NotFound(StoreError):
    status = 404


class Forbidden(StoreError):
    status = 403


class Conflict(StoreError):
    status = 409


class Invalid(StoreError):
    status = 422


# ---------------------------------------------------------------- store


class DemoStore:
    def __init__(self, catalog: Catalog, clock: Callable[[], datetime] = utcnow) -> None:
        self.catalog = catalog
        self.clock = clock
        self._lock = threading.RLock()
        self.users: dict[str, User] = {}
        self.patients: dict[str, Patient] = {}
        self.cases: dict[str, Case] = {}
        self.audit: list[AuditEvent] = []
        self._case_seq = itertools.count(1001)
        self._item_seq = itertools.count(1)
        self._audit_seq = itertools.count(1)

    # ------------------------------------------------------------ helpers

    def _next_case_id(self) -> str:
        return f"TC-{next(self._case_seq)}"

    def _next_item_id(self, prefix: str) -> str:
        return f"{prefix}-{next(self._item_seq)}"

    def log(
        self,
        actor: Optional[User],
        action: str,
        case_id: Optional[str] = None,
        detail: str = "",
        at: Optional[datetime] = None,
    ) -> AuditEvent:
        with self._lock:
            event = AuditEvent(
                id=next(self._audit_seq),
                at=at or self.clock(),
                actor_id=actor.id if actor else None,
                actor_name=actor.name if actor else "System",
                action=action,
                case_id=case_id,
                detail=detail,
            )
            self.audit.append(event)
            return event

    @staticmethod
    def require(user: User, permission: Permission) -> None:
        if permission not in user.permissions:
            raise Forbidden(
                "forbidden",
                f"{user.name} ({user.title}) does not have the '{permission}' permission.",
            )

    def get_user(self, user_id: str) -> Optional[User]:
        return self.users.get(user_id)

    def get_patient(self, patient_id: str) -> Patient:
        try:
            return self.patients[patient_id]
        except KeyError:
            raise NotFound("patient_not_found", f"No patient with id {patient_id}.") from None

    # ------------------------------------------------------------ case access (FR-2)

    def _case_for(self, user: User, case_id: str) -> Case:
        """Fetch a case the user is allowed to see.

        Patients get 404 rather than 403 for other people's cases so the API
        does not reveal that the case exists.
        """
        case = self.cases.get(case_id)
        if case is None:
            raise NotFound("case_not_found", f"No case with id {case_id}.")
        if user.role == "patient" and case.patient_id != user.patient_id:
            raise NotFound("case_not_found", f"No case with id {case_id}.")
        return case

    def _editable_case(self, user: User, case_id: str) -> Case:
        if user.role != "clinician":
            raise Forbidden("forbidden", "Only clinicians can change a case.")
        case = self._case_for(user, case_id)
        if case.status == "finalized":
            raise Conflict("case_finalized", "This case is finalized and can no longer be edited.")
        return case

    def visible_cases(self, user: User) -> list[Case]:
        with self._lock:
            cases: Iterable[Case] = self.cases.values()
            if user.role == "patient":
                cases = [c for c in cases if c.patient_id == user.patient_id]
            return sorted(cases, key=lambda c: c.created_at, reverse=True)

    def summarize(self, case: Case) -> CaseSummary:
        a = case.analysis
        return CaseSummary(
            id=case.id,
            patient_id=case.patient_id,
            patient_name=self.patients[case.patient_id].name,
            specimen=case.specimen,
            specimen_short=self.catalog.specimen(case.specimen).short,
            status=case.status,
            image_url=case.image_url,
            created_at=case.created_at,
            updated_at=case.updated_at,
            top_label=a.top_label if a else None,
            top_malignant=a.top_malignant if a else None,
            confidence=a.confidence if a else None,
            meets_threshold=a.meets_threshold if a else None,
            final_label=case.review.final_label if case.review else None,
            annotation_count=len(case.annotations),
            note_count=len(case.notes),
        )

    def get_case(self, user: User, case_id: str) -> Case:
        with self._lock:
            return self._case_for(user, case_id)

    # ------------------------------------------------------------ create + analyze (UC-2)

    def create_case(self, user: User, patient_id: str, sample: Sample, at: Optional[datetime] = None) -> Case:
        self.require(user, "upload")
        with self._lock:
            self.get_patient(patient_id)
            now = at or self.clock()
            spec = self.catalog.spec_of(sample)
            case = Case(
                id=self._next_case_id(),
                patient_id=patient_id,
                specimen=spec.id,
                specimen_name=spec.name,
                sample_id=sample.id,
                image_url=sample.image_url,
                image_name=sample.file,
                width=sample.width,
                height=sample.height,
                status="queued",
                created_by=user.id,
                created_by_name=user.name,
                created_at=now,
                updated_at=now,
                dataset_label=self.catalog.class_label(sample.ground_truth),
            )
            self.cases[case.id] = case
            self.log(user, "case.created", case.id, f"{spec.short} {sample.file} for {patient_id}", at=now)
            return case

    def start_analysis(self, user: User, case_id: str) -> Case:
        self.require(user, "upload")
        with self._lock:
            case = self._case_for(user, case_id)
            if case.analysis is not None:
                raise Conflict("already_analyzed", "This case has already been analyzed.")
            case.status = "analyzing"
            case.updated_at = self.clock()
            self.log(user, "analysis.started", case.id)
            return case

    def abandon_analysis(self, case_id: str) -> None:
        """Called if the client disconnects mid-stream, so the case can be re-run."""
        with self._lock:
            case = self.cases.get(case_id)
            if case and case.analysis is None and case.status == "analyzing":
                case.status = "queued"

    def complete_analysis(self, user: Optional[User], case_id: str, at: Optional[datetime] = None) -> Case:
        with self._lock:
            case = self.cases[case_id]
            now = at or self.clock()
            sample = self.catalog.get(case.sample_id)
            case.analysis = build_analysis(self.catalog, sample, now=now)
            case.status = "awaiting_review"
            case.updated_at = now
            a = case.analysis
            detail = f"{a.top_label} at {a.confidence:.1%}"
            if not a.meets_threshold:
                detail += f" (below {a.threshold:.0%} threshold)"
            self.log(user, "analysis.completed", case.id, detail, at=now)
            return case

    # ------------------------------------------------------------ annotations (FR-7)

    def _touch_review(self, case: Case) -> None:
        if case.status == "awaiting_review":
            case.status = "in_review"
        case.updated_at = self.clock()

    def add_annotation(self, user: User, case_id: str, body: AnnotationIn) -> Annotation:
        self.require(user, "annotate")
        with self._lock:
            case = self._editable_case(user, case_id)
            if case.analysis is None:
                raise Conflict("not_analyzed", "Annotate after the analysis has finished.")
            if body.kind == "box" and (body.w <= 0 or body.h <= 0):
                raise Invalid("invalid_box", "A box annotation needs a width and height.")
            now = self.clock()
            ann = Annotation(
                id=self._next_item_id("A"),
                kind=body.kind,
                x=body.x,
                y=body.y,
                w=min(body.w, 1 - body.x),
                h=min(body.h, 1 - body.y),
                label=body.label.strip(),
                text=body.text.strip(),
                author_id=user.id,
                author_name=user.name,
                created_at=now,
                updated_at=now,
            )
            case.annotations.append(ann)
            self._touch_review(case)
            self.log(user, "annotation.created", case.id, ann.label or ann.text[:60])
            return ann

    def update_annotation(self, user: User, case_id: str, ann_id: str, patch: AnnotationPatch) -> Annotation:
        self.require(user, "annotate")
        with self._lock:
            case = self._editable_case(user, case_id)
            ann = next((a for a in case.annotations if a.id == ann_id), None)
            if ann is None:
                raise NotFound("annotation_not_found", f"No annotation {ann_id} on {case_id}.")
            changes = patch.model_dump(exclude_none=True)
            for key, value in changes.items():
                setattr(ann, key, value.strip() if isinstance(value, str) else value)
            ann.w = min(ann.w, 1 - ann.x)
            ann.h = min(ann.h, 1 - ann.y)
            ann.updated_at = self.clock()
            self._touch_review(case)
            self.log(user, "annotation.updated", case.id, f"{ann_id}: {', '.join(changes) or 'no changes'}")
            return ann

    def delete_annotation(self, user: User, case_id: str, ann_id: str) -> None:
        self.require(user, "annotate")
        with self._lock:
            case = self._editable_case(user, case_id)
            before = len(case.annotations)
            case.annotations = [a for a in case.annotations if a.id != ann_id]
            if len(case.annotations) == before:
                raise NotFound("annotation_not_found", f"No annotation {ann_id} on {case_id}.")
            self._touch_review(case)
            self.log(user, "annotation.deleted", case.id, ann_id)

    # ------------------------------------------------------------ notes

    def add_note(self, user: User, case_id: str, body: NoteIn) -> Note:
        self.require(user, "annotate")
        with self._lock:
            case = self._editable_case(user, case_id)
            text = body.text.strip()
            if not text:
                raise Invalid("empty_note", "A note needs some text.", {"text": "Required"})
            note = Note(
                id=self._next_item_id("N"),
                text=text,
                visibility=body.visibility,
                author_id=user.id,
                author_name=user.name,
                created_at=self.clock(),
            )
            case.notes.append(note)
            self._touch_review(case)
            self.log(user, "note.created", case.id, f"{note.visibility} note")
            return note

    def delete_note(self, user: User, case_id: str, note_id: str) -> None:
        self.require(user, "annotate")
        with self._lock:
            case = self._editable_case(user, case_id)
            before = len(case.notes)
            case.notes = [n for n in case.notes if n.id != note_id]
            if len(case.notes) == before:
                raise NotFound("note_not_found", f"No note {note_id} on {case_id}.")
            self._touch_review(case)
            self.log(user, "note.deleted", case.id, note_id)

    # ------------------------------------------------------------ finalize (UC-3, FR-8)

    def finalize(self, user: User, case_id: str, body: FinalizeIn) -> Case:
        self.require(user, "finalize")
        with self._lock:
            case = self._editable_case(user, case_id)
            if case.analysis is None:
                raise Conflict("not_analyzed", "A case can only be finalized after analysis.")

            top = case.analysis.top_class
            final = (body.final_diagnosis or "").strip() or None
            summary = (body.patient_summary or "").strip()

            missing: dict[str, str] = {}
            if body.verdict is None:
                missing["verdict"] = "Choose whether you concur with or override the model classification."
            if body.verdict == "concur" and final is None:
                final = top
            if final is None:
                missing["final_diagnosis"] = "Choose the final diagnosis."
            if not summary:
                missing["patient_summary"] = "Write a summary the patient will see."
            if missing:
                raise Invalid("missing_fields", "Some required review fields are missing.", missing)

            assert final is not None and body.verdict is not None
            if final not in self.catalog.classes:
                raise Invalid("unknown_diagnosis", f"Unknown diagnosis {final!r}.", {"final_diagnosis": "Unknown class"})
            if body.verdict == "concur" and final != top:
                raise Invalid(
                    "verdict_mismatch",
                    "Concurring means the final diagnosis must match the model classification.",
                    {"final_diagnosis": f"Must be {self.catalog.class_label(top)} to concur"},
                )
            if body.verdict == "override" and final == top:
                raise Invalid(
                    "verdict_mismatch",
                    "An override needs a diagnosis that differs from the model classification.",
                    {"final_diagnosis": "Pick a different diagnosis to override"},
                )

            now = self.clock()
            case.review = Review(
                reviewer_id=user.id,
                reviewer_name=user.name,
                reviewer_title=user.title,
                verdict=body.verdict,
                final_diagnosis=final,
                final_label=self.catalog.class_label(final),
                final_malignant=self.catalog.is_malignant(final),
                patient_summary=summary,
                finalized_at=now,
            )
            case.status = "finalized"
            case.updated_at = now
            self.log(
                user,
                "case.finalized",
                case.id,
                f"{body.verdict} → {case.review.final_label} (reviewer {user.id})",
            )
            return case

    # ------------------------------------------------------------ patient view

    def patient_view(self, case: Case) -> PatientCaseView:
        submitted = TimelineStep(label="Sample received", done=True, at=case.created_at)
        analyzed = TimelineStep(
            label="Image analysis complete",
            done=case.analysis is not None,
            at=case.analysis.completed_at if case.analysis else None,
        )
        reviewed = TimelineStep(
            label="Reviewed by your care team",
            done=case.review is not None,
            at=case.review.finalized_at if case.review else None,
        )
        timeline = [submitted, analyzed, reviewed]

        short = self.catalog.specimen(case.specimen).short
        if case.review is None:
            return PatientCaseView(
                id=case.id,
                specimen=case.specimen,
                specimen_short=short,
                status="in_progress",
                status_label="Under review",
                created_at=case.created_at,
                timeline=timeline,
            )

        r = case.review
        regions = case.analysis.regions if case.analysis and r.final_malignant else []
        # If the reviewer overrode a benign AI call, no region is marked suspicious;
        # show every candidate cell rather than none.
        shown = [reg for reg in regions if reg.suspicious] or regions
        return PatientCaseView(
            id=case.id,
            specimen=case.specimen,
            specimen_short=short,
            status="ready",
            status_label="Results ready",
            created_at=case.created_at,
            finalized_at=r.finalized_at,
            image_url=case.image_url,
            width=case.width,
            height=case.height,
            regions=shown,
            result=PatientResult(label=r.final_label, malignant=r.final_malignant, summary=r.patient_summary),
            notes=[n for n in case.notes if n.visibility == "patient"],
            reviewer=Reviewer(name=r.reviewer_name, title=r.reviewer_title),
            timeline=timeline,
        )
