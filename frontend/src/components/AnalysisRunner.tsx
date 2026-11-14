import { useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api/client'
import type { Case, StreamEvent } from '../api/types'
import './AnalysisRunner.css'

type Stage = Extract<StreamEvent, { type: 'stage' }>

interface Props {
  caseId: string
  autoStart?: boolean
  onDone: (c: Case) => void
  onStage?: (key: string) => void
}

/** Plays back the streamed analysis (FastAPI NDJSON) as a live pipeline log. */
export function AnalysisRunner({ caseId, autoStart = false, onDone, onStage }: Props) {
  const [stages, setStages] = useState<Stage[]>([])
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const started = useRef(false)
  const t0 = useRef(0)
  const [elapsed, setElapsed] = useState(0)

  const run = async () => {
    if (started.current) return
    started.current = true
    setRunning(true)
    setError(null)
    setStages([])
    t0.current = performance.now()
    try {
      const result = await api.analyze(caseId, (e) => {
        if (e.type === 'stage') {
          setStages((s) => [...s, e])
          onStage?.(e.key)
        }
        setElapsed((performance.now() - t0.current) / 1000)
      })
      setElapsed((performance.now() - t0.current) / 1000)
      setDone(true)
      setTimeout(() => onDone(result), 650)
    } catch (e) {
      started.current = false
      setError(e instanceof ApiError ? e.message : 'The analysis failed. Try again.')
    } finally {
      setRunning(false)
    }
  }

  useEffect(() => {
    if (autoStart) void run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, caseId])

  const progress = done ? 1 : (stages.at(-1)?.progress ?? 0)

  return (
    <div className="runner">
      <div className="runner-head">
        <span className="eyebrow">Inference</span>
        <span className="mono faint">{elapsed > 0 ? `${elapsed.toFixed(1)}s` : 'idle'}</span>
      </div>
      <div className="runner-track" aria-label="Analysis progress" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
        <div className="runner-fill" style={{ width: `${progress * 100}%` }} />
      </div>
      <ol className="runner-log mono">
        {stages.map((s, i) => {
          const current = running && i === stages.length - 1
          return (
            <li key={s.key} className={current ? 'current' : 'passed'}>
              <span className="tick">{current ? <span className="spinner" /> : '✓'}</span>
              <span className="label">{s.label}</span>
              <span className="detail">{s.detail}</span>
            </li>
          )
        })}
        {done && (
          <li className="passed final">
            <span className="tick">✓</span>
            <span className="label">Analysis complete</span>
            <span className="detail">pending clinician review</span>
          </li>
        )}
      </ol>
      {!running && !done && !autoStart && (
        <button className="btn primary" onClick={run}>
          Run analysis
        </button>
      )}
      {error && (
        <div className="banner coral">
          {error}
          <button className="btn sm" onClick={run}>
            Retry
          </button>
        </div>
      )}
      <p className="runner-note faint">
        Demo: results were computed in advance by the trained model and are replayed here. The steps shown mirror
        the actual pipeline.
      </p>
    </div>
  )
}
