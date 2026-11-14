import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, api } from '../../api/client'
import type { Annotation, Case, ModelCard, NoteVisibility, Verdict } from '../../api/types'
import { AnalysisRunner } from '../../components/AnalysisRunner'
import { LayeredSlide, type Draft, type Tool } from '../../components/LayeredSlide'
import { ProbabilityBars, Section, StatusChip, ThresholdBadge } from '../../components/bits'
import { formatDateTime, pct, relativeTime } from '../../lib/format'
import { popoverPlacement } from '../../lib/geometry'
import { termsFor } from '../../lib/specimen'
import { usePersona } from '../../state/persona'


export function CaseWorkspace() {
  const { caseId = '' } = useParams()
  const { personaId } = usePersona()
  const queryClient = useQueryClient()
  const caseQuery = useQuery({ queryKey: ['case', caseId, personaId], queryFn: () => api.getCase(caseId) })
  const { data: models = [] } = useQuery({ queryKey: ['models'], queryFn: api.models, staleTime: Infinity })
  const { data: patients } = useQuery({ queryKey: ['patients', personaId], queryFn: api.patients })

  const refresh = (updated?: Case) => {
    if (updated) queryClient.setQueryData(['case', caseId, personaId], updated)
    queryClient.invalidateQueries({ queryKey: ['case', caseId] })
    queryClient.invalidateQueries({ queryKey: ['cases'] })
    queryClient.invalidateQueries({ queryKey: ['audit'] })
  }

  if (caseQuery.isLoading) return <div className="empty"><div className="spinner" /></div>
  if (caseQuery.error || !caseQuery.data) {
    return (
      <div className="empty">
        <p>{caseQuery.error instanceof ApiError ? caseQuery.error.message : 'Case not found.'}</p>
        <Link className="btn" to="/clinician">Back to worklist</Link>
      </div>
    )
  }

  const c = caseQuery.data
  const patient = patients?.find((p) => p.id === c.patient_id)
  const model = models.find((m) => m.specimen.id === c.specimen)
  return <Workspace key={c.id} c={c} model={model} patientName={patient?.name} mrn={patient?.mrn} refresh={refresh} />
}

function Workspace({
  c,
  model,
  patientName,
  mrn,
  refresh,
}: {
  c: Case
  model?: ModelCard
  patientName?: string
  mrn?: string
  refresh: (updated?: Case) => void
}) {
  const { can } = usePersona()
  const a = c.analysis
  const locked = c.status === 'finalized'
  const canEdit = !locked && !!a && can('annotate')
  const terms = termsFor(c.specimen)

  const [tool, setTool] = useState<Tool>('box')
  const [showCells, setShowCells] = useState(true)
  const [showHeatmap, setShowHeatmap] = useState(false)
  const [showMarks, setShowMarks] = useState(true)
  const [stacked, setStacked] = useState(false)
  const [hovered, setHovered] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)

  const selectedAnn = c.annotations.find((x) => x.id === selected) ?? null
  const draftRegion = draft?.regionId ? a?.regions.find((r) => r.id === draft.regionId) : undefined

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDraft(null)
        setSelected(null)
        return
      }
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select')) return
      if (!canEdit) return
      if (e.key === 'b') setTool('box')
      if (e.key === 'p') setTool('pin')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canEdit])

  const openAnnotation = (id: string | null) => {
    setSelected(id)
    setDraft(null)
  }

  const ar = c.width / c.height

  return (
    <div className="workspace">
      <section className="viewer">
        <header className="viewer-head">
          <div className="viewer-title">
            <span className="mono case-id">{c.id}</span>
            <h1>{patientName ?? c.patient_id}</h1>
            <span className="faint mono">{mrn}</span>
            <span className="chip">{model?.specimen.short ?? c.specimen_name}</span>
            <StatusChip status={c.status} />
          </div>
          <div className="viewer-head-meta faint">
            <span className="uploaded">
              Uploaded by {c.created_by_name} · {relativeTime(c.created_at)}
            </span>
            {c.review && (
              <Link className="btn sm" to={`/report/${c.id}`} target="_blank">
                Export report ↗
              </Link>
            )}
          </div>
        </header>

        <div className="viewer-canvas">
          <div className="slide-holder" style={{ '--ar': ar } as CSSProperties}>
            <LayeredSlide
              imageUrl={c.image_url}
              width={c.width}
              height={c.height}
              regions={a?.regions ?? []}
              heatmapUrl={a?.heatmap_url}
              annotations={c.annotations}
              showCells={showCells && !!a}
              showHeatmap={showHeatmap}
              showAnnotations={showMarks}
              spread={stacked ? 1 : 0}
              showLayerLabels={stacked}
              cellsLabel={terms.layerLabel}
              hoveredRegion={hovered}
              onRegionHover={setHovered}
              selectedAnnotation={selected}
              onSelectAnnotation={openAnnotation}
              editable={canEdit}
              tool={tool}
              draft={draft}
              onDraft={(d) => {
                setDraft(d)
                setSelected(null)
              }}
            />
            {draft && (
              <NotePopover
                quickLabels={terms.quickLabels}
                key={`draft-${draft.x}-${draft.y}-${draft.w}-${draft.h}`}
                caseId={c.id}
                anchor={draft}
                kind={draft.kind}
                context={draftRegion ? `${terms.regionNoun === 'region' ? 'Region' : 'Cell'} ${draftRegion.id} · model score ${pct(draftRegion.confidence, 0)}` : undefined}
                canEdit
                onClose={() => setDraft(null)}
                onDone={() => {
                  setDraft(null)
                  refresh()
                }}
              />
            )}
            {selectedAnn && !draft && !stacked && (
              <NotePopover
                quickLabels={terms.quickLabels}
                key={selectedAnn.id}
                caseId={c.id}
                anchor={selectedAnn}
                kind={selectedAnn.kind}
                existing={selectedAnn}
                canEdit={canEdit}
                onClose={() => setSelected(null)}
                onDone={() => {
                  setSelected(null)
                  refresh()
                }}
              />
            )}
          </div>
        </div>

        <footer className="viewer-toolbar">
          <div className="toolgroup" role="group" aria-label="Tools">
            <ToolButton label="Box" hint="B" active={canEdit && tool === 'box'} disabled={!canEdit || stacked} onClick={() => setTool('box')} />
            <ToolButton label="Pin" hint="P" active={canEdit && tool === 'pin'} disabled={!canEdit || stacked} onClick={() => setTool('pin')} />
          </div>
          {canEdit && !stacked && (
            <span className="tool-hint faint">
              {tool === 'box' ? terms.drawHint : 'Click anywhere to drop a pin'}
            </span>
          )}
          <div className="toolgroup" role="group" aria-label="Layers">
            <Toggle label={terms.layerLabel} on={showCells} disabled={!a} onChange={setShowCells} swatch="#ff4f7a" />
            <Toggle label="Attention" on={showHeatmap} disabled={!a?.heatmap_url} onChange={setShowHeatmap} swatch="linear-gradient(90deg,#ffc45c,#e0408a)" />
            <Toggle label="Annotations" on={showMarks} onChange={setShowMarks} swatch="#fff" />
          </div>
          <button className={`btn sm stack-toggle ${stacked ? 'on' : ''}`} onClick={() => { setStacked((s) => !s); setDraft(null) }} aria-pressed={stacked}>
            <StackIcon /> {stacked ? 'Combine layers' : 'Separate layers'}
          </button>
        </footer>
      </section>

      <aside className="inspector scroll-y">
        {!a ? (
          <Section eyebrow="Analysis" title="Not analyzed yet">
            {can('upload') ? (
              <AnalysisRunner caseId={c.id} onDone={(updated) => refresh(updated)} />
            ) : (
              <p className="muted">Waiting for the analysis to run.</p>
            )}
          </Section>
        ) : (
          <>
            <FindingSection c={c} />
            <RegionsSection c={c} hovered={hovered} onHover={setHovered} />
            <AnnotationsSection c={c} canEdit={canEdit} selected={selected} onSelect={openAnnotation} />
            <NotesSection c={c} canEdit={canEdit} refresh={refresh} />
            <SignOffSection c={c} model={model} refresh={refresh} />
            {c.dataset_label && (
              <Section eyebrow="Demo only">
                <p className="faint small">
                  Dataset label: <span className="muted">{c.dataset_label}</span>{' '}
                  {c.dataset_label === a.top_label ? '· matches the model' : '· differs from the model'}
                  {c.review && (c.review.final_label === c.dataset_label ? ' · matches the reviewer' : ' · differs from the reviewer')}.
                  A real deployment would not know this.
                </p>
              </Section>
            )}
          </>
        )}
      </aside>
    </div>
  )
}

// ------------------------------------------------------------------ viewer bits

function ToolButton({ label, hint, active, disabled, onClick }: { label: string; hint: string; active: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button className={`tool ${active ? 'on' : ''}`} onClick={onClick} disabled={disabled} aria-pressed={active} title={`${label} (${hint})`}>
      {label}
      <kbd>{hint}</kbd>
    </button>
  )
}

function Toggle({ label, on, onChange, disabled, swatch }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; swatch: string }) {
  return (
    <button className={`tool layer ${on ? 'on' : ''}`} onClick={() => onChange(!on)} disabled={disabled} aria-pressed={on}>
      <span className="swatch" style={{ background: swatch }} />
      {label}
    </button>
  )
}

function StackIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
      <path d="M2 5.5 8 2.5l6 3-6 3-6-3Z" />
      <path d="m2 8.5 6 3 6-3" />
      <path d="m2 11.5 6 3 6-3" />
    </svg>
  )
}

/**
 * The note card on the image. With `existing` it edits (or, read-only, shows) that
 * annotation; otherwise it creates one for the drawn box or pin.
 */
function NotePopover({
  caseId,
  anchor,
  kind,
  existing,
  context,
  quickLabels,
  canEdit,
  onClose,
  onDone,
}: {
  caseId: string
  anchor: { x: number; y: number; w: number; h: number }
  kind: 'point' | 'box'
  existing?: Annotation
  context?: string
  quickLabels: string[]
  canEdit: boolean
  onClose: () => void
  onDone: () => void
}) {
  const [label, setLabel] = useState(existing?.label ?? '')
  const [text, setText] = useState(existing?.text ?? '')
  const save = useMutation({
    mutationFn: () =>
      existing
        ? api.updateAnnotation(caseId, existing.id, { label, text })
        : api.addAnnotation(caseId, { kind, x: anchor.x, y: anchor.y, w: anchor.w, h: anchor.h, label, text }),
    onSuccess: onDone,
  })
  const remove = useMutation({ mutationFn: () => api.deleteAnnotation(caseId, existing!.id), onSuccess: onDone })
  const style = popoverPlacement(anchor)

  if (existing && !canEdit) {
    return (
      <div className="draft-popover" style={style} role="dialog" aria-label="Annotation">
        <div className="row-between">
          <div className="eyebrow">{kind === 'box' ? 'Box' : 'Pin'} · {existing.id}</div>
          <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close">×</button>
        </div>
        <strong className="pop-label">{existing.label || 'Note'}</strong>
        {existing.text ? <p className="pop-text">{existing.text}</p> : <p className="faint small">No note text.</p>}
        <span className="faint mono small">{existing.author_name} · {relativeTime(existing.updated_at)}</span>
      </div>
    )
  }

  return (
    <form
      className="draft-popover"
      style={style}
      role="dialog"
      aria-label={existing ? 'Edit annotation' : 'New annotation'}
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          save.mutate()
        }
      }}
    >
      <div className="row-between">
        <div className="eyebrow">
          {existing ? `Edit ${kind === 'box' ? 'box' : 'pin'} · ${existing.id}` : `New ${kind === 'box' ? 'box' : 'pin'} note`}
        </div>
        <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close">×</button>
      </div>
      {context && <div className="pop-context mono">{context}</div>}
      <div className="quick-labels">
        {quickLabels.map((l) => (
          <button type="button" key={l} className={`chip ${label === l ? 'mint' : ''}`} onClick={() => setLabel(l)}>
            {l}
          </button>
        ))}
      </div>
      <input className="input" placeholder="Label" aria-label="Label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
      <textarea
        className="textarea"
        placeholder="Write your note…"
        aria-label="Note"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        autoFocus
      />
      {(save.error || remove.error) && <div className="field-error">{((save.error || remove.error) as Error).message}</div>}
      <div className="row-between">
        {existing ? (
          <button type="button" className="btn danger sm" onClick={() => remove.mutate()} disabled={remove.isPending}>
            Delete
          </button>
        ) : (
          <span className="faint small">Ctrl + Enter to save</span>
        )}
        <div className="row-end">
          <button type="button" className="btn ghost sm" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary sm" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : existing ? 'Save' : 'Add note'}
          </button>
        </div>
      </div>
    </form>
  )
}

// ------------------------------------------------------------------ inspector sections

function FindingSection({ c }: { c: Case }) {
  const a = c.analysis!
  return (
    <Section eyebrow="Model output" className="finding">
      <div className={`finding-hero ${a.top_malignant ? 'malignant' : 'benign'}`}>
        <div>
          <div className="finding-label">{a.top_label}</div>
          <div className="faint small">{a.top_malignant ? termsFor(c.specimen).findingMalignant : termsFor(c.specimen).findingBenign}</div>
        </div>
        <div className="finding-conf">
          <span className="mono">{pct(a.confidence)}</span>
          <span className="faint small">confidence</span>
        </div>
      </div>
      <div className="finding-badges">
        <ThresholdBadge meets={a.meets_threshold} threshold={a.threshold} />
        <span className="chip">P(malignant) {pct(a.malignant_probability)}</span>
      </div>
      {!a.meets_threshold && (
        <div className="banner amber" role="alert">
          <div>
            <strong>Below confidence threshold.</strong> Model confidence is under {pct(a.threshold, 0)}. Confirm the
            classification by manual review before sign-off.
          </div>
        </div>
      )}
      <ProbabilityBars items={a.probabilities} highlight={a.top_class} malignantTag={c.specimen === 'tissue' ? 'Malignant' : 'ALL'} />
      <div className="finding-meta mono faint">
        <span>model {a.model_version}</span>
        <span>{a.inference_ms.toFixed(0)} ms on GPU</span>
        <span>{formatDateTime(a.completed_at)}</span>
      </div>
    </Section>
  )
}

function RegionsSection({ c, hovered, onHover }: { c: Case; hovered: string | null; onHover: (id: string | null) => void }) {
  const terms = termsFor(c.specimen)
  const regions = useMemo(() => [...(c.analysis?.regions ?? [])].sort((x, y) => y.confidence - x.confidence), [c.analysis])
  return (
    <Section eyebrow={terms.regionsHeading} title={`${regions.length} ${regions.length === 1 ? terms.regionNoun : terms.regionNounPlural}`}>
      {regions.length === 0 ? (
        <p className="faint small">{c.specimen === 'tissue' ? 'No regions of interest were identified.' : 'No stained cells were located in this field.'}</p>
      ) : (
        <ul className="region-list">
          {regions.map((r) => (
            <li
              key={r.id}
              className={hovered === r.id ? 'hot' : ''}
              onPointerEnter={() => onHover(r.id)}
              onPointerLeave={() => onHover(null)}
            >
              <span className="mono region-id">{r.id}</span>
              <span className={`chip ${r.suspicious ? 'coral' : ''}`}>{r.suspicious ? 'Flagged' : 'Low attention'}</span>
              <span className="region-bar">
                <span style={{ width: `${r.confidence * 100}%` }} className={r.suspicious ? 'malignant' : ''} />
              </span>
              <span className="mono">{pct(r.confidence, 0)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="footnote">{terms.regionFootnote}</p>
    </Section>
  )
}

/** Sidebar index of the notes on the image. Clicking one opens its card on the image. */
function AnnotationsSection({ c, canEdit, selected, onSelect }: { c: Case; canEdit: boolean; selected: string | null; onSelect: (id: string | null) => void }) {
  return (
    <Section eyebrow={c.status === 'finalized' ? 'Notes on image' : 'Notes on image · draft'} title={`${c.annotations.length} annotation${c.annotations.length === 1 ? '' : 's'}`}>
      {c.annotations.length === 0 && (
        <p className="faint small">
          {canEdit ? `Drag a box on the image, or click an outlined ${c.specimen === 'tissue' ? 'region' : 'cell'}, then write your note.` : 'None.'}
        </p>
      )}
      <ul className="ann-list">
        {c.annotations.map((a) => (
          <li key={a.id} className={selected === a.id ? 'selected' : ''}>
            <button className="ann-row" onClick={() => onSelect(selected === a.id ? null : a.id)}>
              <span className="ann-kind mono">{a.kind === 'box' ? '▢' : '◆'}</span>
              <span className="ann-body">
                <span className="ann-label">{a.label || <span className="faint">Untitled</span>}</span>
                {a.text && <span className="ann-text">{a.text}</span>}
                <span className="faint mono ann-by">
                  {a.author_name} · {relativeTime(a.updated_at)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function NotesSection({ c, canEdit, refresh }: { c: Case; canEdit: boolean; refresh: () => void }) {
  const [text, setText] = useState('')
  const [visibility, setVisibility] = useState<NoteVisibility>('internal')
  const add = useMutation({
    mutationFn: () => api.addNote(c.id, text, visibility),
    onSuccess: () => {
      setText('')
      refresh()
    },
  })
  const remove = useMutation({ mutationFn: (id: string) => api.deleteNote(c.id, id), onSuccess: () => refresh() })

  return (
    <Section eyebrow="Notes" title={`${c.notes.length} note${c.notes.length === 1 ? '' : 's'}`}>
      <ul className="note-list">
        {c.notes.map((n) => (
          <li key={n.id}>
            <div className="note-head">
              <span className={`chip ${n.visibility === 'patient' ? 'sky' : ''}`}>{n.visibility === 'patient' ? 'Visible to patient' : 'Internal'}</span>
              <span className="faint mono">{n.author_name} · {relativeTime(n.created_at)}</span>
              {canEdit && (
                <button className="btn ghost sm note-del" onClick={() => remove.mutate(n.id)} aria-label="Delete note">
                  ×
                </button>
              )}
            </div>
            <p>{n.text}</p>
          </li>
        ))}
      </ul>
      {canEdit && (
        <form
          className="note-composer"
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim()) add.mutate()
          }}
        >
          <textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note…" rows={2} aria-label="New note" />
          <div className="row-between">
            <div className="segmented small-seg">
              <button type="button" aria-pressed={visibility === 'internal'} onClick={() => setVisibility('internal')}>Internal</button>
              <button type="button" aria-pressed={visibility === 'patient'} onClick={() => setVisibility('patient')}>Visible to patient</button>
            </div>
            <button className="btn sm" type="submit" disabled={!text.trim() || add.isPending}>Add note</button>
          </div>
        </form>
      )}
    </Section>
  )
}

function SignOffSection({ c, model, refresh }: { c: Case; model?: ModelCard; refresh: (updated?: Case) => void }) {
  const { can, personas, setPersonaId } = usePersona()
  const a = c.analysis!
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [diagnosis, setDiagnosis] = useState<string>('')
  const [summary, setSummary] = useState('')
  const finalize = useMutation({
    mutationFn: () => api.finalize(c.id, { verdict: verdict ?? undefined, final_diagnosis: diagnosis || undefined, patient_summary: summary }),
    onSuccess: (updated) => refresh(updated),
  })
  const fieldErrors = finalize.error instanceof ApiError ? finalize.error.fields : {}

  if (c.review) {
    const r = c.review
    return (
      <Section eyebrow="Sign-off" title="Finalized">
        <div className={`signed ${r.final_malignant ? 'malignant' : 'benign'}`}>
          <div className="signed-row">
            <span className="faint">Final diagnosis</span>
            <strong>{r.final_label}</strong>
          </div>
          <div className="signed-row">
            <span className="faint">Verdict</span>
            <span>{r.verdict === 'concur' ? 'Concurred with model' : `Overrode model (${a.top_label})`}</span>
          </div>
          <div className="signed-row">
            <span className="faint">Reviewer</span>
            <span>
              {r.reviewer_name} <span className="mono faint">({r.reviewer_id})</span>
            </span>
          </div>
          <div className="signed-row">
            <span className="faint">Signed</span>
            <span className="mono">{formatDateTime(r.finalized_at)}</span>
          </div>
          <blockquote>{r.patient_summary}</blockquote>
        </div>
        <Link className="btn primary" to={`/report/${c.id}`} target="_blank">
          Export case report ↗
        </Link>
      </Section>
    )
  }

  if (!can('finalize')) {
    const physician = personas.find((p) => p.permissions.includes('finalize'))
    return (
      <Section eyebrow="Sign-off">
        <div className="banner neutral">
          Sign-off requires a physician. Laboratory staff can annotate and add notes.
        </div>
        {physician && (
          <button className="btn" onClick={() => setPersonaId(physician.id)}>
            Switch to {physician.name}
          </button>
        )}
      </Section>
    )
  }

  const classes = model?.classes ?? []
  const pickVerdict = (v: Verdict) => {
    setVerdict(v)
    if (v === 'concur') setDiagnosis(a.top_class)
    else if (diagnosis === a.top_class) setDiagnosis('')
  }

  return (
    <Section eyebrow="Sign-off" title="Review and finalize">
      <form
        className="signoff"
        onSubmit={(e) => {
          e.preventDefault()
          finalize.mutate()
        }}
      >
        <div className={`field ${fieldErrors.verdict ? 'has-error' : ''}`}>
          <span>Assessment of model output</span>
          <div className="segmented">
            <button type="button" aria-pressed={verdict === 'concur'} onClick={() => pickVerdict('concur')}>Concur</button>
            <button type="button" aria-pressed={verdict === 'override'} onClick={() => pickVerdict('override')}>Override</button>
          </div>
          {fieldErrors.verdict && <span className="field-error">{fieldErrors.verdict}</span>}
        </div>
        <label className={`field ${fieldErrors.final_diagnosis ? 'has-error' : ''}`}>
          <span>Final diagnosis</span>
          <select className="select" value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} disabled={verdict === 'concur'}>
            <option value="">Choose…</option>
            {classes.map((k) => (
              <option key={k.id} value={k.id} disabled={verdict === 'override' && k.id === a.top_class}>
                {k.label}
              </option>
            ))}
          </select>
          {fieldErrors.final_diagnosis && <span className="field-error">{fieldErrors.final_diagnosis}</span>}
        </label>
        <label className={`field ${fieldErrors.patient_summary ? 'has-error' : ''}`}>
          <span>Summary for the patient</span>
          <textarea className="textarea" rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Plain-language explanation the patient will read." />
          {fieldErrors.patient_summary && <span className="field-error">{fieldErrors.patient_summary}</span>}
        </label>
        {finalize.error && !Object.keys(fieldErrors).length && <div className="banner coral">{(finalize.error as Error).message}</div>}
        {!a.meets_threshold && verdict === 'concur' && (
          <div className="banner amber">Concurring with a below-threshold result. Confirm that your independent assessment supports this classification.</div>
        )}
        <button className="btn green lg" type="submit" disabled={finalize.isPending}>
          {finalize.isPending ? 'Finalizing…' : 'Sign and finalize'}
        </button>
        <p className="footnote">Finalizing records your reviewer ID, locks the case, and releases the result to the patient.</p>
      </form>
    </Section>
  )
}
