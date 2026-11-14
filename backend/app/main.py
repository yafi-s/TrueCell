"""TrueCell demo API.

Run:  uvicorn app.main:create_app --factory --reload --port 8000   (from backend/)

Identity is a demo persona sent in the `X-Demo-User` header instead of a login
(FR-1 is simulated). Role checks (FR-2) are still enforced on every route.
"""

from __future__ import annotations

import asyncio
import io
import json
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import AsyncIterator, Optional

from fastapi import Depends, FastAPI, File, Form, Header, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .analysis import analysis_stages
from .catalog import Catalog
from .config import BACKEND_DIR, Settings, load_settings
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
    ReportOut,
    User,
)
from .seed import seed
from .store import Conflict, DemoStore, Forbidden, NotFound, StoreError, Unauthorized
from .validation import UploadRejected, validate_upload

FRONTEND_DIST = BACKEND_DIR.parent / "frontend" / "dist"


def create_app(settings: Optional[Settings] = None) -> FastAPI:
    settings = settings or load_settings()
    catalog = Catalog(settings.data_dir)

    app = FastAPI(title="TrueCell demo API", version="0.1.0")
    app.state.settings = settings
    app.state.catalog = catalog

    def reset_store() -> DemoStore:
        store = DemoStore(catalog)
        seed(store, now=datetime.now(timezone.utc))
        app.state.store = store
        return store

    reset_store()

    # ------------------------------------------------------------ errors

    @app.exception_handler(StoreError)
    async def store_error(_: Request, exc: StoreError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content={"detail": {"code": exc.code, "message": exc.message, "fields": exc.fields}},
        )

    @app.exception_handler(UploadRejected)
    async def upload_error(_: Request, exc: UploadRejected) -> JSONResponse:
        return JSONResponse(status_code=422, content={"detail": {"code": exc.code, "message": exc.message}})

    # ------------------------------------------------------------ identity

    def store_dep() -> DemoStore:
        return app.state.store

    def current_user(
        x_demo_user: Optional[str] = Header(default=None),
        store: DemoStore = Depends(store_dep),
    ) -> User:
        if not x_demo_user:
            raise Unauthorized("no_persona", "Pick a persona (X-Demo-User header).")
        user = store.get_user(x_demo_user)
        if user is None:
            raise Unauthorized("unknown_persona", f"Unknown persona {x_demo_user!r}.")
        return user

    def clinician(user: User = Depends(current_user)) -> User:
        if user.role != "clinician":
            raise Forbidden("forbidden", "This area is for clinicians.")
        return user

    # ------------------------------------------------------------ public

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True, "samples": len(catalog.samples)}

    @app.get("/api/personas", response_model=list[User])
    def personas(store: DemoStore = Depends(store_dep)) -> list[User]:
        return list(store.users.values())

    def specimen_or_404(specimen_id: Optional[str]):
        if specimen_id is None:
            return catalog.default_specimen
        if specimen_id not in catalog.specimens:
            raise NotFound("unknown_specimen", f"No specimen type {specimen_id!r}.")
        return catalog.specimen(specimen_id)

    @app.get("/api/models")
    def model_cards() -> list[dict]:
        return catalog.model_cards()

    @app.get("/api/model")
    def model_card(specimen: Optional[str] = None) -> dict:
        return specimen_or_404(specimen).card()

    @app.get("/api/showcase")
    def showcase() -> dict:
        """Public data for the landing page's layered hero (one held-out blood sample)."""
        spec = catalog.default_specimen
        sample = catalog.samples.get(str(spec.model.get("hero_sample", ""))) or catalog.get(spec.sample_ids[0])
        return {
            "sample_id": sample.id,
            "image_url": sample.image_url,
            "heatmap_url": sample.heatmap_url,
            "width": sample.width,
            "height": sample.height,
            "top_label": catalog.class_label(sample.top_class),
            "confidence": sample.confidence,
            "regions": [r.model_dump() for r in sample.regions],
        }

    @app.post("/api/demo/reset")
    def reset() -> dict:
        store = reset_store()
        return {"ok": True, "cases": len(store.cases)}

    @app.get("/api/samples/pack.zip")
    def sample_pack() -> Response:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as zf:
            for s in catalog.samples.values():
                zf.write(catalog.image_path(s), arcname=f"truecell-samples/{s.file}")
        return Response(
            content=buf.getvalue(),
            media_type="application/zip",
            headers={"Content-Disposition": 'attachment; filename="truecell-samples.zip"'},
        )

    # ------------------------------------------------------------ clinician lookups

    @app.get("/api/samples")
    def samples(_: User = Depends(clinician), store: DemoStore = Depends(store_dep)) -> list[dict]:
        used: dict[str, list[str]] = {}
        for c in store.cases.values():
            used.setdefault(c.sample_id, []).append(c.id)
        return [
            {
                "id": s.id,
                "specimen": s.specimen,
                "file": s.file,
                "image_url": s.image_url,
                "width": s.width,
                "height": s.height,
                "used_in": used.get(s.id, []),
            }
            for s in catalog.samples.values()
        ]

    @app.get("/api/patients", response_model=list[Patient])
    def patients(_: User = Depends(clinician), store: DemoStore = Depends(store_dep)) -> list[Patient]:
        return list(store.patients.values())

    @app.get("/api/audit", response_model=list[AuditEvent])
    def audit(
        case_id: Optional[str] = None,
        user: User = Depends(clinician),
        store: DemoStore = Depends(store_dep),
    ) -> list[AuditEvent]:
        store.require(user, "audit")
        events = store.audit if case_id is None else [e for e in store.audit if e.case_id == case_id]
        return list(reversed(events))

    # ------------------------------------------------------------ cases (role-scoped, FR-2)

    @app.get("/api/cases")
    def list_cases(user: User = Depends(current_user), store: DemoStore = Depends(store_dep)):
        cases = store.visible_cases(user)
        if user.role == "patient":
            return [store.patient_view(c).model_dump(mode="json") for c in cases]
        return [store.summarize(c).model_dump(mode="json") for c in cases]

    @app.get("/api/cases/{case_id}")
    def get_case(case_id: str, user: User = Depends(current_user), store: DemoStore = Depends(store_dep)):
        case = store.get_case(user, case_id)
        if user.role == "patient":
            return store.patient_view(case).model_dump(mode="json")
        return case.model_dump(mode="json")

    @app.post("/api/cases", response_model=Case, status_code=201)
    async def create_case(
        patient_id: str = Form(...),
        file: UploadFile = File(...),
        specimen: Optional[str] = Form(None),
        user: User = Depends(clinician),
        store: DemoStore = Depends(store_dep),
    ) -> Case:
        store.require(user, "upload")
        store.get_patient(patient_id)
        if specimen is not None:
            specimen_or_404(specimen)
        # Read one byte past the limit so oversize files are detected without
        # buffering arbitrarily large uploads.
        data = await file.read(settings.max_upload_bytes + 1)
        name = file.filename or "upload"
        try:
            validate_upload(data, settings.max_upload_bytes)
        except UploadRejected as exc:
            store.log(user, "image.rejected", detail=f"{name}: {exc.code}")
            raise
        sample = catalog.match(data)
        if sample is None:
            store.log(user, "image.rejected", detail=f"{name}: not_in_demo_set")
            raise UploadRejected(
                "not_in_demo_set",
                "This demo only analyzes the curated sample images. "
                "Download the sample pack and upload one of those files.",
            )
        if specimen is not None and sample.specimen != specimen:
            actual = catalog.spec_of(sample)
            store.log(user, "image.rejected", detail=f"{name}: specimen_mismatch ({specimen} chosen, image is {actual.id})")
            raise UploadRejected(
                "specimen_mismatch",
                f"This image is a {actual.short.lower()}, not a {catalog.specimen(specimen).short.lower()}. "
                f"Choose \"{actual.short}\" as the specimen type.",
            )
        store.log(user, "image.uploaded", detail=f"{name} matched sample {sample.id}")
        return store.create_case(user, patient_id, sample)

    @app.post("/api/cases/{case_id}/analysis")
    async def run_analysis(
        case_id: str,
        user: User = Depends(clinician),
        store: DemoStore = Depends(store_dep),
    ) -> StreamingResponse:
        """Stream NDJSON progress events, then the result (FastAPI streaming JSON per the SRS)."""
        case = store.start_analysis(user, case_id)
        sample = catalog.get(case.sample_id)
        stages = analysis_stages(catalog, sample)
        delay = settings.stream_delay

        async def events() -> AsyncIterator[bytes]:
            finished = False
            try:
                for stage in stages:
                    yield _line({"type": "stage", **stage.__dict__})
                    if delay:
                        await asyncio.sleep(delay)
                done = store.complete_analysis(user, case_id)
                finished = True
                yield _line({"type": "result", "case": done.model_dump(mode="json")})
            finally:
                if not finished:
                    store.abandon_analysis(case_id)

        return StreamingResponse(events(), media_type="application/x-ndjson")

    # ------------------------------------------------------------ annotations (FR-7)

    @app.post("/api/cases/{case_id}/annotations", response_model=Annotation, status_code=201)
    def add_annotation(
        case_id: str, body: AnnotationIn, user: User = Depends(clinician), store: DemoStore = Depends(store_dep)
    ) -> Annotation:
        return store.add_annotation(user, case_id, body)

    @app.patch("/api/cases/{case_id}/annotations/{ann_id}", response_model=Annotation)
    def update_annotation(
        case_id: str,
        ann_id: str,
        body: AnnotationPatch,
        user: User = Depends(clinician),
        store: DemoStore = Depends(store_dep),
    ) -> Annotation:
        return store.update_annotation(user, case_id, ann_id, body)

    @app.delete("/api/cases/{case_id}/annotations/{ann_id}", status_code=204)
    def delete_annotation(
        case_id: str, ann_id: str, user: User = Depends(clinician), store: DemoStore = Depends(store_dep)
    ) -> Response:
        store.delete_annotation(user, case_id, ann_id)
        return Response(status_code=204)

    # ------------------------------------------------------------ notes

    @app.post("/api/cases/{case_id}/notes", response_model=Note, status_code=201)
    def add_note(
        case_id: str, body: NoteIn, user: User = Depends(clinician), store: DemoStore = Depends(store_dep)
    ) -> Note:
        return store.add_note(user, case_id, body)

    @app.delete("/api/cases/{case_id}/notes/{note_id}", status_code=204)
    def delete_note(
        case_id: str, note_id: str, user: User = Depends(clinician), store: DemoStore = Depends(store_dep)
    ) -> Response:
        store.delete_note(user, case_id, note_id)
        return Response(status_code=204)

    # ------------------------------------------------------------ finalize + report

    @app.post("/api/cases/{case_id}/finalize", response_model=Case)
    def finalize(
        case_id: str, body: FinalizeIn, user: User = Depends(clinician), store: DemoStore = Depends(store_dep)
    ) -> Case:
        return store.finalize(user, case_id, body)

    @app.get("/api/cases/{case_id}/report", response_model=ReportOut)
    def report(case_id: str, user: User = Depends(current_user), store: DemoStore = Depends(store_dep)) -> ReportOut:
        case = store.get_case(user, case_id)
        if case.review is None:
            raise Conflict("not_finalized", "Reports can only be exported for finalized cases.")
        notes = case.notes if user.role == "clinician" else [n for n in case.notes if n.visibility == "patient"]
        export_case = case
        if user.role == "patient":
            # Patients get the finalized record without internal notes or annotations.
            export_case = case.model_copy(update={"notes": notes, "annotations": []})
        store.log(user, "report.exported", case.id)
        return ReportOut(
            case=export_case,
            patient=store.get_patient(case.patient_id),
            classes=list(catalog.specimen(case.specimen).classes.values()),
            model={
                **{k: catalog.specimen(case.specimen).model.get(k) for k in ("name", "version", "architecture", "threshold", "metrics", "dataset")},
                "specimen": case.specimen_name,
            },
            notes=notes,
            generated_at=datetime.now(timezone.utc),
            generated_by=user.name,
        )

    # ------------------------------------------------------------ static files

    app.mount("/static/specimens", StaticFiles(directory=settings.data_dir / "specimens"), name="specimens")

    # Serve the built React app (npm run build) so the demo runs as one process.
    if FRONTEND_DIST.exists():
        app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str) -> FileResponse:
            candidate = FRONTEND_DIST / path
            if path and candidate.is_file() and FRONTEND_DIST in candidate.resolve().parents:
                return FileResponse(candidate)
            return FileResponse(FRONTEND_DIST / "index.html")

    return app


def _line(obj: dict) -> bytes:
    return (json.dumps(obj, default=str) + "\n").encode("utf-8")

