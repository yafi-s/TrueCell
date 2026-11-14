import { describe, expect, it } from 'vitest'
import { termsFor } from './specimen'

describe('termsFor', () => {
  it('reads blood smears cell by cell', () => {
    const t = termsFor('blood')
    expect(t.regionsHeading).toBe('Detected cells')
    expect(t.layerLabel).toBe('Cells')
    expect(t.quickLabels).toContain('Blast')
  })

  it('reads tissue by region with tissue labels', () => {
    const t = termsFor('tissue')
    expect(t.regionsHeading).toBe('Regions of interest')
    expect(t.layerLabel).toBe('Regions')
    expect(t.quickLabels).toEqual(expect.arrayContaining(['Tumour', 'Gland']))
    expect(t.findingMalignant).toMatch(/carcinoma/)
    expect(t.sampleNoun).toBe('tissue sample')
  })

  it('falls back to blood wording for unknown or missing specimen types', () => {
    expect(termsFor(undefined).layerLabel).toBe('Cells')
    expect(termsFor('bone').layerLabel).toBe('Cells')
  })
})
