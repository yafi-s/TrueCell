import type { CaseStatus } from '../api/types'

/** 0.98765 -> "98.8%". Values that round to 100 but are not 1 show as ">99.9%" so certainty is never overstated. */
export function pct(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—'
  const clamped = Math.min(1, Math.max(0, value))
  const shown = (clamped * 100).toFixed(digits)
  if (clamped < 1 && Number(shown) >= 100) return `>${(100 - 10 ** -digits).toFixed(digits)}%`
  if (clamped > 0 && Number(shown) <= 0) return `<${(10 ** -digits).toFixed(digits)}%`
  return `${shown}%`
}

export const STATUS_LABEL: Record<CaseStatus, string> = {
  queued: 'Queued',
  analyzing: 'Analyzing',
  awaiting_review: 'Needs review',
  in_review: 'In review',
  finalized: 'Finalized',
}

export function statusLabel(status: CaseStatus): string {
  return STATUS_LABEL[status] ?? status
}

export function thresholdLabel(meets: boolean, threshold: number): string {
  return meets ? `Meets ${pct(threshold, 0)} threshold` : `Below ${pct(threshold, 0)} threshold`
}

const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })

/** Date-only strings like "2011-03-14" are calendar dates, not UTC instants. */
export function parseDate(iso: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(iso)
}

export function formatDate(iso: string | null | undefined): string {
  return iso ? dateFmt.format(parseDate(iso)) : '—'
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return `${dateFmt.format(d)} · ${timeFmt.format(d)}`
}

export function relativeTime(iso: string, now: Date = new Date()): string {
  const diff = (now.getTime() - new Date(iso).getTime()) / 1000
  if (diff < 45) return 'just now'
  const mins = Math.round(diff / 60)
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return `${days} d ago`
}

export function initials(name: string): string {
  return name
    .replace(/^Dr\.\s+/, '')
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

const ACTION_LABEL: Record<string, string> = {
  'case.created': 'Created case',
  'image.uploaded': 'Uploaded image',
  'image.rejected': 'Rejected upload',
  'analysis.started': 'Started analysis',
  'analysis.completed': 'Analysis complete',
  'annotation.created': 'Added annotation',
  'annotation.updated': 'Edited annotation',
  'annotation.deleted': 'Deleted annotation',
  'note.created': 'Added note',
  'note.deleted': 'Deleted note',
  'case.finalized': 'Finalized case',
  'report.exported': 'Exported report',
  'demo.seeded': 'Demo data loaded',
}

export function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? action
}
