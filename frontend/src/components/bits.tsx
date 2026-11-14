import { useId, type ReactNode } from 'react'
import type { CaseStatus, ClassProbability } from '../api/types'
import { pct, statusLabel, thresholdLabel } from '../lib/format'

const STATUS_TONE: Record<CaseStatus, string> = {
  queued: '',
  analyzing: 'sky',
  awaiting_review: 'amber',
  in_review: 'sky',
  finalized: 'mint',
}

export function StatusChip({ status }: { status: CaseStatus }) {
  return (
    <span className={`chip ${STATUS_TONE[status]}`}>
      <span className="dot" />
      {statusLabel(status)}
    </span>
  )
}

/** FR-3 / FR-9: whether the model's confidence clears the threshold. */
export function ThresholdBadge({ meets, threshold }: { meets: boolean; threshold: number }) {
  return (
    <span className={`chip ${meets ? 'mint' : 'amber'}`} data-testid="threshold-badge">
      {meets ? '✓' : '!'} {thresholdLabel(meets, threshold)}
    </span>
  )
}

export function ProbabilityBars({
  items,
  highlight,
  malignantTag = 'ALL',
}: {
  items: ClassProbability[]
  highlight?: string
  /** Short tag shown on malignant classes ("ALL" for leukemia subtypes). */
  malignantTag?: string
}) {
  return (
    <ul className="prob-bars">
      {items.map((p) => (
        <li key={p.id} className={p.id === highlight ? 'is-top' : ''}>
          <div className="prob-row">
            <span>
              {p.label}
              {p.malignant && <span className="prob-tag mono">{malignantTag}</span>}
            </span>
            <span className="mono">{pct(p.probability)}</span>
          </div>
          <div className="prob-track">
            <div
              className={`prob-fill ${p.malignant ? 'malignant' : 'benign'}`}
              style={{ width: `${Math.max(0.6, p.probability * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function Section({ eyebrow, title, action, children, className = '' }: {
  eyebrow?: string
  title?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`panel-section ${className}`}>
      {(eyebrow || title || action) && (
        <header className="panel-section-head">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            {title && <h3>{title}</h3>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  const initials = name
    .replace(/^Dr\.\s+/, '')
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>
      {initials}
    </span>
  )
}

// Smooth closed Catmull-Rom splines through irregular radius functions around (12, 12):
// membrane r(t) = 9 + 0.75 sin(5t + 0.4) + 0.45 sin(3t + 1.7) + 0.35 sin(8t + 2.2), 40 points;
// nucleus at (12.5, 11.6), r(t) = 4.9 + 0.55 sin(3t + 0.8) + 0.35 sin(5t + 2.0), 24 points.
const MEMBRANE =
  'M22.02 12.00C22.11 12.51 21.99 13.07 21.84 13.56C21.68 14.05 21.36 14.52 21.09 14.95C20.81 15.39 20.51 15.80 20.19 16.17C19.86 16.54 19.51 16.90 19.12 17.17C18.72 17.45 18.25 17.64 17.82 17.82C17.39 18.00 16.93 18.07 16.56 18.28C16.19 18.49 15.91 18.71 15.60 19.07C15.30 19.43 15.08 19.98 14.74 20.42C14.39 20.86 13.99 21.44 13.54 21.71C13.08 21.97 12.50 22.10 12.00 22.03C11.50 21.97 10.98 21.60 10.53 21.31C10.07 21.03 9.70 20.59 9.30 20.32C8.89 20.06 8.51 19.88 8.07 19.70C7.64 19.53 7.15 19.47 6.71 19.28C6.27 19.09 5.81 18.86 5.44 18.56C5.07 18.25 4.78 17.84 4.50 17.45C4.23 17.05 4.01 16.61 3.79 16.18C3.57 15.75 3.32 15.32 3.18 14.87C3.04 14.41 2.93 13.91 2.97 13.43C3.02 12.95 3.24 12.44 3.46 12.00C3.67 11.56 4.07 11.17 4.27 10.78C4.47 10.38 4.62 10.05 4.64 9.61C4.65 9.16 4.43 8.65 4.34 8.10C4.25 7.54 4.04 6.83 4.10 6.26C4.16 5.69 4.36 5.09 4.69 4.69C5.03 4.30 5.60 4.06 6.11 3.89C6.62 3.72 7.23 3.72 7.75 3.66C8.27 3.59 8.76 3.56 9.24 3.51C9.72 3.46 10.17 3.38 10.63 3.37C11.09 3.36 11.55 3.40 12.00 3.47C12.45 3.53 12.87 3.68 13.31 3.75C13.75 3.82 14.17 3.85 14.64 3.87C15.11 3.89 15.65 3.79 16.15 3.86C16.65 3.92 17.22 4.00 17.62 4.26C18.03 4.52 18.36 4.97 18.57 5.43C18.78 5.89 18.78 6.51 18.89 6.99C19.00 7.48 19.00 7.93 19.20 8.33C19.40 8.73 19.74 9.00 20.09 9.37C20.45 9.74 20.99 10.09 21.31 10.53C21.63 10.96 21.93 11.49 22.02 12.00Z'
const NUCLEUS =
  'M18.11 11.60C18.15 12.05 17.93 12.58 17.71 13.00C17.48 13.41 17.08 13.74 16.77 14.07C16.47 14.40 16.19 14.69 15.87 14.97C15.56 15.25 15.26 15.57 14.90 15.75C14.53 15.93 14.09 16.03 13.70 16.06C13.30 16.10 12.90 15.98 12.50 15.97C12.10 15.96 11.76 15.98 11.32 16.01C10.88 16.04 10.35 16.21 9.87 16.16C9.39 16.10 8.77 15.99 8.41 15.69C8.06 15.38 7.82 14.82 7.75 14.34C7.68 13.86 7.90 13.27 7.99 12.81C8.08 12.35 8.27 11.99 8.31 11.60C8.35 11.21 8.25 10.86 8.24 10.46C8.24 10.05 8.17 9.57 8.29 9.17C8.40 8.76 8.66 8.36 8.94 8.04C9.23 7.73 9.63 7.50 10.00 7.26C10.36 7.02 10.74 6.78 11.16 6.60C11.58 6.41 12.05 6.18 12.50 6.17C12.95 6.16 13.48 6.29 13.86 6.54C14.23 6.79 14.52 7.30 14.77 7.67C15.02 8.04 15.10 8.46 15.34 8.76C15.59 9.05 15.88 9.19 16.24 9.44C16.59 9.70 17.14 9.91 17.46 10.27C17.77 10.63 18.07 11.15 18.11 11.60Z'

/**
 * The mark: a cancer cell in black and white. An irregular, blebbing membrane
 * around a large irregular nucleus (high nucleus-to-cytoplasm ratio) with a
 * nucleolus cut out of it. Uses currentColor, so it is white in the app and
 * black on the printed report.
 */
export function LogoMark({ size = 22 }: { size?: number }) {
  const mask = `nucleolus-${useId().replace(/:/g, '')}`
  return (
    <svg className="logo-mark" viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <defs>
        <mask id={mask}>
          <rect width="24" height="24" fill="#fff" />
          <circle cx="13.7" cy="10.5" r="1.25" fill="#000" />
        </mask>
      </defs>
      <path d={MEMBRANE} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path className="logo-nucleus" d={NUCLEUS} fill="currentColor" mask={`url(#${mask})`} />
    </svg>
  )
}

export function Logo() {
  return (
    <span className="logo">
      <LogoMark />
      <span className="logo-word">truecell</span>
    </span>
  )
}
