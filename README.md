# True Cell, Team 2

TrueCell is a demo of AI-assisted cancer screening on two specimen types, each with its own model:

- **Peripheral blood smears:** four classes (benign hematogones, or Early Pre-B / Pre-B / Pro-B acute
  lymphoblastic leukemia). The model outlines the cells it attended to.
- **Lung and colon tissue sections (H&E):** five classes (lung adenocarcinoma, lung squamous cell carcinoma,
  benign lung, colon adenocarcinoma, benign colon). The model outlines its regions of interest.

Each result carries a confidence score and is flagged under 90%. A clinician then annotates, concurs or
overrides, and signs off before the patient sees anything.

```
frontend/   React + TypeScript (Vite) — landing page, clinician workspace, patient portal, report
backend/    FastAPI — in-memory store, role checks, upload validation, NDJSON analysis stream
ml/         PyTorch — dataset prep, training, Grad-CAM, cell segmentation, precompute
e2e/        Playwright smoke test of the full workflow
```

## Run the demo

Prerequisites: Python 3.12, Node 20+.

```bash
# 1. API (port 8000)
cd backend
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt        # macOS/Linux: .venv/bin/pip
.venv/Scripts/python -m uvicorn app.main:create_app --factory --port 8000
```

```bash
# 2. Web app (port 5173, proxies /api and /static to :8000)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. To serve everything from one process instead, run `npm run build`
in `frontend/` and open http://localhost:8000.



## Demo trade-offs

| Full system (SRS) | This demo |
| --- | --- |
| Login, encrypted passwords (FR-1) | Persona switcher. The server still enforces role and permission checks on every route (FR-2). |
| Database | In-memory store, seeded on startup, reset with *Reset demo*. Restarting the API clears changes. |
| Live inference on any upload | Each trained model ran once over a curated set of held-out test images (13 blood, 12 tissue); the API replays those results. Uploads still go through real PNG/JPEG/20 MB validation (FR-4) and are matched by SHA-256; anything else is rejected with a clear message. |
| Role management (UC-4) | Read-only audit log. Changing roles is out of scope. |
| PDF export (FR-10) | Print-ready report page; use the browser's *Save as PDF*. |
| Per-cell diagnosis / tumour boundaries | The classifiers label the whole image. Blood: cell outlines come from colour segmentation. Tissue: regions are Grad-CAM hot spots, not segmented tumour margins. Each region's score is the finding's confidence weighted by its share of attention. |

## The models

**Blood smears** (`ml/artifacts/blood/`)
- **Data:** Kaggle *Blood Cell Cancer [ALL]* (`mohammadamireshraghi/blood-cell-cancer-all-4class`), 3,242 images, 89 patients.
  40 exact duplicates removed; split 70/15/15, stratified by class and grouped by capture name so near-duplicates never cross splits.
- **Model:** EfficientNet-B0 (ImageNet-pretrained), 320×240 input, scale-bar corner masked out (its size tracked capture
  resolution, which differs by class), GPU augmentation, temperature scaling that is only allowed to soften.
- **Held-out results (587 images):** 100% accuracy; 4 images (0.7%) fall below the 90% threshold.
  **With colour removed, accuracy drops to 91%:** the model leans partly on stain colour, and patient IDs are not
  published, so the split cannot be patient-level. Treat the 100% as optimistic.

**Lung and colon tissue** (`ml/artifacts/tissue/`)
- **Data:** Kaggle *LC25000* (`andrewmvd/lung-and-colon-cancer-histopathological-images`), 25,000 H&E images in 5 classes,
  built from 1,250 originals each augmented 20 times. 1,280 exact duplicates removed.
- **Leakage control:** images are embedded with a pretrained CNN (averaged over flips and rotations) and clustered into
  250 groups per class (`group_lc25000.py`); whole groups go to one split, at most 8 images per group are used. A random
  split would have put a near-copy (cosine ≥ 0.97) of **63%** of test images in training; the grouped split leaves 0.7%,
  and those 9 images are removed from the test set.
- **Model:** EfficientNet-B0, 256×256 input. Regions of interest are Grad-CAM hot spots (tissue is read by architecture,
  not single cells).
- **Held-out results (1,309 images):** 98.9% accuracy (macro F1 0.989); most errors are lung adenocarcinoma vs. squamous
  cell carcinoma. 94.8% of results meet the 90% threshold and are 100% accurate; below-threshold results are 79% accurate.
  **With colour removed, accuracy drops to 69%.**

The Model page in the app shows both model cards, confusion matrices and limitations.

Reproduce (an RTX 3070 trains each model in a few minutes):

```bash
cd ml
python -m venv .venv
.venv/Scripts/pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128
.venv/Scripts/pip install -r requirements.txt
.venv/Scripts/python train.py                         # blood: downloads the dataset via kagglehub (no login)
.venv/Scripts/python precompute.py                    # writes backend/data/specimens/blood/
.venv/Scripts/python group_lc25000.py                 # tissue: downloads LC25000, groups near-copies
.venv/Scripts/python train.py --specimen tissue
.venv/Scripts/python precompute.py --specimen tissue  # writes backend/data/specimens/tissue/
```

## Tests

```bash
cd backend && .venv/Scripts/python -m pytest      # 63 API/unit tests (fixture data, no model needed)
cd ml && .venv/Scripts/python -m pytest           # 20 tests: split, dedupe, segmentation, attention regions, calibration, Grad-CAM
cd frontend && npm test                           # 45 tests: API client, NDJSON stream, hit-testing, annotation, specimen wording
python e2e/smoke.py                               # full workflow in Chrome (needs both servers + `pip install playwright`)
```

| Requirement | Where | Tests |
| --- | --- | --- |
| FR-1 / FR-2 role-scoped access | `backend/app/main.py` (`current_user`, `clinician`), `store.py` (`_case_for`) | `test_api.py` FR-2 section, e2e |
| FR-3 / FR-9 confidence threshold | `backend/app/analysis.py` | `test_analysis.py`, `ThresholdBadge` test |
| FR-4 PNG/JPEG ≤ 20 MB | `backend/app/validation.py`, `frontend/src/lib/upload.ts` | `test_validation.py`, `lib.test.ts`, e2e |
| FR-5 / FR-6 regions + scores | `ml/truecell_ml/regions.py`, `LayeredSlide.tsx` | `test_ml.py`, `components.test.tsx` |
| FR-7 draft annotations | `store.py` annotation methods, `CaseWorkspace.tsx` | `test_api.py` FR-7 section, `components.test.tsx`, e2e |
| FR-8 reviewer ID on sign-off | `store.py` `finalize` | `test_finalize_records_reviewer_and_locks_case`, e2e |
| FR-10 case report export | `GET /api/cases/{id}/report`, `ReportPage.tsx` | `test_report_*`, e2e |
| Audit log | `store.py` `log`, `ActivityLog.tsx` | `test_audit_log_records_workflow`, e2e |

Patients and clinicians are synthetic. Not a medical device. For coursework demonstration only.
