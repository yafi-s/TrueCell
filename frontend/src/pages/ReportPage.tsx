import { useQuery } from '@tanstack/react-query'
import type { CSSProperties } from 'react'
import { useParams } from 'react-router-dom'
import { ApiError, api } from '../api/client'
import { LayeredSlide } from '../components/LayeredSlide'
import { LogoMark } from '../components/bits'
import { formatDate, formatDateTime, pct } from '../lib/format'
import { usePersona } from '../state/persona'
import './report.css'

/** FR-10: printable case summary with the image, AI output, confidence scores and reviewer notes. */
export function ReportPage() {
  const { caseId = '' } = useParams()
  const { personaId, persona } = usePersona()
  const { data: rep, error, isLoading } = useQuery({
    queryKey: ['report', caseId, personaId],
    queryFn: () => api.report(caseId),
    retry: false,
    enabled: !!persona,
  })

  if (isLoading || !persona) return <div className="report-shell"><div className="spinner" /></div>
  if (error || !rep) {
    return (
      <div className="report-shell">
        <p>{error instanceof ApiError ? error.message : 'Report unavailable.'}</p>
      </div>
    )
  }

  const c = rep.case
  const a = c.analysis
  const r = c.review
  const forPatient = persona.role === 'patient'

  return (
    <div className="report-shell">
      <div className="report-actions no-print">
        <span className="mono">{forPatient ? 'Patient copy' : 'Clinical copy'}</span>
        <button className="btn primary" onClick={() => window.print()}>
          Print / save as PDF
        </button>
      </div>

      <article className="report">
        <header className="report-head">
          <div>
            <div className="report-brand"><LogoMark size={26} /><span>truecell</span></div>
            <div className="report-sub">{c.specimen_name} · AI-assisted screening report</div>
          </div>
          <div className="report-ids mono">
            <div>{c.id}</div>
            <div>Generated {formatDateTime(rep.generated_at)}</div>
            <div>by {rep.generated_by}</div>
          </div>
        </header>

        <section className="report-grid">
          <dl className="report-dl">
            <dt>Patient</dt>
            <dd>{rep.patient.name}</dd>
            <dt>MRN</dt>
            <dd className="mono">{rep.patient.mrn}</dd>
            <dt>Date of birth</dt>
            <dd>{formatDate(rep.patient.dob)}</dd>
            <dt>Sample received</dt>
            <dd>{formatDateTime(c.created_at)}</dd>
            <dt>Image</dt>
            <dd className="mono">{c.image_name} · {c.width}×{c.height}</dd>
          </dl>
          {r && (
            <div className={`report-final ${r.final_malignant ? 'malignant' : 'benign'}`}>
              <div className="report-label">Final diagnosis</div>
              <div className="report-final-dx">{r.final_label}</div>
              <div className="report-small">
                {r.verdict === 'concur' ? 'Reviewer concurred with the model classification.' : `Reviewer overrode the model classification (${a?.top_label}).`}
              </div>
            </div>
          )}
        </section>

        <section className="report-figure">
          <div style={{ '--ar': c.width / c.height } as CSSProperties}>
            <LayeredSlide
              imageUrl={c.image_url}
              width={c.width}
              height={c.height}
              regions={a?.regions ?? []}
              annotations={forPatient ? [] : c.annotations}
              showRegionScores={false}
            />
          </div>
          <p className="report-small">
            Original image with the {c.specimen === 'tissue' ? 'regions' : 'cells'} the model attended to outlined
            {forPatient ? '.' : ' (pink: flagged, green: low attention) and reviewer annotations.'}
          </p>
        </section>

        {a && !forPatient && (
          <section>
            <h2>AI analysis</h2>
            <table className="report-table">
              <tbody>
                <tr><th>Model</th><td>{rep.model.name} · v{a.model_version} · {rep.model.architecture}</td></tr>
                <tr><th>Top finding</th><td>{a.top_label} at <span className="mono">{pct(a.confidence)}</span> confidence</td></tr>
                <tr>
                  <th>Threshold</th>
                  <td>
                    {a.meets_threshold
                      ? `Meets the ${pct(a.threshold, 0)} confidence threshold.`
                      : `Below the ${pct(a.threshold, 0)} confidence threshold; flagged for manual review.`}
                  </td>
                </tr>
                <tr><th>P(malignant)</th><td className="mono">{pct(a.malignant_probability)}</td></tr>
              </tbody>
            </table>
            <div className="report-two">
              <table className="report-table">
                <thead><tr><th>Class</th><th className="num">Probability</th></tr></thead>
                <tbody>
                  {a.probabilities.map((p) => (
                    <tr key={p.id}><td>{p.label}</td><td className="mono num">{pct(p.probability, 2)}</td></tr>
                  ))}
                </tbody>
              </table>
              <table className="report-table">
                <thead><tr><th>Region</th><th>Flag</th><th className="num">Score</th><th className="num">Attention</th></tr></thead>
                <tbody>
                  {a.regions.map((reg) => (
                    <tr key={reg.id}>
                      <td className="mono">{reg.id}</td>
                      <td>{reg.suspicious ? 'Flagged' : '—'}</td>
                      <td className="mono num">{pct(reg.confidence, 0)}</td>
                      <td className="mono num">{pct(reg.attention, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {r && (
          <section>
            <h2>{forPatient ? "Your doctor's summary" : 'Patient summary'}</h2>
            <p className="report-summary">{r.patient_summary}</p>
          </section>
        )}

        {rep.notes.length > 0 && (
          <section>
            <h2>{forPatient ? 'Notes from your care team' : 'Reviewer notes'}</h2>
            <ul className="report-notes">
              {rep.notes.map((n) => (
                <li key={n.id}>
                  <p>{n.text}</p>
                  <span className="report-small">
                    {n.author_name} · {formatDateTime(n.created_at)}
                    {!forPatient && ` · ${n.visibility === 'patient' ? 'shared with patient' : 'internal'}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!forPatient && c.annotations.length > 0 && (
          <section>
            <h2>Annotations</h2>
            <table className="report-table">
              <tbody>
                {c.annotations.map((an) => (
                  <tr key={an.id}>
                    <td className="mono">{an.id}</td>
                    <td>{an.label}</td>
                    <td>{an.text}</td>
                    <td className="report-small">{an.author_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {r && (
          <footer className="report-sign">
            <div>
              <div className="report-label">Electronically signed</div>
              <div>{r.reviewer_name}, {r.reviewer_title}</div>
              <div className="mono report-small">Reviewer ID {r.reviewer_id} · {formatDateTime(r.finalized_at)}</div>
            </div>
            <p className="report-small">
              TrueCell is a coursework demonstration, not a medical device. Model output is a screening aid and was
              reviewed by a clinician before release.
            </p>
          </footer>
        )}
      </article>
    </div>
  )
}
