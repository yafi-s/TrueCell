import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { Annotation } from '../api/types'
import { LayeredSlide, type LayerKey, type Stagger } from '../components/LayeredSlide'
import { pct } from '../lib/format'
import { padBox } from '../lib/geometry'
import { usePersona } from '../state/persona'
import './landing.css'

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
const smooth = (t: number) => t * t * (3 - 2 * t)
/** Linear 0 -> 1 as p goes from a to b. */
const span = (p: number, a: number, b: number) => clamp((p - a) / (b - a))

/*
 * Layered-review timeline, in scroll progress p through the section:
 *   0.00-0.05  flat image, centred, with the intro
 *   0.05-0.24  stack slides right and turns; the 04/03 legend follows in from the left
 *   0.18-0.44  Review separates, then Attention
 *   0.50-0.66  sides swap: stack crosses to the left, the 02/01 legend follows from the right
 *   0.64-0.86  Cells separate, then the Smear is shown unaltered at the back
 * The four layers share one --spread (0..1); PEEL says which slice of it each owns.
 */
const PEEL: Stagger = {
  review: { delay: 0, dur: 0.25 },
  attention: { delay: 0.25, dur: 0.25 },
  cells: { delay: 0.5, dur: 0.25 },
  smear: { delay: 0.75, dur: 0.25 },
}
const peelSpread = (p: number) => 0.5 * span(p, 0.18, 0.44) + 0.25 * span(p, 0.64, 0.76) + 0.25 * span(p, 0.76, 0.86)

const LAYER_KEYS: { key: LayerKey; n: string; name: string; line: string }[] = [
  { key: 'review', n: '04', name: 'Review', line: "Clinician annotations and notes, saved with the reviewer's ID." },
  { key: 'attention', n: '03', name: 'Attention', line: 'Grad-CAM map of the image areas that most influenced the classification.' },
  { key: 'cells', n: '02', name: 'Cells', line: "Stained cells located by colour segmentation. Each outline carries the model's region score." },
  { key: 'smear', n: '01', name: 'Smear', line: 'The original peripheral blood smear image, unaltered.' },
]

/** One side of the layer legend. Entries light up from the same --spread that separates their pane. */
function LayerLegend({ side, eyebrow, title, keys }: { side: 'a' | 'b'; eyebrow: string; title: string; keys: LayerKey[] }) {
  return (
    <div className={`layers-panel is-${side}`}>
      <div className="eyebrow">{eyebrow}</div>
      <h3>{title}</h3>
      <ol className="layer-keys">
        {LAYER_KEYS.filter((k) => keys.includes(k.key)).map((k) => (
          <li key={k.key} className="layer-key" style={{ '--delay': PEEL[k.key]?.delay, '--dur': PEEL[k.key]?.dur } as CSSProperties}>
            <span className="layer-key-n mono">{k.n}</span>
            <h4>{k.name}</h4>
            <p>{k.line}</p>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** 0 -> 1 as `el` scrolls through its sticky range. */
function scrollProgress(el: HTMLElement): number {
  const rect = el.getBoundingClientRect()
  const range = rect.height - window.innerHeight
  return range > 0 ? clamp(-rect.top / range) : 0
}

/**
 * Scroll-linked animation without jank: the scroll position sets a target, and a
 * critically damped follower eases toward it on requestAnimationFrame. `apply`
 * writes CSS variables straight to the DOM, so React never re-renders per frame.
 * Frame-rate independent; jumps straight to the target under reduced motion.
 */
function useScrollScrub<T extends HTMLElement>(apply: (progress: number) => void, stiffness = 9) {
  const ref = useRef<T>(null)
  const applyRef = useRef(apply)
  applyRef.current = apply
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    let target = 0
    let current = 0
    let raf = 0
    let last = 0
    const measure = () => {
      if (ref.current) target = scrollProgress(ref.current)
    }
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      current += (target - current) * (1 - Math.exp(-stiffness * dt))
      if (Math.abs(target - current) < 0.0005) current = target
      applyRef.current(current)
      raf = current === target ? 0 : requestAnimationFrame(tick)
    }
    const kick = () => {
      measure()
      if (reduce) {
        current = target
        applyRef.current(current)
        return
      }
      if (!raf) {
        last = performance.now()
        raf = requestAnimationFrame(tick)
      }
    }
    measure()
    current = target
    applyRef.current(current)
    window.addEventListener('scroll', kick, { passive: true })
    window.addEventListener('resize', kick)
    return () => {
      window.removeEventListener('scroll', kick)
      window.removeEventListener('resize', kick)
      cancelAnimationFrame(raf)
    }
  }, [stiffness])
  return ref
}

export function Landing() {
  const navigate = useNavigate()
  const { personas, setPersonaId } = usePersona()
  const { data: show } = useQuery({ queryKey: ['showcase'], queryFn: api.showcase, staleTime: Infinity })
  const { data: model } = useQuery({ queryKey: ['model'], queryFn: api.model, staleTime: Infinity })
  const stageRef = useRef<HTMLDivElement>(null)
  const stackRef = useScrollScrub<HTMLElement>((p) => {
    const s = stageRef.current?.style
    if (!s) return
    // --x: stack position, 0 centre, +1 right, -1 left. The rig turns with it so the layers fan toward the text.
    const x = (smooth(span(p, 0.05, 0.24)) - 2 * smooth(span(p, 0.5, 0.66))).toFixed(4)
    s.setProperty('--x', x)
    s.setProperty('--turn', x)
    s.setProperty('--tilt', smooth(span(p, 0.05, 0.2)).toFixed(4))
    s.setProperty('--spread', peelSpread(p).toFixed(4))
    // While the sides swap, thin the attention map so the cells and smear beneath read through.
    s.setProperty('--recede', smooth(span(p, 0.5, 0.64)).toFixed(4))
  })
  // The stat words light up one by one; only re-render when the count changes.
  const [lit, setLit] = useState(0)
  const wordCount = useRef(0)
  const statRef = useScrollScrub<HTMLElement>((p) => {
    const next = Math.round(clamp((p - 0.15) / 0.5) * wordCount.current)
    setLit((prev) => (prev === next ? prev : next))
  }, 12)

  // Decorative "review" layer: a box on the top-scoring cell and a pin on the next, the way a clinician would mark them.
  const marks = useMemo<Annotation[]>(() => {
    if (!show) return []
    return [...show.regions]
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, 2)
      .map((r, i) => ({
        id: `m${i}`,
        ...(i === 0
          ? { kind: 'box' as const, ...padBox(r.bbox) }
          : { kind: 'point' as const, x: r.bbox[0] + r.bbox[2] * 0.85, y: r.bbox[1] + r.bbox[3] * 0.2, w: 0, h: 0 }),
        label: i === 0 ? `Blast · ${pct(r.confidence, 0)}` : 'Reviewed',
        text: '',
        author_id: '',
        author_name: '',
        created_at: '',
        updated_at: '',
      }))
  }, [show])

  const enterAs = (role: 'clinician' | 'patient') => {
    const target =
      role === 'clinician'
        ? personas.find((p) => p.id === 'u-park') ?? personas.find((p) => p.role === 'clinician')
        : personas.find((p) => p.id === 'u-p-001') ?? personas.find((p) => p.role === 'patient')
    if (target) setPersonaId(target.id)
    navigate(role === 'clinician' ? '/clinician' : '/patient')
  }

  const m = model?.metrics
  const statWords = m
    ? `Test accuracy ${pct(m.test_accuracy, 0)} on ${model.dataset.split.test} held-out blood smear images.`.split(' ')
    : []
  wordCount.current = statWords.length

  return (
    <div className="landing">
      {/* ------------------------------------------------ hero */}
      <section className="hero">
        <div className="hero-inner">
          <div className="eyebrow plain hero-eyebrow">TrueCell · Team 02 · SE 3354</div>
          <h1>
            Cancer screening
            <br />
            with clinician review.
          </h1>
          <p className="hero-sub">
            Classifies peripheral blood smears for acute lymphoblastic leukemia and lung and colon tissue for
            carcinoma, outlines the cells and regions it examined. Each result is reviewed and signed by a clinician
            before release.
          </p>
          <div className="hero-actions">
            <button className="btn primary lg" onClick={() => enterAs('clinician')}>Open clinician workspace</button>
            <button className="btn lg" onClick={() => enterAs('patient')}>View as a patient</button>
          </div>
          <a className="scroll-cue mono" href="#layers">
            Scroll to explore <span>↓</span>
          </a>
        </div>
      </section>

      {/* ------------------------------------------------ exploding layers */}
      <section className="layers" id="layers" ref={stackRef}>
        <div className="layers-sticky">
          <div
            className="layers-stage"
            ref={stageRef}
            style={{ '--x': 0, '--turn': 0, '--tilt': 0, '--spread': 0, '--recede': 0 } as CSSProperties}
          >
            {show && (
              <div className="layers-slide" style={{ '--ar': show.width / show.height } as CSSProperties}>
                <LayeredSlide
                  imageUrl={show.image_url}
                  width={show.width}
                  height={show.height}
                  regions={show.regions}
                  heatmapUrl={show.heatmap_url}
                  showHeatmap
                  heatmapOpacity={0.95}
                  annotations={marks}
                  scrub
                  stagger={PEEL}
                  showLayerLabels
                  decorative
                />
              </div>
            )}
            <div className="layers-intro">
              <h2>Layered review.</h2>
              <p>
                Each result is shown in four layers: the original image, the cells the model located, the image areas
                that drove the classification, and the clinician's annotations.
              </p>
            </div>
            <LayerLegend side="a" eyebrow="Layers 04 – 03" title="Review and attention." keys={['review', 'attention']} />
            <LayerLegend side="b" eyebrow="Layers 02 – 01" title="Cells and source image." keys={['cells', 'smear']} />
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ how it works */}
      <section className="how">
        <div className="eyebrow">Workflow</div>
        <h2>From specimen to signed report.</h2>
        <ol className="how-steps">
          <li>
            <span className="mono">01</span>
            <h3>Upload</h3>
            <p>A technician attaches a blood smear or tissue section image (PNG or JPEG, up to 20 MB) to the patient's case.</p>
          </li>
          <li>
            <span className="mono">02</span>
            <h3>Analysis</h3>
            <p>The model for that specimen type classifies the image, outlines cells or regions of interest and reports a confidence score. Results below 90% are flagged.</p>
          </li>
          <li>
            <span className="mono">03</span>
            <h3>Review</h3>
            <p>A clinician annotates findings, records notes, and concurs with or overrides the classification. Sign-off records the reviewer's ID.</p>
          </li>
          <li>
            <span className="mono">04</span>
            <h3>Report</h3>
            <p>The signed result is released to the patient with a plain-language summary and an exportable report.</p>
          </li>
        </ol>
      </section>

      {/* ------------------------------------------------ green stat panel */}
      <section className="stat" ref={statRef}>
        <div className="stat-sticky">
          {show && (
            <div className="stat-tile">
              <img src={show.image_url} alt="" />
              {show.regions.slice(0, 5).map((r, i) => (
                <span
                  key={r.id}
                  className="stat-marker"
                  style={{ left: `${(r.bbox[0] + r.bbox[2] / 2) * 100}%`, top: `${(r.bbox[1] + r.bbox[3] / 2) * 100}%`, animationDelay: `${i * 0.25}s` }}
                />
              ))}
            </div>
          )}
          <div className="stat-card">
            <p className="stat-words">
              {statWords.map((w, i) => (
                <span key={i} className={i < lit ? 'lit' : ''}>
                  {w}{' '}
                </span>
              ))}
            </p>
            {m && (
              <p className="stat-caveat">
                Accuracy falls to {pct(m.grayscale_test_accuracy, 0)} when colour is removed, indicating partial
                reliance on staining, and all images come from a single institution. Model output supports clinical
                review; it does not replace it.{' '}
                <button className="link-btn" onClick={() => navigate('/model')}>Model details →</button>
              </p>
            )}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ entry */}
      <section className="entry">
        <button className="entry-card" onClick={() => enterAs('clinician')}>
          <div className="eyebrow">For clinicians and laboratory staff</div>
          <h3>Clinician workspace</h3>
          <p>Upload specimens, review model output, annotate findings and sign off cases.</p>
          <span className="entry-go">Enter as Dr. Elena Park →</span>
        </button>
        <button className="entry-card" onClick={() => enterAs('patient')}>
          <div className="eyebrow">For patients</div>
          <h3>Patient portal</h3>
          <p>View results after clinician review, with a plain-language summary.</p>
          <span className="entry-go">Enter as Jordan Rivera →</span>
        </button>
      </section>

      <section className="paper">
        <div className="paper-inner">
          <h2>
            Model-assisted.
            <br />
            <span>Clinician-confirmed.</span>
          </h2>
          <button className="btn primary" onClick={() => enterAs('clinician')}>Open workspace</button>
        </div>
        <footer className="paper-foot mono">
          <span>TrueCell demo · synthetic patients · Kaggle ALL dataset (Aria et al.) · LC25000 (Borkowski et al.)</span>
          <span>Not a medical device. For coursework demonstration only.</span>
        </footer>
      </section>
    </div>
  )
}
