import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type DragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError, api } from '../../api/client'
import type { Case } from '../../api/types'
import { AnalysisRunner } from '../../components/AnalysisRunner'
import { LayeredSlide } from '../../components/LayeredSlide'
import { usePersona } from '../../state/persona'
import { termsFor } from '../../lib/specimen'
import { checkFile } from '../../lib/upload'

export function NewAnalysis() {
  const { personaId, can } = usePersona()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: patients = [] } = useQuery({ queryKey: ['patients', personaId], queryFn: api.patients })
  const { data: samples = [] } = useQuery({ queryKey: ['samples', personaId], queryFn: api.samples })
  const { data: models = [] } = useQuery({ queryKey: ['models'], queryFn: api.models, staleTime: Infinity })
  const [patientId, setPatientId] = useState('')
  const [specimen, setSpecimen] = useState('blood')
  const terms = termsFor(specimen)
  const traySamples = samples.filter((s) => s.specimen === specimen)
  const datasetName = models.find((m) => m.specimen.id === specimen)?.dataset.name
  const [created, setCreated] = useState<Case | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [stage, setStage] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const upload = useMutation({
    mutationFn: ({ file, name }: { file: Blob; name: string }) => api.createCase(patientId, file, name, specimen),
    onSuccess: (c) => {
      setCreated(c)
      queryClient.invalidateQueries({ queryKey: ['cases'] })
    },
  })

  const submit = (file: Blob, name: string) => {
    setLocalError(null)
    upload.reset()
    if (!patientId) {
      setLocalError('Choose a patient first.')
      return
    }
    const problem = checkFile(file, name)
    if (problem) {
      setLocalError(problem)
      return
    }
    setPreview(URL.createObjectURL(file))
    upload.mutate({ file, name })
  }

  const fromSample = async (url: string, file: string) => {
    const blob = await (await fetch(url)).blob()
    submit(blob, file)
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) submit(file, file.name)
  }

  if (!can('upload')) return <div className="empty">You do not have permission to upload images.</div>

  const serverError = upload.error instanceof ApiError ? upload.error : null
  const error = localError ?? serverError?.message ?? (upload.error ? 'Upload failed.' : null)

  if (created) {
    const revealCells = stage === 'segment' || stage === 'score'
    return (
      <div className="new-analysis analyzing">
        <div className="new-preview">
          <LayeredSlide
            imageUrl={created.image_url}
            width={created.width}
            height={created.height}
            spread={0.85}
            showLayerLabels
            showCells={revealCells}
            showRegionScores={false}
            decorative
          />
          <div className="scanline" />
        </div>
        <div className="new-side">
          <div className="eyebrow">Case {created.id}</div>
          <h1>Analysis in progress</h1>
          <p className="muted">
            {created.image_name} for {patients.find((p) => p.id === created.patient_id)?.name}
          </p>
          <AnalysisRunner
            caseId={created.id}
            autoStart
            onStage={setStage}
            onDone={(c) => {
              queryClient.setQueryData(['case', c.id, personaId], c)
              queryClient.invalidateQueries({ queryKey: ['cases'] })
              navigate(`/clinician/cases/${c.id}`)
            }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="new-analysis">
      <div className="new-head">
        <div className="eyebrow">Analyze image</div>
        <h1>New analysis</h1>
        <p className="muted">{terms.uploadHint}</p>
      </div>

      <div className="new-grid">
        <label className="field">
          <span>Patient</span>
          <select className="select" value={patientId} onChange={(e) => setPatientId(e.target.value)} aria-label="Patient">
            <option value="">Choose a patient…</option>
            {patients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.mrn}
              </option>
            ))}
          </select>
        </label>

        <div className="field">
          <span>Specimen type</span>
          <div className="segmented specimen-picker" role="group" aria-label="Specimen type">
            {(models.length ? models.map((m) => m.specimen) : [{ id: 'blood', short: 'Blood smear' }]).map((sp) => (
              <button
                key={sp.id}
                type="button"
                aria-pressed={specimen === sp.id}
                onClick={() => {
                  setSpecimen(sp.id)
                  upload.reset()
                  setLocalError(null)
                }}
              >
                {sp.short}
              </button>
            ))}
          </div>
        </div>

        <div
          className={`dropzone ${dragging ? 'over' : ''} ${upload.isPending ? 'busy' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => input.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && input.current?.click()}
        >
          {preview && upload.isPending ? <img src={preview} alt="" /> : null}
          <div className="dropzone-text">
            <strong>{upload.isPending ? 'Uploading…' : 'Drop a PNG or JPEG here, or click to browse'}</strong>
            <span className="faint">Up to 20 MB. This demo only accepts images from the curated sample set.</span>
          </div>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) submit(f, f.name)
              e.target.value = ''
            }}
          />
        </div>

        {error && (
          <div className="banner coral" role="alert">
            <div>
              {error}
              {serverError?.code === 'not_in_demo_set' && (
                <div className="small">
                  In this demo, model results are precomputed, so only the sample images below can be analyzed.{' '}
                  <a className="link" href="/api/samples/pack.zip">Download the sample pack</a>.
                </div>
              )}
            </div>
          </div>
        )}

        <div className="tray-head">
          <div>
            <div className="eyebrow">Sample tray</div>
            <p className="faint small">
              Held-out test images{datasetName ? ` from ${datasetName}` : ''}, not used in training. Select one, or{' '}
              <a className="link" href="/api/samples/pack.zip">download them all</a> and upload a file.
            </p>
          </div>
        </div>
        <ul className="tray">
          {traySamples.map((s) => (
            <li key={s.id}>
              <button className="tray-item" disabled={upload.isPending} onClick={() => fromSample(s.image_url, s.file)} title={s.file}>
                <img src={s.image_url} alt={s.file} loading="lazy" />
                <span className="mono">{s.file.replace('.jpg', '')}</span>
                {s.used_in.length > 0 && <span className="tray-used mono">{s.used_in.join(', ')}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
