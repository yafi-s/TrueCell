import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import { actionLabel, formatDateTime } from '../../lib/format'
import { usePersona } from '../../state/persona'
import './clinician.css'

const GROUPS: Record<string, string> = {
  all: 'All activity',
  case: 'Cases & uploads',
  annotation: 'Annotations & notes',
  case_finalized: 'Sign-offs & reports',
}

function inGroup(action: string, group: string) {
  if (group === 'all') return true
  if (group === 'case') return action.startsWith('case.created') || action.startsWith('image.') || action.startsWith('analysis.')
  if (group === 'annotation') return action.startsWith('annotation.') || action.startsWith('note.')
  return action === 'case.finalized' || action === 'report.exported'
}

/** UC-4 (read-only part): the audit trail of every upload, analysis, edit and sign-off. */
export function ActivityLog() {
  const { personaId } = usePersona()
  const [group, setGroup] = useState('all')
  const { data: events = [], isLoading } = useQuery({
    queryKey: ['audit', personaId],
    queryFn: () => api.audit(),
    refetchInterval: 5000,
  })
  const shown = events.filter((e) => inGroup(e.action, group))

  return (
    <div className="page activity">
      <div className="page-head">
        <div>
          <div className="eyebrow">Audit log</div>
          <h1>Activity</h1>
          <p className="muted">
            Every upload, rejected file, analysis, annotation, note, sign-off and export, with who did it and when.
            Kept in memory for the demo.
          </p>
        </div>
        <div className="segmented" style={{ minWidth: 520 }}>
          {Object.entries(GROUPS).map(([id, label]) => (
            <button key={id} aria-pressed={group === id} onClick={() => setGroup(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: 70 }}>#</th>
              <th style={{ width: 210 }}>When</th>
              <th style={{ width: 170 }}>Who</th>
              <th style={{ width: 170 }}>What</th>
              <th style={{ width: 100 }}>Case</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={6}>
                  <div className="spinner" />
                </td>
              </tr>
            )}
            {shown.map((e) => (
              <tr key={e.id}>
                <td className="mono faint">{e.id}</td>
                <td className="mono faint">{formatDateTime(e.at)}</td>
                <td>{e.actor_name}</td>
                <td className="action">
                  <span className={`chip ${e.action === 'image.rejected' ? 'coral' : e.action === 'case.finalized' ? 'mint' : ''}`}>
                    {actionLabel(e.action)}
                  </span>
                </td>
                <td className="mono">{e.case_id ? <Link className="link" to={`/clinician/cases/${e.case_id}`}>{e.case_id}</Link> : <span className="faint">—</span>}</td>
                <td className="detail">{e.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
