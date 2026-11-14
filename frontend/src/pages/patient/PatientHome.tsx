import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import type { PatientCaseView } from '../../api/types'
import { formatDate } from '../../lib/format'
import { usePersona } from '../../state/persona'
import './patient.css'

export function PatientHome() {
  const { personaId } = usePersona()
  const { data: cases = [], isLoading } = useQuery({ queryKey: ['my-cases', personaId], queryFn: api.myCases })

  return (
    <div className="page patient">
      <div className="patient-hero">
        <div className="eyebrow">Patient portal</div>
        <h1>Your results</h1>
        <p className="muted">
          Results are released here after review and sign-off by your care team.
        </p>
      </div>

      {isLoading && <div className="skeleton" style={{ height: 140 }} />}
      {!isLoading && cases.length === 0 && (
        <div className="card empty">
          <p>You have no test results yet.</p>
        </div>
      )}
      <ul className="patient-cases">
        {cases.map((c) => (
          <li key={c.id}>
            <ResultCard c={c} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function ResultCard({ c }: { c: PatientCaseView }) {
  if (c.status !== 'ready') {
    return (
      <div className="result-card pending">
        <div className="result-card-main">
          <div className="eyebrow">{c.specimen_short} · {formatDate(c.created_at)}</div>
          <h2>{c.status_label}</h2>
          <p className="muted">Your result will appear here after your care team completes the review. No action is needed.</p>
        </div>
        <Timeline steps={c.timeline} />
      </div>
    )
  }
  return (
    <Link to={`/patient/cases/${c.id}`} className={`result-card ready ${c.result?.malignant ? 'malignant' : 'benign'}`}>
      {c.image_url && <img src={c.image_url} alt="" />}
      <div className="result-card-main">
        <div className="eyebrow">{c.specimen_short} · reviewed {formatDate(c.finalized_at)}</div>
        <h2>{c.result?.malignant ? 'Follow-up recommended' : 'No abnormal cells identified'}</h2>
        <p className="muted">
          Reviewed by {c.reviewer?.name}, {c.reviewer?.title}
        </p>
        <span className="btn sm">View result →</span>
      </div>
    </Link>
  )
}

export function Timeline({ steps }: { steps: PatientCaseView['timeline'] }) {
  return (
    <ol className="timeline">
      {steps.map((s) => (
        <li key={s.label} className={s.done ? 'done' : ''}>
          <span className="tl-dot" />
          <span>{s.label}</span>
          <span className="mono faint">{s.at ? formatDate(s.at) : 'pending'}</span>
        </li>
      ))}
    </ol>
  )
}
