import { useQuery } from '@tanstack/react-query'
import type { CSSProperties } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, api } from '../../api/client'
import { Avatar } from '../../components/bits'
import { LayeredSlide } from '../../components/LayeredSlide'
import { formatDate, formatDateTime } from '../../lib/format'
import { termsFor } from '../../lib/specimen'
import { usePersona } from '../../state/persona'
import { Timeline } from './PatientHome'
import './patient.css'

export function PatientCase() {
  const { caseId = '' } = useParams()
  const { personaId } = usePersona()
  const { data: c, error, isLoading } = useQuery({ queryKey: ['my-case', caseId, personaId], queryFn: () => api.myCase(caseId), retry: false })

  if (isLoading) return <div className="empty"><div className="spinner" /></div>
  if (error || !c) {
    return (
      <div className="empty" style={{ minHeight: '50vh' }}>
        <p>{error instanceof ApiError && error.status === 404 ? 'We could not find that result.' : 'Something went wrong.'}</p>
        <Link className="btn" to="/patient">Back to my results</Link>
      </div>
    )
  }

  if (c.status !== 'ready' || !c.result) {
    return (
      <div className="page patient narrow">
        <Link className="back faint" to="/patient">← My results</Link>
        <h1 className="patient-title">{c.status_label}</h1>
        <Timeline steps={c.timeline} />
      </div>
    )
  }

  const r = c.result
  return (
    <div className="page patient narrow">
      <Link className="back faint" to="/patient">← My results</Link>

      <div className={`verdict ${r.malignant ? 'malignant' : 'benign'}`}>
        <div className="eyebrow">{c.specimen_short} · {formatDate(c.created_at)}</div>
        <h1>{r.malignant ? 'Abnormal cells identified. Follow-up testing is recommended.' : 'No abnormal cells identified.'}</h1>
        <div className="verdict-label">
          <span className="faint">Result</span>
          <strong>{r.label}</strong>
        </div>
      </div>

      <div className="patient-grid">
        <div>
          <h3 className="patient-h3">Summary from your doctor</h3>
          <p className="summary">{r.summary}</p>

          {c.notes.length > 0 && (
            <>
              <h3 className="patient-h3">Notes from your care team</h3>
              <ul className="patient-notes">
                {c.notes.map((n) => (
                  <li key={n.id}>
                    <p>{n.text}</p>
                    <span className="faint small">{n.author_name} · {formatDateTime(n.created_at)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {c.reviewer && (
            <div className="reviewer">
              <Avatar name={c.reviewer.name} size={40} />
              <div>
                <div>Reviewed and signed by {c.reviewer.name}</div>
                <div className="faint small">{c.reviewer.title} · {formatDateTime(c.finalized_at)}</div>
              </div>
            </div>
          )}
        </div>

        {c.image_url && c.width && c.height && (
          <figure className="patient-figure">
            <div style={{ '--ar': c.width / c.height } as CSSProperties}>
              <LayeredSlide imageUrl={c.image_url} width={c.width} height={c.height} regions={c.regions} showRegionScores={false} />
            </div>
            <figcaption className="faint small">
              {c.regions.length > 0
                ? `Microscope image of your ${termsFor(c.specimen).sampleNoun}. Outlined areas were examined in detail during the review.`
                : `Microscope image of your ${termsFor(c.specimen).sampleNoun}.`}
            </figcaption>
          </figure>
        )}
      </div>

      <div className="patient-actions">
        <Link className="btn primary" to={`/report/${c.id}`} target="_blank">Download report</Link>
        <p className="faint small">
          This result was reviewed by a physician. TrueCell is a screening aid; your care team will discuss the
          result and any next steps with you.
        </p>
      </div>

      <details className="patient-timeline">
        <summary className="faint">Review timeline</summary>
        <Timeline steps={c.timeline} />
      </details>
    </div>
  )
}
