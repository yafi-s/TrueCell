import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { Annotation, AnnotationKind, Region } from '../api/types'
import { pct } from '../lib/format'
import {
  annotationAt,
  boxFromDrag,
  isMeaningfulBox,
  padBox,
  polygonCentroid,
  polygonPoints,
  regionAt,
  toNormalized,
} from '../lib/geometry'
import './LayeredSlide.css'

/** `box`: drag to draw a box, or click an outlined cell to box it. `pin`: click to drop a pin. */
export type Tool = 'box' | 'pin'

export type LayerKey = 'smear' | 'cells' | 'attention' | 'review'

/**
 * Scroll-scrub only: when each layer separates, in units of the shared `--spread`
 * (0..1). A pane's local progress is (spread - delay) / dur, clamped to 0..1.
 */
export type Stagger = Partial<Record<LayerKey, { delay: number; dur: number }>>

export interface Draft {
  kind: AnnotationKind
  x: number
  y: number
  w: number
  h: number
  /** Set when the draft came from clicking an outlined cell. */
  regionId?: string
}

interface Props {
  imageUrl: string
  width: number
  height: number
  regions?: Region[]
  heatmapUrl?: string | null
  annotations?: Annotation[]
  showCells?: boolean
  showHeatmap?: boolean
  showAnnotations?: boolean
  heatmapOpacity?: number
  /** 0 = flat (all layers overlaid), 1 = fully exploded 3D stack. */
  spread?: number
  showLayerLabels?: boolean
  showRegionScores?: boolean
  hoveredRegion?: string | null
  onRegionHover?: (id: string | null) => void
  selectedAnnotation?: string | null
  onSelectAnnotation?: (id: string | null) => void
  /** Whether the viewer may draw new annotations. Selecting existing ones works regardless. */
  editable?: boolean
  tool?: Tool
  draft?: Draft | null
  onDraft?: (draft: Draft) => void
  className?: string
  /** Decorative mode for the landing page: dotted texture and fixed sample markers. */
  decorative?: boolean
  /**
   * Scroll-scrubbed mode: the spread comes from a `--spread` CSS variable set by an
   * ancestor every animation frame, so scrolling never re-renders this component.
   */
  scrub?: boolean
  /** Leave out the attention layer entirely (the remaining layers re-centre and renumber). */
  omitAttention?: boolean
  /** Name of the outline layer: "Cells" for blood smears, "Regions" for tissue. */
  cellsLabel?: string
  /** Scroll-scrub only: separate the layers one at a time instead of together. */
  stagger?: Stagger
}


export function LayeredSlide({
  imageUrl,
  width,
  height,
  regions = [],
  heatmapUrl,
  annotations = [],
  showCells = true,
  showHeatmap = false,
  showAnnotations = true,
  heatmapOpacity = 0.7,
  spread = 0,
  showLayerLabels = false,
  showRegionScores = true,
  hoveredRegion = null,
  onRegionHover,
  selectedAnnotation = null,
  onSelectAnnotation,
  editable = false,
  tool = 'box',
  draft = null,
  onDraft,
  className = '',
  decorative = false,
  scrub = false,
  omitAttention = false,
  cellsLabel = 'Cells',
  stagger,
}: Props) {
  const surface = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ start: { x: number; y: number }; now: { x: number; y: number } } | null>(null)
  const [hoverAnn, setHoverAnn] = useState<string | null>(null)
  const lastHoverRegion = useRef<string | null>(null)

  const flat = !scrub && spread < 0.02
  const canDraw = flat && editable && !!onDraft
  const interactive = flat && (canDraw || !!onSelectAnnotation || !!onRegionHover)
  const hitRegions = showCells ? regions : []
  const hitAnns = showAnnotations ? annotations : []

  const point = (e: ReactPointerEvent) => {
    const rect = surface.current?.getBoundingClientRect()
    return rect ? toNormalized(e.clientX, e.clientY, rect) : { x: 0, y: 0 }
  }
  const sizePx = () => {
    const rect = surface.current?.getBoundingClientRect()
    return { width: rect?.width ?? width, height: rect?.height ?? height }
  }

  const setRegionHover = (id: string | null) => {
    if (lastHoverRegion.current === id) return
    lastHoverRegion.current = id
    onRegionHover?.(id)
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive || e.button !== 0) return
    e.preventDefault() // no text selection while dragging
    const p = point(e)
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setHoverAnn(null)
    setDrag({ start: p, now: p })
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive) return
    const p = point(e)
    if (drag) {
      setDrag({ ...drag, now: p })
      return
    }
    const ann = annotationAt(p, hitAnns, sizePx())
    setHoverAnn(ann?.id ?? null)
    setRegionHover(ann ? null : (regionAt(p, hitRegions)?.id ?? null))
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return
    const p = point(e)
    const box = boxFromDrag(drag.start, p)
    setDrag(null)
    if (isMeaningfulBox(box)) {
      // A drag draws a box (pins ignore drags).
      if (canDraw && tool === 'box') onDraft?.({ kind: 'box', ...box })
      return
    }
    // A click: open an existing note first, so clicking a boxed cell again edits it.
    const ann = annotationAt(p, hitAnns, sizePx())
    if (ann) {
      onSelectAnnotation?.(ann.id)
      return
    }
    if (canDraw && tool === 'pin') {
      onDraft?.({ kind: 'point', x: p.x, y: p.y, w: 0, h: 0 })
      return
    }
    const region = regionAt(p, hitRegions)
    if (canDraw && region) {
      onDraft?.({ kind: 'box', ...padBox(region.bbox), regionId: region.id })
      return
    }
    onSelectAnnotation?.(null)
  }

  const onPointerLeave = () => {
    if (drag) return
    setHoverAnn(null)
    setRegionHover(null)
  }

  const dragBox = drag ? boxFromDrag(drag.start, drag.now) : null
  const showDragBox = !!dragBox && canDraw && tool === 'box' && isMeaningfulBox(dragBox)
  const pendingBox = showDragBox ? dragBox : draft?.kind === 'box' ? draft : null

  const cursor = !interactive
    ? ''
    : hoverAnn
      ? 'cursor-pointer'
      : canDraw && hoveredRegion && tool === 'box'
        ? 'cursor-cell'
        : canDraw
          ? 'cursor-draw'
          : ''

  // Depth slot of each layer; the stack is centred on the middle slot.
  const reviewSlot = omitAttention ? 2 : 3
  const vars: Record<string, string | number> = { '--aspect': `${width} / ${height}`, '--center': reviewSlot / 2 }
  if (!scrub) vars['--spread'] = spread // scrubbed slides inherit it from an ancestor
  const style = vars as CSSProperties
  const mode = flat ? 'is-flat' : `is-stacked${scrub ? ' is-scrub' : ''}`
  // Depth slot, plus per-pane timing for the staggered scroll peel (scrub mode only).
  const paneStyle = (i: number, key: LayerKey, extra: Record<string, string | number> = {}) => {
    const v: Record<string, string | number> = { '--i': i, ...extra }
    const s = scrub ? stagger?.[key] : undefined
    if (s) {
      v['--delay'] = s.delay
      v['--dur'] = s.dur
    }
    return v as CSSProperties
  }

  return (
    <div className={`slide ${mode} ${decorative ? 'is-decorative' : ''} ${className}`} style={style}>
      <div className="slide-rig">
        {/* 01 smear */}
        <div className="pane pane-image" style={paneStyle(0, 'smear')}>
          <img src={imageUrl} alt="Peripheral blood smear" draggable={false} />
          {showLayerLabels && <PaneLabel n={1} name="Smear" />}
        </div>

        {/* 02 cells */}
        <div className="pane pane-overlay pane-cells" style={paneStyle(1, 'cells', { opacity: showCells ? 1 : 0 })}>
          {decorative && <div className="pane-dots" />}
          <svg className="cells" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden>
            {regions.map((r) => {
              const pts = polygonPoints(r.polygon, width, height)
              const hot = hoveredRegion === r.id
              return (
                <g key={r.id} className={`cell ${r.suspicious ? 'suspicious' : 'benign'} ${hot ? 'hot' : ''}`}>
                  <polygon className="halo" points={pts} vectorEffect="non-scaling-stroke" />
                  <polygon className="line" points={pts} vectorEffect="non-scaling-stroke" />
                  {r.polygon.map(([x, y], i) =>
                    i % 2 === 0 ? <circle key={i} className="vertex" cx={x * width} cy={y * height} r={Math.max(width, height) / 260} /> : null,
                  )}
                </g>
              )
            })}
          </svg>
          {showRegionScores &&
            regions.map((r) => {
              const [cx] = polygonCentroid(r.polygon)
              const hot = hoveredRegion === r.id
              return (
                <span
                  key={r.id}
                  className={`region-tag ${r.suspicious ? 'suspicious' : ''} ${hot ? 'hot' : ''}`}
                  style={{ left: `${cx * 100}%`, top: `${r.bbox[1] * 100}%` }}
                >
                  <span className="mono">{r.id}</span>
                  <span className="mono">{pct(r.confidence, 0)}</span>
                  {hot && canDraw && tool === 'box' && <span className="tag-hint">+ note</span>}
                </span>
              )
            })}
          {showLayerLabels && <PaneLabel n={2} name={cellsLabel} />}
        </div>

        {/* 03 attention */}
        {!omitAttention && (
          <div
            className="pane pane-overlay pane-attention"
            style={paneStyle(2, 'attention', { opacity: showHeatmap && heatmapUrl ? 1 : 0 })}
          >
            {heatmapUrl && (
              <img
                className="heatmap"
                src={heatmapUrl}
                alt=""
                // Scrubbed: CSS scales this by the pane's own peel progress, so the flat image stays untinted.
                style={(scrub ? { '--heat': heatmapOpacity } : { opacity: heatmapOpacity }) as CSSProperties}
                draggable={false}
              />
            )}
            {showLayerLabels && <PaneLabel n={3} name="Attention" />}
          </div>
        )}

        {/* 04 review: annotations + the interaction surface */}
        <div
          ref={surface}
          className={`pane pane-overlay pane-review ${cursor}`}
          style={paneStyle(reviewSlot, 'review')}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerLeave}
          onPointerCancel={() => setDrag(null)}
          data-testid="slide-surface"
        >
          {showAnnotations &&
            annotations.map((a) => (
              <AnnotationMark
                key={a.id}
                a={a}
                selected={selectedAnnotation === a.id}
                hovered={hoverAnn === a.id}
                focusable={flat && !!onSelectAnnotation}
                onSelect={() => onSelectAnnotation?.(a.id)}
              />
            ))}
          {pendingBox && (
            <div
              className="draft-box"
              style={{
                left: `${pendingBox.x * 100}%`,
                top: `${pendingBox.y * 100}%`,
                width: `${pendingBox.w * 100}%`,
                height: `${pendingBox.h * 100}%`,
              }}
            />
          )}
          {draft?.kind === 'point' && (
            <div className="mark point draft" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}>
              <span className="square" />
            </div>
          )}
          {showLayerLabels && <PaneLabel n={reviewSlot + 1} name="Review" />}
        </div>
      </div>
    </div>
  )
}

function PaneLabel({ n, name }: { n: number; name: string }) {
  return (
    <span className="pane-label mono">
      {String(n).padStart(2, '0')} {name}
    </span>
  )
}

/** Purely visual; clicks are hit-tested by the surface. Keyboard users can still focus and open it. */
function AnnotationMark({
  a,
  selected,
  hovered,
  focusable,
  onSelect,
}: {
  a: Annotation
  selected: boolean
  hovered: boolean
  focusable: boolean
  onSelect: () => void
}) {
  const label = a.label || 'Note'
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect()
    }
  }
  const common = {
    role: 'button',
    tabIndex: focusable ? 0 : -1,
    'aria-label': `Annotation ${label}`,
    'aria-pressed': selected,
    onKeyDown,
  }
  const text = a.text && hovered && !selected ? <span className="mark-text">{a.text}</span> : null

  if (a.kind === 'box') {
    return (
      <div
        {...common}
        className={`mark box ${selected ? 'selected' : ''} ${hovered ? 'hovered' : ''}`}
        style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%` }}
      >
        <span className="corner tl" />
        <span className="corner tr" />
        <span className="corner bl" />
        <span className="corner br" />
        <span className="mark-label mono">
          {label}
          {a.text && <span className="has-note" aria-hidden>¶</span>}
        </span>
        {text}
      </div>
    )
  }
  return (
    <div
      {...common}
      className={`mark point ${selected ? 'selected' : ''} ${hovered ? 'hovered' : ''}`}
      style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }}
    >
      <span className="square" />
      <span className="mark-label mono">
        {label}
        {a.text && <span className="has-note" aria-hidden>¶</span>}
      </span>
      {text}
    </div>
  )
}
