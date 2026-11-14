import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Annotation, Region } from '../api/types'
import { LayeredSlide } from './LayeredSlide'
import { ProbabilityBars, ThresholdBadge } from './bits'

const region: Region = {
  id: 'r1',
  polygon: [[0.1, 0.1], [0.3, 0.1], [0.3, 0.3], [0.1, 0.3]],
  bbox: [0.1, 0.1, 0.2, 0.2],
  area: 0.04,
  attention: 0.6,
  confidence: 0.93,
  suspicious: true,
}

const pin: Annotation = {
  id: 'A-1',
  kind: 'point',
  x: 0.5,
  y: 0.5,
  w: 0,
  h: 0,
  label: 'Blast',
  text: 'Large nucleus',
  author_id: 'u-park',
  author_name: 'Dr. Elena Park',
  created_at: '',
  updated_at: '',
}

describe('ThresholdBadge', () => {
  it('shows a pass or a flag (FR-3 / FR-9)', () => {
    const { rerender } = render(<ThresholdBadge meets threshold={0.9} />)
    expect(screen.getByTestId('threshold-badge')).toHaveTextContent('Meets 90% threshold')
    rerender(<ThresholdBadge meets={false} threshold={0.9} />)
    expect(screen.getByTestId('threshold-badge')).toHaveTextContent('Below 90% threshold')
    expect(screen.getByTestId('threshold-badge')).toHaveClass('amber')
  })
})

describe('ProbabilityBars', () => {
  it('renders every class with its probability and marks the top one', () => {
    const { container } = render(
      <ProbabilityBars
        highlight="pro_b"
        items={[
          { id: 'pro_b', label: 'Pro-B ALL', malignant: true, probability: 0.97 },
          { id: 'benign', label: 'Benign', malignant: false, probability: 0.03 },
        ]}
      />,
    )
    expect(screen.getByText('97.0%')).toBeInTheDocument()
    expect(screen.getByText('3.0%')).toBeInTheDocument()
    expect(container.querySelector('li.is-top')).toHaveTextContent('Pro-B ALL')
  })
})

describe('LayeredSlide', () => {
  const base = { imageUrl: '/x.jpg', width: 1024, height: 768, regions: [region], annotations: [pin] }

  // The rendered image is 400 x 300 px at the page origin.
  const surfaceOf = (container: HTMLElement) => {
    const el = container.querySelector('[data-testid="slide-surface"]') as HTMLElement
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0, toJSON: () => ({}) })
    el.setPointerCapture = () => {}
    return el
  }
  const click = (el: HTMLElement, x: number, y: number) => {
    fireEvent.pointerDown(el, { clientX: x, clientY: y, button: 0, pointerId: 1 })
    fireEvent.pointerUp(el, { clientX: x, clientY: y, pointerId: 1 })
  }
  const drag = (el: HTMLElement, from: [number, number], to: [number, number]) => {
    fireEvent.pointerDown(el, { clientX: from[0], clientY: from[1], button: 0, pointerId: 1 })
    fireEvent.pointerMove(el, { clientX: to[0], clientY: to[1], pointerId: 1 })
    fireEvent.pointerUp(el, { clientX: to[0], clientY: to[1], pointerId: 1 })
  }

  it('outlines regions with their confidence (FR-5 / FR-6)', () => {
    const { container } = render(<LayeredSlide {...base} />)
    expect(container.querySelectorAll('.cell.suspicious')).toHaveLength(1)
    expect(container.querySelector('.region-tag')).toHaveTextContent('r193%')
    expect(screen.getByLabelText('Annotation Blast')).toBeInTheDocument()
  })

  it('drag draws a box draft in Box mode', () => {
    const onDraft = vi.fn()
    const { container } = render(<LayeredSlide {...base} editable tool="box" onDraft={onDraft} />)
    drag(surfaceOf(container), [200, 150], [300, 240])
    expect(onDraft).toHaveBeenCalledTimes(1)
    const d = onDraft.mock.calls[0][0]
    expect(d.kind).toBe('box')
    expect(d.x).toBeCloseTo(0.5)
    expect(d.y).toBeCloseTo(0.5)
    expect(d.w).toBeCloseTo(0.25)
    expect(d.h).toBeCloseTo(0.3)
    expect(d.regionId).toBeUndefined()
  })

  it('clicking an outlined cell drafts a box around that cell', () => {
    const onDraft = vi.fn()
    const { container } = render(<LayeredSlide {...base} editable tool="box" onDraft={onDraft} />)
    click(surfaceOf(container), 80, 60) // (0.2, 0.2) is inside r1
    expect(onDraft).toHaveBeenCalledTimes(1)
    const d = onDraft.mock.calls[0][0]
    expect(d.regionId).toBe('r1')
    expect(d.x).toBeLessThan(0.1)
    expect(d.x + d.w).toBeGreaterThan(0.3)
  })

  it('clicking empty space deselects instead of drafting', () => {
    const onDraft = vi.fn()
    const onSelect = vi.fn()
    const { container } = render(<LayeredSlide {...base} editable tool="box" onDraft={onDraft} onSelectAnnotation={onSelect} />)
    click(surfaceOf(container), 360, 280)
    expect(onDraft).not.toHaveBeenCalled()
    expect(onSelect).toHaveBeenCalledWith(null)
  })

  it('Pin mode drops a pin where you click and ignores drags', () => {
    const onDraft = vi.fn()
    const { container } = render(<LayeredSlide {...base} editable tool="pin" onDraft={onDraft} />)
    const el = surfaceOf(container)
    drag(el, [10, 10], [150, 150])
    expect(onDraft).not.toHaveBeenCalled()
    click(el, 100, 270)
    expect(onDraft).toHaveBeenCalledWith({ kind: 'point', x: 0.25, y: 0.9, w: 0, h: 0 })
  })

  it('clicking an existing note opens it rather than creating a new one', () => {
    const onDraft = vi.fn()
    const onSelect = vi.fn()
    const { container } = render(<LayeredSlide {...base} editable tool="pin" onDraft={onDraft} onSelectAnnotation={onSelect} />)
    click(surfaceOf(container), 203, 152) // within 12 px of the pin at (0.5, 0.5)
    expect(onSelect).toHaveBeenCalledWith('A-1')
    expect(onDraft).not.toHaveBeenCalled()
  })

  it('read-only viewers can open notes but not draw', () => {
    const onDraft = vi.fn()
    const onSelect = vi.fn()
    const { container } = render(<LayeredSlide {...base} tool="box" onDraft={onDraft} onSelectAnnotation={onSelect} />)
    const el = surfaceOf(container)
    drag(el, [200, 150], [300, 240])
    click(el, 80, 60)
    expect(onDraft).not.toHaveBeenCalled()
    click(el, 200, 150)
    expect(onSelect).toHaveBeenLastCalledWith('A-1')
  })

  it('reports each hovered cell once', () => {
    const onHover = vi.fn()
    const { container } = render(<LayeredSlide {...base} editable tool="box" onDraft={() => {}} onRegionHover={onHover} />)
    const el = surfaceOf(container)
    fireEvent.pointerMove(el, { clientX: 80, clientY: 60 })
    fireEvent.pointerMove(el, { clientX: 82, clientY: 62 })
    fireEvent.pointerMove(el, { clientX: 380, clientY: 280 })
    expect(onHover.mock.calls).toEqual([['r1'], [null]])
  })

  it('shows a hovered note’s text on the image', () => {
    const { container } = render(<LayeredSlide {...base} onSelectAnnotation={() => {}} />)
    fireEvent.pointerMove(surfaceOf(container), { clientX: 200, clientY: 150 })
    expect(container.querySelector('.mark-text')).toHaveTextContent('Large nucleus')
  })

  it('does not draw while the layers are exploded', () => {
    const onDraft = vi.fn()
    const { container } = render(<LayeredSlide {...base} editable tool="box" spread={1} onDraft={onDraft} />)
    const el = surfaceOf(container)
    drag(el, [200, 150], [300, 240])
    click(el, 80, 60)
    expect(onDraft).not.toHaveBeenCalled()
    expect(container.querySelector('.slide')).toHaveClass('is-stacked')
  })

  it('opens a note from the keyboard', () => {
    const onSelect = vi.fn()
    render(<LayeredSlide {...base} onSelectAnnotation={onSelect} />)
    fireEvent.keyDown(screen.getByLabelText('Annotation Blast'), { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith('A-1')
  })
})
