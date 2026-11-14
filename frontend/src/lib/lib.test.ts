import { describe, expect, it } from 'vitest'
import { formatDate, pct, relativeTime, statusLabel, thresholdLabel } from './format'
import {
  annotationAt,
  boxFromDrag,
  isMeaningfulBox,
  padBox,
  pointInPolygon,
  polygonCentroid,
  polygonPoints,
  popoverPlacement,
  regionAt,
  toNormalized,
} from './geometry'
import { checkFile, MAX_UPLOAD_BYTES } from './upload'

describe('pct', () => {
  it('formats probabilities', () => {
    expect(pct(0.5)).toBe('50.0%')
    expect(pct(0.98765)).toBe('98.8%')
    expect(pct(1)).toBe('100.0%')
    expect(pct(0)).toBe('0.0%')
  })

  it('never rounds an uncertain value up to 100% or a non-zero value down to 0%', () => {
    expect(pct(0.99996)).toBe('>99.9%')
    expect(pct(0.00004)).toBe('<0.1%')
    expect(pct(0.9996, 0)).toBe('>99%')
  })

  it('clamps and guards bad input', () => {
    expect(pct(1.4)).toBe('100.0%')
    expect(pct(-0.2)).toBe('0.0%')
    expect(pct(Number.NaN)).toBe('—')
  })
})

describe('labels', () => {
  it('describes the threshold outcome (FR-3 / FR-9)', () => {
    expect(thresholdLabel(true, 0.9)).toBe('Meets 90% threshold')
    expect(thresholdLabel(false, 0.9)).toBe('Below 90% threshold')
  })

  it('maps statuses', () => {
    expect(statusLabel('awaiting_review')).toBe('Needs review')
    expect(statusLabel('finalized')).toBe('Finalized')
  })

  it('treats date-only strings as calendar dates (no timezone shift)', () => {
    expect(formatDate('2011-03-14')).toBe('Mar 14, 2011')
  })

  it('formats relative times', () => {
    const now = new Date('2026-11-14T12:00:00Z')
    expect(relativeTime('2026-11-14T11:59:50Z', now)).toBe('just now')
    expect(relativeTime('2026-11-14T11:30:00Z', now)).toBe('30 min ago')
    expect(relativeTime('2026-11-14T07:00:00Z', now)).toBe('5 h ago')
    expect(relativeTime('2026-11-11T12:00:00Z', now)).toBe('3 d ago')
  })
})

describe('geometry', () => {
  const rect = { left: 100, top: 50, width: 400, height: 300 }

  it('normalizes pointer positions and clamps outside the image', () => {
    expect(toNormalized(300, 200, rect)).toEqual({ x: 0.5, y: 0.5 })
    expect(toNormalized(0, 0, rect)).toEqual({ x: 0, y: 0 })
    expect(toNormalized(9999, 9999, rect)).toEqual({ x: 1, y: 1 })
    expect(toNormalized(10, 10, { ...rect, width: 0 })).toEqual({ x: 0, y: 0 })
  })

  it('builds boxes from drags in any direction', () => {
    const b = boxFromDrag({ x: 0.6, y: 0.7 }, { x: 0.2, y: 0.1 })
    expect(b.x).toBeCloseTo(0.2)
    expect(b.y).toBeCloseTo(0.1)
    expect(b.w).toBeCloseTo(0.4)
    expect(b.h).toBeCloseTo(0.6)
  })

  it('ignores accidental tiny drags', () => {
    expect(isMeaningfulBox({ w: 0.005, h: 0.2 })).toBe(false)
    expect(isMeaningfulBox({ w: 0.05, h: 0.05 })).toBe(true)
  })

  it('scales polygons into the SVG viewBox', () => {
    expect(polygonPoints([[0, 0], [0.5, 0.25], [1, 1]], 1024, 768)).toBe('0,0 512,192 1024,768')
    expect(polygonCentroid([[0, 0], [1, 0], [1, 1], [0, 1]])).toEqual([0.5, 0.5])
    expect(polygonCentroid([])).toEqual([0, 0])
  })
})

describe('hit testing for click-to-annotate', () => {
  const square: [number, number][] = [[0.1, 0.1], [0.3, 0.1], [0.3, 0.3], [0.1, 0.3]]

  it('tests points against polygons', () => {
    expect(pointInPolygon([0.2, 0.2], square)).toBe(true)
    expect(pointInPolygon([0.35, 0.2], square)).toBe(false)
  })

  it('picks the smallest cell under the pointer', () => {
    const big = { id: 'big', polygon: [[0, 0], [1, 0], [1, 1], [0, 1]] as [number, number][], area: 1 }
    const small = { id: 'small', polygon: square, area: 0.04 }
    expect(regionAt({ x: 0.2, y: 0.2 }, [big, small])?.id).toBe('small')
    expect(regionAt({ x: 0.8, y: 0.8 }, [big, small])?.id).toBe('big')
    expect(regionAt({ x: 0.8, y: 0.8 }, [small])).toBeNull()
  })

  it('finds pins by pixel distance and boxes by containment, preferring pins', () => {
    const p = { id: 'p', kind: 'point' as const, x: 0.5, y: 0.5, w: 0, h: 0 }
    const b = { id: 'b', kind: 'box' as const, x: 0.4, y: 0.4, w: 0.3, h: 0.3 }
    const size = { width: 400, height: 300 }
    expect(annotationAt({ x: 0.51, y: 0.51 }, [b, p], size)?.id).toBe('p')
    expect(annotationAt({ x: 0.65, y: 0.65 }, [b, p], size)?.id).toBe('b')
    expect(annotationAt({ x: 0.1, y: 0.1 }, [b, p], size)).toBeNull()
  })

  it('pads a cell box and keeps it on the image', () => {
    const b = padBox([0.9, 0.0, 0.1, 0.1])
    expect(b.x).toBeCloseTo(0.882)
    expect(b.y).toBe(0)
    expect(b.x + b.w).toBeLessThanOrEqual(1)
  })

  it('places the note card below high boxes and above low ones', () => {
    expect(popoverPlacement({ x: 0.1, y: 0.1, w: 0.1, h: 0.1 })).toMatchObject({ left: '10%' })
    expect(popoverPlacement({ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }).top).toMatch(/^20(\.0+\d*)?%$/)
    const low = popoverPlacement({ x: 0.7, y: 0.7, w: 0.2, h: 0.2 })
    expect(parseFloat(String(low.bottom))).toBeCloseTo(30)
    expect(parseFloat(String(low.right))).toBeCloseTo(10)
  })
})

describe('checkFile (client-side FR-4 pre-check)', () => {
  const blob = (size: number, type: string) => new Blob([new Uint8Array(size)], { type })

  it('accepts PNG and JPEG', () => {
    expect(checkFile(blob(10, 'image/png'), 'a.png')).toBeNull()
    expect(checkFile(blob(10, 'image/jpeg'), 'a.jpg')).toBeNull()
    expect(checkFile(blob(10, ''), 'a.jpeg')).toBeNull()
  })

  it('rejects other types, empty files and files over 20 MB', () => {
    expect(checkFile(blob(10, 'image/gif'), 'a.gif')).toMatch(/PNG and JPEG/)
    expect(checkFile(blob(0, 'image/png'), 'a.png')).toMatch(/empty/)
    expect(checkFile({ size: MAX_UPLOAD_BYTES + 1, type: 'image/png' } as Blob, 'big.png')).toMatch(/20 MB/)
    expect(checkFile({ size: MAX_UPLOAD_BYTES, type: 'image/png' } as Blob, 'edge.png')).toBeNull()
  })
})
