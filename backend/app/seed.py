"""Synthetic people and a starting set of cases in different workflow states.

All names are made up. The seeded cases are chosen from the catalog by their
properties (not hard-coded ids) so the scenario still holds after the model is
retrained:

* a finalized malignant case     -> the patient portal has a result to show
* a high-confidence case waiting -> the "needs review" queue is not empty
* the lowest-confidence case     -> FR-9's below-threshold flag is visible
* a finalized benign case        -> a reassuring result exists too
"""

from __future__ import annotations

from datetime import datetime, timedelta

from .catalog import Catalog, Sample
from .schemas import AnnotationIn, FinalizeIn, NoteIn, Patient, User
from .store import DemoStore

CLINICIANS = [
    User(
        id="u-park",
        name="Dr. Elena Park",
        role="clinician",
        title="Hematopathologist, MD",
        permissions=["upload", "annotate", "finalize", "audit"],
    ),
    User(
        id="u-hale",
        name="Marcus Hale",
        role="clinician",
        title="Medical Laboratory Technician",
        permissions=["upload", "annotate", "audit"],
    ),
]

PATIENTS = [
    Patient(id="P-001", name="Jordan Rivera", mrn="MRN-48213", dob="2011-03-14", sex="M"),
    Patient(id="P-002", name="Amara Okafor", mrn="MRN-48377", dob="2016-07-02", sex="F"),
    Patient(id="P-003", name="Wei Chen", mrn="MRN-48502", dob="1987-11-23", sex="M"),
    Patient(id="P-004", name="Sofia Marquez", mrn="MRN-48619", dob="2019-01-30", sex="F"),
    Patient(id="P-005", name="Margaret Ellis", mrn="MRN-48744", dob="1956-08-09", sex="F"),
]

PATIENT_USERS = [
    User(id=f"u-{p.id.lower()}", name=p.name, role="patient", title="Patient", permissions=[], patient_id=p.id)
    for p in PATIENTS
]


def _pick(catalog: Catalog, specimen: str) -> dict[str, Sample]:
    samples = [catalog.get(sid) for sid in catalog.specimen(specimen).sample_ids]
    malignant = sorted(
        (s for s in samples if catalog.is_malignant(s.top_class) and s.top_class == s.ground_truth),
        key=lambda s: s.confidence,
        reverse=True,
    )
    benign = sorted(
        (s for s in samples if not catalog.is_malignant(s.top_class)),
        key=lambda s: s.confidence,
        reverse=True,
    )
    lowest = min(samples, key=lambda s: s.confidence)

    chosen: dict[str, Sample] = {}
    used: set[str] = {lowest.id}
    chosen["flagged"] = lowest

    def first(pool: list[Sample], avoid_class: str | None = None) -> Sample | None:
        for s in pool:
            if s.id not in used and s.top_class != avoid_class:
                used.add(s.id)
                return s
        for s in pool:
            if s.id not in used:
                used.add(s.id)
                return s
        return None

    if (s := first(malignant)) is not None:
        chosen["finalized_malignant"] = s
    if (s := first(malignant, avoid_class=chosen.get("finalized_malignant", lowest).top_class)) is not None:
        chosen["awaiting"] = s
    if (s := first(benign)) is not None:
        chosen["finalized_benign"] = s
    return chosen


def seed(store: DemoStore, now: datetime) -> None:
    store.users = {u.id: u for u in CLINICIANS + PATIENT_USERS}
    store.patients = {p.id: p for p in PATIENTS}

    park, hale = CLINICIANS
    blood = "blood" if "blood" in store.catalog.specimens else store.catalog.default_specimen.id
    picks = _pick(store.catalog, blood)
    t0 = now - timedelta(days=3)

    def make(patient_id: str, sample: Sample, by: User, created: datetime):
        case = store.create_case(by, patient_id, sample, at=created)
        store.complete_analysis(by, case.id, at=created + timedelta(seconds=6))
        return case

    original_clock = store.clock

    def at(t: datetime):
        store.clock = lambda: t

    try:
        # 1. Finalized malignant case for Jordan.
        if (s := picks.get("finalized_malignant")) is not None:
            at(t0)
            c = make("P-001", s, hale, t0)
            at(t0 + timedelta(hours=2))
            top = max(c.analysis.regions, key=lambda r: r.attention, default=None) if c.analysis else None
            if top is not None:
                x, y, w, h = top.bbox
                store.add_annotation(
                    park,
                    c.id,
                    AnnotationIn(
                        kind="box",
                        x=max(0.0, x - 0.02),
                        y=max(0.0, y - 0.02),
                        w=min(1.0, w + 0.04),
                        h=min(1.0, h + 0.04),
                        label="Blast",
                        text="High N:C ratio, fine chromatin, visible nucleoli. Consistent with AI region.",
                    ),
                )
            store.add_note(
                park,
                c.id,
                NoteIn(
                    text="Morphology agrees with model. Recommend flow cytometry to confirm lineage.",
                    visibility="internal",
                ),
            )
            store.add_note(
                park,
                c.id,
                NoteIn(
                    text="Your hematology team will call you within 24 hours to plan next steps.",
                    visibility="patient",
                ),
            )
            assert c.analysis is not None
            store.finalize(
                park,
                c.id,
                FinalizeIn(
                    verdict="concur",
                    final_diagnosis=c.analysis.top_class,
                    patient_summary=(
                        "Your blood sample shows immature white cells (blasts) of the type seen in "
                        "acute lymphoblastic leukemia. This screening result needs confirmation with "
                        "further tests, which your care team will arrange."
                    ),
                ),
            )

        # 2. Finalized benign case for Sofia.
        if (s := picks.get("finalized_benign")) is not None:
            t = t0 + timedelta(days=1)
            at(t)
            c = make("P-004", s, hale, t)
            at(t + timedelta(hours=1))
            store.add_note(
                park,
                c.id,
                NoteIn(text="Hematogones only; no blast population identified.", visibility="internal"),
            )
            store.finalize(
                park,
                c.id,
                FinalizeIn(
                    verdict="concur",
                    final_diagnosis=c.analysis.top_class if c.analysis else None,
                    patient_summary=(
                        "Your blood sample shows normal immature B cells (hematogones), which are common "
                        "and not cancerous. No signs of leukemia were found."
                    ),
                ),
            )

        # 3. Below-threshold case for Wei, with a technician's draft notes (FR-9, FR-7).
        if (s := picks.get("flagged")) is not None:
            t = now - timedelta(hours=20)
            at(t)
            c = make("P-003", s, hale, t)
            at(t + timedelta(minutes=30))
            reg = max(c.analysis.regions, key=lambda r: r.attention, default=None) if c.analysis else None
            if reg is not None:
                store.add_annotation(
                    hale,
                    c.id,
                    AnnotationIn(
                        kind="point",
                        x=reg.bbox[0] + reg.bbox[2] / 2,
                        y=reg.bbox[1] + reg.bbox[3] / 2,
                        label="Check",
                        text="Model is unsure here. Nuclear outline looks irregular; needs physician read.",
                    ),
                )
            store.add_note(
                hale,
                c.id,
                NoteIn(text="Low-confidence result. Escalating to Dr. Park.", visibility="internal"),
            )

        # 4. Fresh high-confidence case for Amara, waiting for review.
        if (s := picks.get("awaiting")) is not None:
            t = now - timedelta(hours=2)
            at(t)
            make("P-002", s, hale, t)

        if "tissue" in store.catalog.specimens:
            _seed_tissue(store, make, at, park, hale, now)
    finally:
        store.clock = original_clock

    store.log(None, "demo.seeded", detail=f"{len(store.cases)} cases, {len(store.catalog.samples)} samples", at=now)


def _tissue_summary(label: str, class_id: str, malignant: bool) -> str:
    organ = "lung" if class_id.startswith("lung") else "colon"
    if malignant:
        return (
            f"The biopsy shows {label[0].lower() + label[1:]}, a type of {organ} cancer. Your care team will "
            "arrange further tests and discuss treatment options with you."
        )
    return f"The biopsy shows normal {organ} tissue. No cancer was found."


def _seed_tissue(store: DemoStore, make, at, park: User, hale: User, now: datetime) -> None:
    picks = _pick(store.catalog, "tissue")

    # 5. Finalized malignant biopsy for Margaret, visible in her patient portal.
    if (s := picks.get("finalized_malignant")) is not None:
        t = now - timedelta(days=2, hours=3)
        at(t)
        c = make("P-005", s, hale, t)
        at(t + timedelta(hours=3))
        store.add_note(
            park, c.id,
            NoteIn(text="Infiltrating malignant glands. Correlate with imaging; recommend immunohistochemistry.", visibility="internal"),
        )
        store.add_note(
            park, c.id,
            NoteIn(text="Your doctor's office will contact you to schedule a follow-up appointment.", visibility="patient"),
        )
        assert c.analysis is not None
        store.finalize(
            park, c.id,
            FinalizeIn(
                verdict="concur",
                final_diagnosis=c.analysis.top_class,
                patient_summary=_tissue_summary(c.analysis.top_label, c.analysis.top_class, c.analysis.top_malignant),
            ),
        )

    # 6. Lung biopsy for Wei, waiting for review.
    if (s := picks.get("awaiting")) is not None:
        t = now - timedelta(hours=5)
        at(t)
        make("P-003", s, hale, t)

    # 7. Lowest-confidence tissue result for Margaret, flagged by the technician.
    if (s := picks.get("flagged")) is not None:
        t = now - timedelta(hours=9)
        at(t)
        c = make("P-005", s, hale, t)
        at(t + timedelta(minutes=40))
        store.add_note(
            hale, c.id,
            NoteIn(text="Low-confidence tissue result. Requesting physician review.", visibility="internal"),
        )
