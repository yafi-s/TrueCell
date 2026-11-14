import type { CSSProperties } from 'react'
import type { Point } from '../api/types'

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** Convert a pointer position to normalized 0-1 image coordinates. */
export function toNormalized(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }) {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 }
  return {
    x: clamp01((clientX - rect.left) / rect.width),
    y: clamp01((clientY - rect.top) / rect.height),
  }
}

/** Box from two drag corners in any direction, clamped to the image. */
export function boxFromDrag(a: { x: number; y: number }, b: { x: number; y: number }) {
  const x = clamp01(Math.min(a.x, b.x))
  const y = clamp01(Math.min(a.y, b.y))
  return { x, y, w: clamp01(Math.max(a.x, b.x)) - x, h: clamp01(Math.max(a.y, b.y)) - y }
}

/** A drag shorter than this (in normalized units) is treated as a click. */
export const MIN_BOX = 0.012

export function isMeaningfulBox(box: { w: number; h: number }) {
  return box.w >= MIN_BOX && box.h >= MIN_BOX
}

/** Normalized polygon -> SVG points string in a width x height viewBox. */
export function polygonPoints(polygon: Point[], width: number, height: number): string {
  return polygon.map(([x, y]) => `${round(x * width)},${round(y * height)}`).join(' ')
}

export function polygonCentroid(polygon: Point[]): Point {
  if (polygon.length === 0) return [0, 0]
  const sx = polygon.reduce((s, p) => s + p[0], 0)
  const sy = polygon.reduce((s, p) => s + p[1], 0)
  return [sx / polygon.length, sy / polygon.length]
}

/** Ray-casting point-in-polygon test (normalized coordinates). */
export function pointInPolygon([px, py]: Point, polygon: Point[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]
    const [xj, yj] = polygon[j]
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** The smallest outlined cell under the pointer, if any. */
export function regionAt<R extends { polygon: Point[]; area: number }>(p: { x: number; y: number }, regions: R[]): R | null {
  let best: R | null = null
  for (const r of regions) {
    if (pointInPolygon([p.x, p.y], r.polygon) && (!best || r.area < best.area)) best = r
  }
  return best
}

/**
 * The annotation under the pointer: a pin within `tolPx` pixels, or the smallest
 * box containing the point. `size` is the rendered image size in pixels.
 */
export function annotationAt<A extends { kind: 'point' | 'box'; x: number; y: number; w: number; h: number }>(
  p: { x: number; y: number },
  annotations: A[],
  size: { width: number; height: number },
  tolPx = 12,
): A | null {
  let pin: A | null = null
  let pinDist = Infinity
  let box: A | null = null
  for (const a of annotations) {
    if (a.kind === 'point') {
      const d = Math.hypot((a.x - p.x) * size.width, (a.y - p.y) * size.height)
      if (d <= tolPx && d < pinDist) {
        pin = a
        pinDist = d
      }
    } else if (p.x >= a.x && p.x <= a.x + a.w && p.y >= a.y && p.y <= a.y + a.h) {
      if (!box || a.w * a.h < box.w * box.h) box = a
    }
  }
  return pin ?? box
}

/** Grow a normalized box by `pad` of its size on each side, clamped to the image. */
export function padBox([x, y, w, h]: [number, number, number, number], pad = 0.18) {
  const nx = clamp01(x - w * pad)
  const ny = clamp01(y - h * pad)
  return { x: nx, y: ny, w: clamp01(x + w * (1 + pad)) - nx, h: clamp01(y + h * (1 + pad)) - ny }
}

/** Where to put a card next to a normalized box so it stays inside the image. */
export function popoverPlacement(box: { x: number; y: number; w: number; h: number }): CSSProperties {
  const bottom = box.y + box.h
  const vertical: CSSProperties =
    bottom > 0.55 ? { bottom: `${(1 - box.y) * 100}%`, marginBottom: 8 } : { top: `${bottom * 100}%`, marginTop: 8 }
  const horizontal: CSSProperties =
    box.x + box.w / 2 > 0.6 ? { right: `${(1 - box.x - box.w) * 100}%` } : { left: `${box.x * 100}%` }
  return { ...vertical, ...horizontal }
}

function round(v: number) {
  return Math.round(v * 10) / 10
}
