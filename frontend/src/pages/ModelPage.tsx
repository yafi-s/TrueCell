import { useQuery } from '@tanstack/react-query'
import { useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import { formatDate, pct } from '../lib/format'
import './model.css'

export function ModelPage() {
  const { data: models = [], isLoading } = useQuery({ queryKey: ['models'], queryFn: api.models, staleTime: Infinity })
  const [selected, setSelected] = useState<string | null>(null)
  const m = models.find((x) => x.specimen.id === selected) ?? models[0]
  if (isLoading || !m) return <div className="empty"><div className="spinner" /></div>
  const leakage = (m as typeof m & { leakage?: { random_split_test_share: number; grouped_split_test_share: number; test_removed: number } | null }).leakage

  const metrics = m.metrics
  const tiles = [
    { k: 'Held-out accuracy', v: pct(metrics.test_accuracy), note: `${m.dataset.split.test} test images` },
    { k: 'Macro F1', v: metrics.macro_f1.toFixed(3), note: `all ${m.classes.length} classes weighted equally` },
    { k: `Meet ${pct(m.threshold, 0)} threshold`, v: pct(metrics.share_meeting_threshold), note: 'the rest are flagged for review' },
    { k: 'Accuracy without colour', v: pct(metrics.grayscale_test_accuracy), note: 'grayscale stress test', warn: true },
    { k: 'Calibration error', v: metrics.ece_after_calibration.toFixed(3), note: 'expected calibration error' },
  ]

  return (
    <div className="page model">
      <div className="page-head">
        <div>
          <div className="eyebrow">Model card</div>
          <h1>{m.name}</h1>
          <p className="muted">
            {m.architecture} · {m.framework} · trained {formatDate(m.trained_at)} on an {m.device} · input {m.input_size}
          </p>
        </div>
        <div className="model-head-side">
          {models.length > 1 && (
            <div className="segmented" role="group" aria-label="Specimen type">
              {models.map((x) => (
                <button key={x.specimen.id} aria-pressed={x.specimen.id === m.specimen.id} onClick={() => setSelected(x.specimen.id)}>
                  {x.specimen.short}
                </button>
              ))}
            </div>
          )}
          <span className="chip mono">v{m.version}</span>
        </div>
      </div>

      <div className="tiles">
        {tiles.map((t) => (
          <div key={t.k} className={`tile ${t.warn ? 'warn' : ''}`}>
            <span className="faint small">{t.k}</span>
            <span className="tile-v">{t.v}</span>
            <span className="faint small">{t.note}</span>
          </div>
        ))}
      </div>

      <div className="model-grid">
        <section className="card model-card">
          <div className="eyebrow">Confusion matrix · test set</div>
          <table className="confusion">
            <thead>
              <tr>
                <th className="mono faint">true ↓ / predicted →</th>
                {m.classes.map((c) => (
                  <th key={c.id}>{c.short}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {metrics.confusion_matrix.map((row, i) => {
                const total = row.reduce((a, b) => a + b, 0) || 1
                return (
                  <tr key={m.classes[i].id}>
                    <th>{m.classes[i].short}</th>
                    {row.map((n, j) => (
                      <td key={j} className={i === j ? 'diag' : n ? 'off' : ''} style={{ '--w': n / total } as CSSProperties}>
                        <span className="mono">{n}</span>
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
          <table className="table per-class">
            <thead>
              <tr>
                <th>Class</th>
                <th>Precision</th>
                <th>Recall</th>
                <th>F1</th>
                <th>Images</th>
              </tr>
            </thead>
            <tbody>
              {m.classes.map((c) => {
                const pc = metrics.per_class[c.id]
                return (
                  <tr key={c.id}>
                    <td>
                      {c.label}
                      <div className="faint small">{c.description}</div>
                    </td>
                    <td className="mono">{pc.precision.toFixed(3)}</td>
                    <td className="mono">{pc.recall.toFixed(3)}</td>
                    <td className="mono">{pc['f1-score'].toFixed(3)}</td>
                    <td className="mono">{pc.support}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>

        <div className="model-side">
          <section className="card model-card">
            <div className="eyebrow">Data</div>
            <h3>{m.dataset.name}</h3>
            <p className="muted small">
              {m.dataset.images.toLocaleString()} {m.specimen.name.toLowerCase()} images from Kaggle.{' '}
              {m.dataset.duplicates_dropped > 0 &&
                `${m.dataset.duplicates_dropped} exact duplicates removed, leaving ${m.dataset.unique_images.toLocaleString()}. `}
              {m.dataset.images_used && m.dataset.images_used < m.dataset.unique_images
                ? `${m.dataset.images_used.toLocaleString()} used (at most 8 per similarity group).`
                : ''}
            </p>
            {leakage && (
              <div className="banner neutral small">
                <div>
                  <strong>Split leakage check.</strong> A random split would have put a near-copy of{' '}
                  {pct(leakage.random_split_test_share, 0)} of test images in the training set. After grouping by
                  visual similarity, {pct(leakage.grouped_split_test_share, 1)} still had one; those{' '}
                  {leakage.test_removed} images were removed from the test set.
                </div>
              </div>
            )}
            <div className="split">
              {Object.entries(m.dataset.split).map(([k, v]) => (
                <div key={k} style={{ flex: v }}>
                  <span className="mono">{k}</span>
                  <span className="mono faint">{v}</span>
                </div>
              ))}
            </div>
            <p className="faint small">{m.dataset.split_method}.</p>
            <a className="link small" href={m.dataset.source} target="_blank" rel="noreferrer">
              Dataset on Kaggle ↗
            </a>
          </section>

          <section className="card model-card limits">
            <div className="eyebrow">Limitations</div>
            <ul>
              {m.limitations.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </section>

          <section className="card model-card">
            <div className="eyebrow">Demo trade-offs</div>
            <ul className="tradeoffs">
              <li><strong>Precomputed inference.</strong> The model ran once over {m.sample_count} held-out images; the app replays those results and only accepts those files.</li>
              <li><strong>No login.</strong> A persona switcher stands in for authentication; the server still enforces role checks.</li>
              <li><strong>No database.</strong> Cases, notes and the audit log live in server memory and reset on restart.</li>
              <li><strong>Region scores.</strong> Cell outlines come from colour segmentation; scores weight confidence by Grad-CAM attention.</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  )
}
