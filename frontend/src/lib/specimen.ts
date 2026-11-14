/** Wording that depends on the specimen type. Blood smears are read cell by cell;
 *  tissue sections are read by region (glands, sheets of cells), so the UI says so. */
export interface SpecimenTerms {
  /** Section heading for the model's located regions. */
  regionsHeading: string
  regionNoun: string
  regionNounPlural: string
  /** Label of the outline layer toggle and pane. */
  layerLabel: string
  quickLabels: string[]
  drawHint: string
  findingMalignant: string
  findingBenign: string
  regionFootnote: string
  /** How a patient-facing caption refers to the sample. */
  sampleNoun: string
  uploadHint: string
}

const BLOOD: SpecimenTerms = {
  regionsHeading: 'Detected cells',
  regionNoun: 'candidate cell',
  regionNounPlural: 'candidate cells',
  layerLabel: 'Cells',
  quickLabels: ['Blast', 'Lymphocyte', 'Hematogone', 'Artifact', 'Check'],
  drawHint: 'Drag to draw a box, or click an outlined cell',
  findingMalignant: 'Consistent with acute lymphoblastic leukemia',
  findingBenign: 'No leukemic blast population identified',
  regionFootnote:
    'Region score: model confidence weighted by the share of Grad-CAM attention on the cell, relative to the ' +
    'most-attended cell. Indicates where the model focused; it is not a per-cell diagnosis.',
  sampleNoun: 'blood sample',
  uploadHint:
    'Upload a peripheral blood smear image. The model returns a classification, outlines candidate cells, and reports a confidence score.',
}

const TISSUE: SpecimenTerms = {
  regionsHeading: 'Regions of interest',
  regionNoun: 'region',
  regionNounPlural: 'regions',
  layerLabel: 'Regions',
  quickLabels: ['Tumour', 'Gland', 'Stroma', 'Necrosis', 'Artifact', 'Check'],
  drawHint: 'Drag to draw a box, or click an outlined region',
  findingMalignant: 'Consistent with carcinoma',
  findingBenign: 'No malignancy identified',
  regionFootnote:
    'Regions are the areas of highest Grad-CAM attention. Region score: model confidence weighted by attention, ' +
    'relative to the strongest region. Indicates where the model focused; these are not tumour boundaries.',
  sampleNoun: 'tissue sample',
  uploadHint:
    'Upload an H&E-stained lung or colon tissue image. The model returns a classification, highlights regions of interest, and reports a confidence score.',
}

export function termsFor(specimen: string | undefined | null): SpecimenTerms {
  return specimen === 'tissue' ? TISSUE : BLOOD
}
