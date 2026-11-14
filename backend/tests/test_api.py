"""End-to-end API behaviour, organized by requirement."""

import io
import json

from PIL import Image

from conftest import DOCTOR, TECH, as_user

JORDAN = as_user("u-p-001")
WEI = as_user("u-p-003")


def upload(client, sample_bytes, sample_id="s04", patient_id="P-002", headers=DOCTOR):
    name, data = sample_bytes(sample_id)
    return client.post(
        "/api/cases",
        data={"patient_id": patient_id},
        files={"file": (name, data, "application/octet-stream")},
        headers=headers,
    )


def analyze(client, case_id, headers=DOCTOR):
    with client.stream("POST", f"/api/cases/{case_id}/analysis", headers=headers) as r:
        assert r.status_code == 200, r.read()
        return [json.loads(line) for line in r.iter_lines() if line]


def new_analyzed_case(client, sample_bytes, sample_id="s04"):
    case = upload(client, sample_bytes, sample_id).json()
    analyze(client, case["id"])
    return case["id"]


# ------------------------------------------------------------ identity (FR-1 simulated)


def test_personas_listed_without_auth(client):
    people = client.get("/api/personas").json()
    roles = {p["role"] for p in people}
    assert roles == {"clinician", "patient"}


def test_missing_or_unknown_persona_is_401(client):
    assert client.get("/api/cases").status_code == 401
    assert client.get("/api/cases", headers=as_user("nobody")).status_code == 401


# ------------------------------------------------------------ FR-2 scoping


def test_patient_sees_only_their_own_cases(client):
    cases = client.get("/api/cases", headers=JORDAN).json()
    assert cases, "seed gives Jordan a finalized case"
    all_cases = client.get("/api/cases", headers=DOCTOR).json()
    jordan_ids = {c["id"] for c in all_cases if c["patient_id"] == "P-001"}
    assert {c["id"] for c in cases} == jordan_ids


def test_patient_cannot_open_someone_elses_case(client):
    all_cases = client.get("/api/cases", headers=DOCTOR).json()
    other = next(c for c in all_cases if c["patient_id"] != "P-001")
    r = client.get(f"/api/cases/{other['id']}", headers=JORDAN)
    assert r.status_code == 404  # existence is not revealed


def test_patient_view_hides_unreviewed_ai_output(client):
    pending = client.get("/api/cases", headers=WEI).json()[0]
    assert pending["status"] == "in_progress"
    assert pending["result"] is None
    assert pending["image_url"] is None
    assert pending["regions"] == []
    assert "analysis" not in pending


def test_patient_view_after_finalize_shows_only_patient_notes(client):
    ready = client.get("/api/cases", headers=JORDAN).json()[0]
    assert ready["status"] == "ready"
    assert ready["result"]["malignant"] is True
    assert ready["notes"] and all(n["visibility"] == "patient" for n in ready["notes"])
    assert ready["reviewer"]["name"] == "Dr. Elena Park"


def test_patients_cannot_reach_clinician_routes(client):
    for path in ("/api/samples", "/api/patients", "/api/audit"):
        assert client.get(path, headers=JORDAN).status_code == 403


# ------------------------------------------------------------ FR-4 upload + UC-2 analyze


def test_upload_matching_sample_creates_queued_case(client, sample_bytes):
    r = upload(client, sample_bytes)
    assert r.status_code == 201, r.text
    case = r.json()
    assert case["status"] == "queued"
    assert case["sample_id"] == "s04"
    assert case["analysis"] is None


def test_upload_unknown_image_is_rejected(client):
    buf = io.BytesIO()
    Image.new("RGB", (5, 5), (1, 2, 3)).save(buf, format="PNG")
    r = client.post(
        "/api/cases",
        data={"patient_id": "P-001"},
        files={"file": ("mine.png", buf.getvalue(), "image/png")},
        headers=DOCTOR,
    )
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "not_in_demo_set"


def test_upload_wrong_format_is_rejected(client):
    buf = io.BytesIO()
    Image.new("RGB", (5, 5)).save(buf, format="GIF")
    r = client.post(
        "/api/cases",
        data={"patient_id": "P-001"},
        files={"file": ("x.png", buf.getvalue(), "image/png")},
        headers=DOCTOR,
    )
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "unsupported_format"


def test_upload_over_limit_is_rejected(app, client):
    limit = app.state.settings.max_upload_bytes
    big = b"\xff\xd8\xff" + b"\0" * limit
    r = client.post(
        "/api/cases",
        data={"patient_id": "P-001"},
        files={"file": ("big.jpg", big, "image/jpeg")},
        headers=DOCTOR,
    )
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "too_large"


def test_upload_requires_known_patient(client, sample_bytes):
    assert upload(client, sample_bytes, patient_id="P-999").status_code == 404


def test_analysis_streams_stages_then_result(client, sample_bytes):
    case = upload(client, sample_bytes, "s03").json()
    events = analyze(client, case["id"])
    stages = [e for e in events if e["type"] == "stage"]
    assert len(stages) >= 5
    assert events[-1]["type"] == "result"
    result = events[-1]["case"]
    assert result["status"] == "awaiting_review"
    a = result["analysis"]
    # FR-3, FR-5, FR-6, FR-9 are all present in the result.
    assert a["meets_threshold"] is False
    assert "below_threshold" in a["flags"]
    assert a["regions"] and all(0 <= r["confidence"] <= 1 for r in a["regions"])

    again = client.post(f"/api/cases/{case['id']}/analysis", headers=DOCTOR)
    assert again.status_code == 409


# ------------------------------------------------------------ FR-7 annotations


def test_annotation_create_edit_delete(client, sample_bytes):
    cid = new_analyzed_case(client, sample_bytes)
    r = client.post(
        f"/api/cases/{cid}/annotations",
        json={"kind": "box", "x": 0.2, "y": 0.3, "w": 0.1, "h": 0.1, "label": "Blast", "text": "check"},
        headers=TECH,
    )
    assert r.status_code == 201, r.text
    ann = r.json()
    assert client.get(f"/api/cases/{cid}", headers=DOCTOR).json()["status"] == "in_review"

    r = client.patch(f"/api/cases/{cid}/annotations/{ann['id']}", json={"text": "  revised  "}, headers=DOCTOR)
    assert r.status_code == 200
    assert r.json()["text"] == "revised"

    assert client.delete(f"/api/cases/{cid}/annotations/{ann['id']}", headers=DOCTOR).status_code == 204
    assert client.get(f"/api/cases/{cid}", headers=DOCTOR).json()["annotations"] == []
    assert client.delete(f"/api/cases/{cid}/annotations/{ann['id']}", headers=DOCTOR).status_code == 404


def test_annotation_coordinates_are_validated_and_clamped(client, sample_bytes):
    cid = new_analyzed_case(client, sample_bytes)
    bad = client.post(f"/api/cases/{cid}/annotations", json={"kind": "point", "x": 1.4, "y": 0.2}, headers=DOCTOR)
    assert bad.status_code == 422
    empty_box = client.post(f"/api/cases/{cid}/annotations", json={"kind": "box", "x": 0.1, "y": 0.1}, headers=DOCTOR)
    assert empty_box.status_code == 422
    clamped = client.post(
        f"/api/cases/{cid}/annotations",
        json={"kind": "box", "x": 0.9, "y": 0.9, "w": 0.5, "h": 0.5},
        headers=DOCTOR,
    ).json()
    assert round(clamped["x"] + clamped["w"], 6) <= 1 and round(clamped["y"] + clamped["h"], 6) <= 1


def test_cannot_annotate_before_analysis(client, sample_bytes):
    case = upload(client, sample_bytes).json()
    r = client.post(f"/api/cases/{case['id']}/annotations", json={"x": 0.5, "y": 0.5}, headers=DOCTOR)
    assert r.status_code == 409


def test_patients_cannot_annotate(client):
    cid = client.get("/api/cases", headers=JORDAN).json()[0]["id"]
    r = client.post(f"/api/cases/{cid}/annotations", json={"x": 0.5, "y": 0.5}, headers=JORDAN)
    assert r.status_code == 403


def test_notes_add_and_delete(client, sample_bytes):
    cid = new_analyzed_case(client, sample_bytes)
    note = client.post(f"/api/cases/{cid}/notes", json={"text": "Looks reactive", "visibility": "patient"}, headers=TECH)
    assert note.status_code == 201
    assert client.post(f"/api/cases/{cid}/notes", json={"text": "   "}, headers=TECH).status_code == 422
    assert client.delete(f"/api/cases/{cid}/notes/{note.json()['id']}", headers=TECH).status_code == 204


# ------------------------------------------------------------ UC-3 finalize + FR-8


def test_finalize_reports_every_missing_field(client, sample_bytes):
    cid = new_analyzed_case(client, sample_bytes)
    r = client.post(f"/api/cases/{cid}/finalize", json={}, headers=DOCTOR)
    assert r.status_code == 422
    fields = r.json()["detail"]["fields"]
    assert set(fields) == {"verdict", "final_diagnosis", "patient_summary"}


def test_technician_cannot_finalize(client, sample_bytes):
    cid = new_analyzed_case(client, sample_bytes)
    r = client.post(
        f"/api/cases/{cid}/finalize",
        json={"verdict": "concur", "patient_summary": "ok"},
        headers=TECH,
    )
    assert r.status_code == 403


def test_concur_must_match_and_override_must_differ(client, sample_bytes):
    cid = new_analyzed_case(client, sample_bytes)  # AI says early_pre_b
    concur_wrong = client.post(
        f"/api/cases/{cid}/finalize",
        json={"verdict": "concur", "final_diagnosis": "benign", "patient_summary": "x"},
        headers=DOCTOR,
    )
    assert concur_wrong.json()["detail"]["code"] == "verdict_mismatch"
    override_same = client.post(
        f"/api/cases/{cid}/finalize",
        json={"verdict": "override", "final_diagnosis": "early_pre_b", "patient_summary": "x"},
        headers=DOCTOR,
    )
    assert override_same.json()["detail"]["code"] == "verdict_mismatch"


def test_finalize_records_reviewer_and_locks_case(client, sample_bytes):
    cid = new_analyzed_case(client, sample_bytes, "s03")  # AI says pre_b, truth is early_pre_b
    r = client.post(
        f"/api/cases/{cid}/finalize",
        json={"verdict": "override", "final_diagnosis": "early_pre_b", "patient_summary": "Summary for patient."},
        headers=DOCTOR,
    )
    assert r.status_code == 200, r.text
    review = r.json()["review"]
    assert review["reviewer_id"] == "u-park"  # FR-8
    assert review["final_label"] == "Early Pre-B ALL"
    assert r.json()["status"] == "finalized"

    # Finalized cases are read-only.
    assert client.post(f"/api/cases/{cid}/notes", json={"text": "late"}, headers=DOCTOR).status_code == 409
    again = client.post(
        f"/api/cases/{cid}/finalize",
        json={"verdict": "concur", "patient_summary": "x"},
        headers=DOCTOR,
    )
    assert again.status_code == 409


# ------------------------------------------------------------ FR-10 report


def test_report_requires_finalized_case(client, sample_bytes):
    cid = new_analyzed_case(client, sample_bytes)
    assert client.get(f"/api/cases/{cid}/report", headers=DOCTOR).status_code == 409


def test_report_contains_image_ai_results_scores_and_notes(client):
    cid = client.get("/api/cases", headers=JORDAN).json()[0]["id"]
    rep = client.get(f"/api/cases/{cid}/report", headers=DOCTOR).json()
    case = rep["case"]
    assert case["image_url"].startswith("/static/specimens/blood/samples/")
    assert case["analysis"]["probabilities"]
    assert all("confidence" in r for r in case["analysis"]["regions"])
    assert {n["visibility"] for n in rep["notes"]} == {"internal", "patient"}
    assert case["review"]["reviewer_id"] == "u-park"


def test_patient_report_excludes_internal_notes(client):
    cid = client.get("/api/cases", headers=JORDAN).json()[0]["id"]
    rep = client.get(f"/api/cases/{cid}/report", headers=JORDAN).json()
    assert rep["notes"] and all(n["visibility"] == "patient" for n in rep["notes"])
    assert all(n["visibility"] == "patient" for n in rep["case"]["notes"])
    assert rep["case"]["annotations"] == []


# ------------------------------------------------------------ audit + demo controls


def test_audit_log_records_workflow(client, sample_bytes):
    cid = new_analyzed_case(client, sample_bytes)
    client.post(f"/api/cases/{cid}/notes", json={"text": "hello"}, headers=TECH)
    actions = [e["action"] for e in client.get(f"/api/audit?case_id={cid}", headers=DOCTOR).json()]
    assert actions == ["note.created", "analysis.completed", "analysis.started", "case.created"]


def test_rejected_uploads_are_audited(client):
    client.post(
        "/api/cases",
        data={"patient_id": "P-001"},
        files={"file": ("x.txt", b"hello", "text/plain")},
        headers=TECH,
    )
    latest = client.get("/api/audit", headers=DOCTOR).json()[0]
    assert latest["action"] == "image.rejected"
    assert latest["actor_id"] == "u-hale"


def test_reset_restores_seed(client, sample_bytes):
    before = len(client.get("/api/cases", headers=DOCTOR).json())
    upload(client, sample_bytes)
    assert len(client.get("/api/cases", headers=DOCTOR).json()) == before + 1
    client.post("/api/demo/reset")
    assert len(client.get("/api/cases", headers=DOCTOR).json()) == before


def test_sample_pack_contains_every_sample(client):
    import zipfile

    r = client.get("/api/samples/pack.zip")
    names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert len(names) == 6 and all(n.startswith("truecell-samples/") for n in names)


def test_showcase_is_public_and_has_regions(client):
    show = client.get("/api/showcase").json()
    assert show["image_url"].startswith("/static/specimens/blood/")
    assert show["regions"] and {"polygon", "confidence"} <= set(show["regions"][0])


def test_model_card_and_samples(client):
    card = client.get("/api/model").json()
    assert card["threshold"] == 0.9 and card["sample_count"] == 4
    assert card["specimen"]["id"] == "blood"
    samples = client.get("/api/samples", headers=DOCTOR).json()
    assert {s["id"] for s in samples} == {"s01", "s02", "s03", "s04", "t01", "t02"}
    assert {s["specimen"] for s in samples} == {"blood", "tissue"}
    assert all("ground_truth" not in s for s in samples)


# ------------------------------------------------------------ specimen types


def test_models_lists_each_specimen(client):
    cards = client.get("/api/models").json()
    assert [c["specimen"]["id"] for c in cards] == ["blood", "tissue"]
    tissue = client.get("/api/model?specimen=tissue").json()
    assert tissue["specimen"]["region_mode"] == "attention" and tissue["sample_count"] == 2
    assert client.get("/api/model?specimen=bone").status_code == 404


def test_upload_must_match_chosen_specimen(client, sample_bytes):
    name, data = sample_bytes("s04")  # a blood smear
    r = client.post(
        "/api/cases",
        data={"patient_id": "P-002", "specimen": "tissue"},
        files={"file": (name, data, "image/png")},
        headers=DOCTOR,
    )
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "specimen_mismatch"
    assert "Blood smear" in r.json()["detail"]["message"]
    unknown = client.post(
        "/api/cases",
        data={"patient_id": "P-002", "specimen": "bone"},
        files={"file": (name, data, "image/png")},
        headers=DOCTOR,
    )
    assert unknown.status_code == 404


def test_tissue_case_uses_tissue_model_and_wording(client, sample_bytes):
    name, data = sample_bytes("t01")
    r = client.post(
        "/api/cases",
        data={"patient_id": "P-005", "specimen": "tissue"},
        files={"file": (name, data, "image/jpeg")},
        headers=DOCTOR,
    )
    assert r.status_code == 201, r.text
    case = r.json()
    assert case["specimen"] == "tissue" and case["specimen_name"].startswith("Lung and colon")
    events = analyze(client, case["id"])
    labels = [e["label"] for e in events if e["type"] == "stage"]
    assert "Mapping regions of interest" in labels and "Locating candidate cells" not in labels
    a = events[-1]["case"]["analysis"]
    assert a["specimen"] == "tissue" and a["model_version"] == "tissue-test-1"
    assert {p["id"] for p in a["probabilities"]} == {"lung_aca", "lung_n"}


def test_specimen_is_inferred_when_not_given(client, sample_bytes):
    case = upload(client, sample_bytes, "t02", patient_id="P-005").json()
    assert case["specimen"] == "tissue"


def test_patient_sees_specimen_type(client):
    cases = client.get("/api/cases", headers=as_user("u-p-005")).json()
    assert cases and {c["specimen_short"] for c in cases} == {"Tissue section"}


def test_report_lists_only_that_specimens_classes(client):
    cid = next(c["id"] for c in client.get("/api/cases", headers=DOCTOR).json() if c["specimen"] == "tissue" and c["status"] == "finalized")
    rep = client.get(f"/api/cases/{cid}/report", headers=DOCTOR).json()
    assert {c["id"] for c in rep["classes"]} == {"lung_aca", "lung_n"}
    assert rep["model"]["specimen"].startswith("Lung and colon")
