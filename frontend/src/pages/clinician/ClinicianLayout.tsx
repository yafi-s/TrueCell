import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import type { CaseSummary } from '../../api/types'
import { StatusChip } from '../../components/bits'
import { pct, relativeTime } from '../../lib/format'
import { usePersona } from '../../state/persona'
import './clinician.css'

type Filter = 'all' | 'review' | 'flagged' | 'final'

const FILTERS: { id: Filter; label: string; test: (c: CaseSummary) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'review', label: 'To review', test: (c) => c.status === 'awaiting_review' || c.status === 'in_review' },
  { id: 'flagged', label: 'Low confidence', test: (c) => c.meets_threshold === false },
  { id: 'final', label: 'Finalized', test: (c) => c.status === 'finalized' },
]

export function ClinicianLayout() {
  const { personaId, can } = usePersona()
  const [filter, setFilter] = useState<Filter>('all')
  const { data: cases, isLoading } = useQuery({ queryKey: ['cases', personaId], queryFn: api.cases })

  const active = FILTERS.find((f) => f.id === filter)!
  const shown = (cases ?? []).filter(active.test)

  return (
    <div className="clinician">
      <aside className="worklist">
        <div className="worklist-head">
          <div>
            <div className="eyebrow">Worklist</div>
            <h2>Cases</h2>
          </div>
          {can('upload') && (
            <Link className="btn primary sm" to="/clinician/new">
              + New analysis
            </Link>
          )}
        </div>
        <div className="worklist-filters" role="tablist">
          {FILTERS.map((f) => {
            const count = (cases ?? []).filter(f.test).length
            return (
              <button
                key={f.id}
                role="tab"
                aria-selected={filter === f.id}
                className={filter === f.id ? 'on' : ''}
                onClick={() => setFilter(f.id)}
              >
                {f.label}
                <span className="mono">{count}</span>
              </button>
            )
          })}
        </div>
        <ul className="worklist-items scroll-y">
          {isLoading &&
            [0, 1, 2].map((i) => (
              <li key={i}>
                <div className="skeleton" style={{ height: 76, margin: '6px 12px' }} />
              </li>
            ))}
          {shown.map((c) => (
            <li key={c.id}>
              <NavLink to={`/clinician/cases/${c.id}`} className="case-row">
                <img src={c.image_url} alt="" loading="lazy" />
                <div className="case-row-body">
                  <div className="case-row-top">
                    <span className="mono case-id">{c.id}</span>
                    <StatusChip status={c.status} />
                  </div>
                  <div className="case-row-name">
                    {c.patient_name} <span className="case-spec">· {c.specimen_short}</span>
                  </div>
                  <div className="case-row-meta">
                    {c.final_label ? (
                      <span>Final: {c.final_label}</span>
                    ) : c.top_label ? (
                      <span className={c.meets_threshold ? '' : 'warn'}>
                        AI: {c.top_label} · <span className="mono">{pct(c.confidence ?? 0)}</span>
                      </span>
                    ) : (
                      <span>Awaiting analysis</span>
                    )}
                    <span className="faint">{relativeTime(c.updated_at)}</span>
                  </div>
                </div>
              </NavLink>
            </li>
          ))}
          {!isLoading && shown.length === 0 && <li className="empty">No cases here.</li>}
        </ul>
      </aside>
      <main className="clinician-main">
        <Outlet />
      </main>
    </div>
  )
}

export function WorklistHome() {
  const { personaId, persona } = usePersona()
  const navigate = useNavigate()
  const { data: cases } = useQuery({ queryKey: ['cases', personaId], queryFn: api.cases })
  const next = cases?.find((c) => c.status === 'awaiting_review' || c.status === 'in_review')
  const flagged = cases?.filter((c) => c.meets_threshold === false && c.status !== 'finalized').length ?? 0
  const toReview = cases?.filter((c) => c.status === 'awaiting_review' || c.status === 'in_review').length ?? 0

  return (
    <div className="worklist-home">
      <div className="eyebrow">Worklist</div>
      <h1>{persona?.name}</h1>
      <p className="muted">{persona?.title}</p>
      <div className="home-stats">
        <div>
          <span className="mono big">{toReview}</span>
          <span className="faint">cases pending review</span>
        </div>
        <div>
          <span className="mono big" style={{ color: flagged ? 'var(--amber)' : undefined }}>
            {flagged}
          </span>
          <span className="faint">below the confidence threshold</span>
        </div>
      </div>
      <div className="home-actions">
        {next && (
          <button className="btn primary lg" onClick={() => navigate(`/clinician/cases/${next.id}`)}>
            Review next case · {next.id}
          </button>
        )}
        <Link className="btn lg" to="/clinician/new">
          New analysis
        </Link>
      </div>
    </div>
  )
}
