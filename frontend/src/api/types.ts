// Mirrors backend/app/schemas.py.

export type Role = 'clinician' | 'patient'
export type Permission = 'upload' | 'annotate' | 'finalize' | 'audit'
export type CaseStatus = 'queued' | 'analyzing' | 'awaiting_review' | 'in_review' | 'finalized'
export type Verdict = 'concur' | 'override'
export type NoteVisibility = 'internal' | 'patient'
export type AnnotationKind = 'point' | 'box'

export interface User {
  id: string
  name: string
  role: Role
  title: string
  permissions: Permission[]
  patient_id: string | null
}

export interface Patient {
  id: string
  name: string
  mrn: string
  dob: string
  sex: string
}

export interface ClassInfo {
  id: string
  label: string
  short: string
  malignant: boolean
  description: string
}

export interface ClassProbability {
  id: string
  label: string
  malignant: boolean
  probability: number
}

export type Point = [number, number]

export interface Region {
  id: string
  polygon: Point[]
  bbox: [number, number, number, number]
  area: number
  attention: number
  confidence: number
  suspicious: boolean
}

export interface Analysis {
  sample_id: string
  specimen: string
  model_name: string
  model_version: string
  top_class: string
  top_label: string
  top_malignant: boolean
  confidence: number
  malignant_probability: number
  probabilities: ClassProbability[]
  threshold: number
  meets_threshold: boolean
  flags: string[]
  regions: Region[]
  heatmap_url: string | null
  inference_ms: number
  completed_at: string
}

export interface Annotation {
  id: string
  kind: AnnotationKind
  x: number
  y: number
  w: number
  h: number
  label: string
  text: string
  author_id: string
  author_name: string
  created_at: string
  updated_at: string
}

export interface Note {
  id: string
  text: string
  visibility: NoteVisibility
  author_id: string
  author_name: string
  created_at: string
}

export interface Review {
  reviewer_id: string
  reviewer_name: string
  reviewer_title: string
  verdict: Verdict
  final_diagnosis: string
  final_label: string
  final_malignant: boolean
  patient_summary: string
  finalized_at: string
}

export interface Case {
  id: string
  patient_id: string
  specimen: string
  specimen_name: string
  sample_id: string
  image_url: string
  image_name: string
  width: number
  height: number
  status: CaseStatus
  created_by: string
  created_by_name: string
  created_at: string
  updated_at: string
  analysis: Analysis | null
  annotations: Annotation[]
  notes: Note[]
  review: Review | null
  dataset_label: string | null
}

export interface CaseSummary {
  id: string
  patient_id: string
  patient_name: string
  specimen: string
  specimen_short: string
  status: CaseStatus
  image_url: string
  created_at: string
  updated_at: string
  top_label: string | null
  top_malignant: boolean | null
  confidence: number | null
  meets_threshold: boolean | null
  final_label: string | null
  annotation_count: number
  note_count: number
}

export interface TimelineStep {
  label: string
  done: boolean
  at: string | null
}

export interface PatientCaseView {
  id: string
  specimen: string
  specimen_short: string
  status: 'in_progress' | 'ready'
  status_label: string
  created_at: string
  finalized_at: string | null
  image_url: string | null
  width: number | null
  height: number | null
  regions: Region[]
  result: { label: string; malignant: boolean; summary: string } | null
  notes: Note[]
  reviewer: { name: string; title: string } | null
  timeline: TimelineStep[]
}

export interface Sample {
  id: string
  specimen: string
  file: string
  image_url: string
  width: number
  height: number
  used_in: string[]
}

export interface AuditEvent {
  id: number
  at: string
  actor_id: string | null
  actor_name: string
  action: string
  case_id: string | null
  detail: string
}

export interface SpecimenInfo {
  id: string
  name: string
  short: string
  region_mode: 'cells' | 'attention'
}

export interface ModelCard {
  specimen: SpecimenInfo
  name: string
  version: string
  architecture: string
  framework: string
  input_size: string
  threshold: number
  trained_at: string
  device: string
  classes: ClassInfo[]
  hero_sample: string
  sample_count: number
  dataset: {
    name: string
    source: string
    images: number
    unique_images: number
    images_used?: number
    groups?: number | null
    duplicates_dropped: number
    split: Record<string, number>
    split_method: string
  }
  metrics: {
    test_accuracy: number
    macro_f1: number
    per_class: Record<string, { precision: number; recall: number; 'f1-score': number; support: number }>
    confusion_matrix: number[][]
    share_meeting_threshold: number
    accuracy_meeting_threshold: number | null
    grayscale_test_accuracy: number
    ece_after_calibration: number
  }
  limitations: string[]
}

export interface Report {
  case: Case
  patient: Patient
  classes: ClassInfo[]
  model: Pick<ModelCard, 'name' | 'version' | 'architecture' | 'threshold' | 'metrics' | 'dataset'> & { specimen: string }
  notes: Note[]
  generated_at: string
  generated_by: string
}

export type StreamEvent =
  | { type: 'stage'; key: string; label: string; detail: string; progress: number }
  | { type: 'result'; case: Case }

export interface Showcase {
  sample_id: string
  image_url: string
  heatmap_url: string | null
  width: number
  height: number
  top_label: string
  confidence: number
  regions: Region[]
}
