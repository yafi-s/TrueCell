/* Speaker script: the single source for the deck's speaker view (S), the notes
   drawer (N) and the Word script (tools/build_script.py).
   Each slide has one speaker. Lines are ['say', text] or ['do', stage direction].
   Rename a presenter in TEAM and every slide, the title roster and the script follow. */

window.TEAM = {
  yang: { name: 'Leader Yang', initials: 'LY', part: 'Overview' },
  safwan: { name: 'Safwan Ali', initials: 'SA', part: 'Live demo' },
  niya: { name: 'Niya Bansal', initials: 'NB', part: 'Process & plan' },
  alisha: { name: 'Alisha Aggarwal', initials: 'AA', part: 'Requirements' },
  bhaumik: { name: 'Bhaumik Tiwari', initials: 'BT', part: 'Design' },
  jana: { name: 'Jana Ismail', initials: 'JI', part: 'Testing' },
  rithvik: { name: 'Rithvik Duddula', initials: 'RD', part: 'Wrap-up' },
}

window.SCRIPT = [
  {
    id: 'title',
    title: 'Project title & team',
    rubric: '1. Project Title + Team Members',
    speaker: 'yang',
    seconds: 25,
    lines: [
      ['do', 'Start recording on this slide. Let the logo and title finish animating (about 2 seconds) before you speak.'],
      [
        'say',
        "Hi everyone, we're Team 02, and this is TrueCell: an AI-assisted cancer screening tool where every result still gets reviewed and signed by a clinician. I'm Leader Yang, and I'm presenting with Safwan, Niya, Alisha, Bhaumik, Jana and Rithvik. We'll start with why we built it, go straight into a live demo, and then walk you through how we planned, designed and tested it.",
      ],
    ],
  },
  {
    id: 'objective',
    title: 'Project objective',
    rubric: '2. Project Objective',
    speaker: 'yang',
    seconds: 55,
    lines: [
      [
        'say',
        "So why TrueCell? Pathology labs look at a huge number of slides, and when you're reviewing hundreds of images a day, fatigue sets in and things get missed. At the same time, most AI tools in this space run in the cloud, which means sending patient images off-site, and that's a tough sell under privacy rules.",
      ],
      ['do', 'The green panel lights up word by word. Start the next part as it finishes.'],
      [
        'say',
        "Our objective was to build something in between: a lightweight screening workspace that runs locally, flags the cells or tissue regions that look suspicious, shows where the model was looking, and puts a confidence score on every result. But it never makes the final call. A clinician reviews every case, agrees or overrides, and signs off before the patient sees anything, and every step is logged.",
      ],
      ['say', "Instead of describing it, let's show you. Over to Safwan for the live demo."],
    ],
  },
  {
    id: 'prototype',
    title: 'Application prototype: live demo',
    rubric: '9. Application Prototype (moved up to open the talk)',
    speaker: 'safwan',
    seconds: 270,
    lines: [
      ['do', 'Before recording: open TrueCell (http://localhost:8000) in a second tab and click "Reset demo" so the case list is clean.'],
      [
        'say',
        "Thanks, Yang. This is how TrueCell shows every result: as four layers. At the bottom is the original image, then the cells the model found, then a heat map of where the model was actually looking, and on top, the clinician's own notes. Let me show you how a case moves through the app, from upload to signed report.",
      ],
      ['do', 'Switch to the browser tab with TrueCell.'],
      ['do', 'Landing page: scroll slowly through the "Layered review" section.'],
      ['say', 'This is our landing page, and as I scroll, those same layers come apart on a real blood smear from our test set.'],
      ['do', 'Click "Open clinician workspace."'],
      [
        'say',
        "I'm now viewing as Dr. Elena Park, a hematopathologist. In this demo the \"Viewing as\" menu stands in for a login, but the server still checks roles on every request, so each person only sees what they're allowed to. That's FR-1 and FR-2.",
      ],
      ['do', 'Viewing as → Marcus Hale (lab technician). Click "New analysis", choose patient Amara Okafor, keep "Blood smear".'],
      [
        'say',
        "Let's switch to Marcus, our lab technician, and start a new analysis. We trained two models: one for blood smears, screening for acute lymphoblastic leukemia, and one for lung and colon tissue.",
      ],
      ['do', 'Optional: drag a .txt or .pdf file onto the upload box to show the rejection message.'],
      ['say', "Anything that isn't a PNG or JPEG under 20 megabytes is rejected with a clear message. That's FR-4, and it's the unit Jana will cover in testing."],
      ['do', 'Click an image in the sample tray (blood-06 gives a clean, high-confidence result).'],
      ['say', 'I\'ll pick a held-out image from the sample tray, and you can watch the analysis stream in: image received, normalized, classifier running, cells outlined.'],
      ['do', 'The case workspace opens. Point at the classification, the green threshold badge, and the detected-cells list.'],
      [
        'say',
        "Here's the result: Early Pre-B leukemia at over 99.9% confidence. This green badge says it clears our 90% threshold, which is FR-3, and every outlined cell has its own region score, so the reviewer can see what drove the call. That's FR-5 and FR-6.",
      ],
      ['do', 'Toggle "Attention", then "Separate layers". Turn them back off.'],
      ['say', 'I can overlay the attention map, or pull the layers apart to check each one.'],
      ['do', 'In the case list, click the "Low confidence" filter and open the flagged case.'],
      ['say', "Not every result is this clear-cut. When confidence drops under 90%, the case gets an amber flag and the app asks for a manual review before sign-off. That's FR-9."],
      ['do', 'Go back to the new case. Click an outlined cell, tag it "Blast", type a short note, click "Add note". Then add a short "Visible to patient" note.'],
      [
        'say',
        "Back on our case, Marcus can annotate. I'll tag this cell as a blast and add a note. These stay as drafts he can edit or delete, which is FR-7. I'll also leave a short note for the patient.",
      ],
      ['do', 'Point at "Sign-off requires a physician." Click "Switch to Dr. Elena Park", then "Concur", write a one-line patient summary, and click "Sign and finalize".'],
      [
        'say',
        "Marcus can't sign off, because only a physician can. So we switch to Dr. Park. She concurs with the model, writes a plain-language summary, and signs. Her reviewer ID is stamped on the result and the case locks. That's FR-8.",
      ],
      ['do', 'Click "Export case report".'],
      ['say', 'She can export the full case report, with the image, findings, confidence scores and notes, ready to print or save as a PDF. That\'s FR-10.'],
      ['do', 'Viewing as → Amara Okafor (patient). Open her result card.'],
      ['say', "From the patient's side, Amara only sees her result once it's signed, in plain language, with her care team's note. The internal annotations never reach her."],
      ['do', 'Viewing as → Dr. Elena Park. Click "Activity".'],
      ['say', 'And the activity log records every upload, rejected file, analysis, note, sign-off and export: who did it, and when.'],
      ['do', 'Switch back to the slides and advance to the next slide.'],
    ],
  },
  {
    id: 'recap',
    title: 'Prototype recap',
    rubric: '9. Application Prototype (static screens)',
    speaker: 'safwan',
    seconds: 20,
    lines: [
      [
        'say',
        "So that's TrueCell end to end: upload, analysis, review and a signed report, with a clinician in control the whole way. But an app like this doesn't start with code. Niya's going to walk you through how we'd plan and run the project.",
      ],
    ],
  },
  {
    id: 'process',
    title: 'Software process: Agile',
    rubric: '3. Software Process Framework',
    speaker: 'niya',
    seconds: 35,
    lines: [
      [
        'say',
        "Thanks, Safwan. For our software process, we chose Agile. We're a team of seven, and our requirements kept moving. Feedback on our first deliverable changed them, and so did what we learned from the data. Waterfall would have locked those decisions in up front, and Spiral's formal risk analysis was more overhead than a team our size needed. Agile let us work in short iterations, review at the end of each one, and always have a working build.",
      ],
    ],
  },
  {
    id: 'estimate',
    title: 'Project plan: estimation',
    rubric: '4. Project Plan: Estimations (effort, cost, duration)',
    speaker: 'niya',
    seconds: 40,
    lines: [
      [
        'say',
        "To estimate cost, we used function point analysis, sized for a professional team building the product, not for us as students. We counted five inputs, four outputs, three queries, seven internal data files and no external interfaces, which comes to 89 function points. At three hours each, that's 267 hours of development, or about 6,700 dollars at 25 an hour. With hardware, software, testing and training added, the total budget is just over 9,000 dollars.",
      ],
    ],
  },
  {
    id: 'timeline',
    title: 'Project plan: timeline',
    rubric: '4. Project Plan: Timeline of the designed project',
    speaker: 'niya',
    seconds: 30,
    lines: [
      [
        'say',
        "On the calendar, that's about ten weeks, from September 5th to November 15th, at two hours a day with weekends counted. Requirements and architecture take the first two weeks, the backend and role-based access weeks three to five, the model and dashboard weeks six to eight, and testing and hardening the last two. Each phase ends with a review and a demo. Next, Alisha will walk through exactly what we're building.",
      ],
    ],
  },
  {
    id: 'fr',
    title: 'Functional requirements',
    rubric: '5. SRS: Functional Requirements',
    speaker: 'alisha',
    seconds: 35,
    lines: [
      [
        'say',
        "Thanks, Niya. Our requirements spec has ten functional requirements, and instead of reading all ten, I'll group them into four areas. Access: users get a role-limited session and only see their own cases. Analysis: the system takes PNG or JPEG images up to 20 megabytes, highlights suspicious regions, and scores each one. Confidence: it shows whether a result clears the confidence threshold, and flags it when it doesn't. And review: draft annotations, the reviewer's ID on every sign-off, and an exportable report.",
      ],
    ],
  },
  {
    id: 'nfr',
    title: 'Non-functional requirements',
    rubric: '5. SRS: Non-Functional Requirements',
    speaker: 'alisha',
    seconds: 30,
    lines: [
      [
        'say',
        "We also have fifteen non-functional requirements. The ones that shaped our design most: results come back in under 20 seconds per image. The model hits 90% confidence or says that it didn't. Every endpoint enforces role-based access. A clinician should be productive after about thirty minutes of training. We use no real patient data. And the design lines up with FDA 21 CFR Part 11 and ISO 13485 for records and signatures.",
      ],
    ],
  },
  {
    id: 'usecases',
    title: 'Use case model',
    rubric: '5. SRS: Use Case Modeling',
    speaker: 'alisha',
    seconds: 20,
    lines: [
      [
        'say',
        "All of that comes together in four use cases: any authorized user accesses their account, a medical user analyzes a case, a reviewer reviews the findings, and an administrator manages access and the audit log. Bhaumik's going to show how we turned these into a design.",
      ],
    ],
  },
  {
    id: 'sequence',
    title: 'Sequence diagram',
    rubric: '6. System Modeling: Sequence Diagram',
    speaker: 'bhaumik',
    seconds: 40,
    lines: [
      ['do', 'The messages draw in one at a time; the numbered notes on the right light up with them. You can start talking right away.'],
      [
        'say',
        "Thanks, Alisha. Here's the sequence diagram for use case three, reviewing findings. When the reviewer opens a case, the review service first checks with the store that they're actually assigned to it. If they need the original image back, we don't keep raw images. They re-upload it, and we match it against a saved SHA-256 digest. When they submit, the decision, the case status and the audit entry are written in one atomic transaction with a version check, so two reviewers can't silently overwrite each other.",
      ],
    ],
  },
  {
    id: 'classes',
    title: 'Class diagram',
    rubric: '6. System Modeling: Class Diagram',
    speaker: 'bhaumik',
    seconds: 30,
    lines: [
      [
        'say',
        "The class diagram has eight core classes. A user has sessions and cases. A case holds image metadata, which is the digest, not the image, and that produces an analysis result. A review is tied to that result and carries the reviewer's ID, and every action becomes an audit event. Everything is saved through a StorePort interface, so the domain never depends on a particular database.",
      ],
    ],
  },
  {
    id: 'architecture',
    title: 'Architectural design',
    rubric: '7. Architectural Design: Choice Pattern',
    speaker: 'bhaumik',
    seconds: 30,
    lines: [
      [
        'say',
        "That leads into our architecture, which follows the layered pattern with four layers. Presentation is on top: the React dashboard, patient portal and report. Then application services in FastAPI, then the domain classes, and infrastructure at the bottom. Model training happens offline, and only a versioned model bundle ships in, so the app stays fast, predictable, and off the cloud. Now Jana will show you how we tested it.",
      ],
    ],
  },
  {
    id: 'testplan',
    title: 'Test plan',
    rubric: '8. Software Testing: Test Plan',
    speaker: 'jana',
    seconds: 45,
    lines: [
      [
        'say',
        "Thanks, Bhaumik. Our test plan follows IEEE 829, and for the unit test we picked the upload gate: the validate_upload function behind FR-4. Every image passes through it, so it has to be right. We tested it as a black box. Equivalence partitioning gave us three groups: PNG and JPEG should pass, other image formats should fail, and non-image files should fail. Boundary-value testing checks that a file exactly at the size limit is accepted, and one byte over is rejected. Around that unit, the project also has 63 backend tests, 20 model tests, 45 frontend tests and an end-to-end browser test.",
      ],
    ],
  },
  {
    id: 'testcases',
    title: 'Test cases & analysis',
    rubric: '8. Software Testing: Test Cases & Analysis',
    speaker: 'jana',
    seconds: 40,
    lines: [
      ['do', 'The test rows tick from queued to PASS over about 4 seconds.'],
      [
        'say',
        "Here are our eight test cases, and all eleven automated runs pass. A few stand out. Test case four uploads a PDF with an image file name, and it's rejected, because we check the file's bytes, not its extension. Six and seven show the 20-megabyte limit is inclusive. And eight sends a valid PNG header with a truncated body, which is caught when we decode it. Every rejection has its own error code, so the user knows exactly what went wrong. Next, Rithvik will compare TrueCell with what's already out there.",
      ],
    ],
  },
  {
    id: 'compare',
    title: 'Comparative products',
    rubric: '10. Comparative / Similar Software Products',
    speaker: 'rithvik',
    seconds: 40,
    lines: [
      [
        'say',
        "Thanks, Jana. We compared TrueCell with three existing products. PathAI's PathAssist Derm highlights regions of interest, but it's focused on dermatopathology and tied to specific scanner hardware. Paige is the industry leader with FDA-authorized tools, but it's a heavy cloud platform with enterprise licensing. And Google's Path Foundation model is powerful, but it's a developer API with no review interface. What's unique about TrueCell is that it goes end to end in a single, locally hosted app, though to be clear, it's a course project, not a cleared medical device.",
      ],
    ],
  },
  {
    id: 'lessons',
    title: 'Lessons learned',
    rubric: '11. Lessons Learned',
    speaker: 'rithvik',
    seconds: 40,
    lines: [
      [
        'say',
        "Looking back, we did well at traceability: every functional requirement maps to code and tests. Our layered design let us swap in a demo data store without touching the interface. And we were careful with the data: a random split would have leaked near-copies of 63% of the tissue test images into training, so we grouped them instead. Where we struggled was keeping documents in sync, since our proposal and traceability matrix disagreed on the FR count. And the model leans on stain colour, so we treat its near-perfect accuracy as optimistic.",
      ],
    ],
  },
  {
    id: 'conclusion',
    title: 'Conclusion',
    rubric: '12. Conclusion',
    speaker: 'rithvik',
    seconds: 20,
    lines: [
      [
        'say',
        "So, TrueCell does what we set out to do: it flags what looks suspicious, shows how confident it is, and leaves the final call with a clinician. Thank you for listening, and we're happy to take any questions.",
      ],
      ['do', 'Hold on this slide for two or three seconds before stopping the recording.'],
    ],
  },
]
