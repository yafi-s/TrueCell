# TrueCell class presentation (Team 02)

An 18-slide deck in the same design as the app: same fonts, dot grid, layer-peel animation, green and grey panels.

- **Present:** open `index.html` in Chrome and press F for full screen. `index.html#/8` opens slide 8.
- **Keys:** → / Space next · ← back · S speaker view (script, timer, who's next) · N script drawer · R replay animation.
- **Submission PDF:** `Team_02_SE3354_F26_Project_Class_Presentation.pdf` (every slide in its final state).
- **Speaker script:** `notes.js`, one block of slides per presenter. It feeds the speaker view and the drawer.
  Rename a presenter in `TEAM` and the slides and title roster update.

After editing slides or notes, rebuild the PDF:

```bash
pip install playwright pymupdf
python presentation/tools/export_pdf.py
```

Screenshots in `assets/img/` come from the demo app; the blood smear, attention map and cell outlines on the
layered slide are the app's own held-out sample (`backend/data/specimens/blood/`, sample `blood-12`).
