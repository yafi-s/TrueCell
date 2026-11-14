import { describe, expect, it, vi } from 'vitest'
import { ApiError, TrueCellApi, readNdjson } from './client'
import type { StreamEvent } from './types'

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      chunks.forEach((c) => controller.enqueue(enc.encode(c)))
      controller.close()
    },
  })
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('readNdjson', () => {
  it('yields one object per line even when lines straddle chunks', async () => {
    const out: unknown[] = []
    for await (const obj of readNdjson(streamOf(['{"a":1}\n{"b":', '2}\n\n{"c', '":3}']))) out.push(obj)
    expect(out).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }])
  })

  it('handles multi-byte characters split across chunks', async () => {
    const bytes = new TextEncoder().encode('{"d":"1024×768"}\n')
    const split = bytes.indexOf(0xc3) + 1 // inside the two-byte "×"
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, split))
        c.enqueue(bytes.slice(split))
        c.close()
      },
    })
    const out: unknown[] = []
    for await (const obj of readNdjson(stream)) out.push(obj)
    expect(out).toEqual([{ d: '1024×768' }])
  })
})

describe('TrueCellApi', () => {
  it('sends the persona header on every request', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse([]))
    const api = new TrueCellApi(fetcher)
    api.setPersona('u-hale')
    await api.cases()
    const [, init] = fetcher.mock.calls[0]
    expect(init.headers['X-Demo-User']).toBe('u-hale')
  })

  it('turns structured API errors into ApiError with field messages', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      jsonResponse({ detail: { code: 'missing_fields', message: 'Missing', fields: { verdict: 'Choose one' } } }, 422),
    )
    const api = new TrueCellApi(fetcher)
    const err = await api.finalize('TC-1', {}).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(422)
    expect(err.code).toBe('missing_fields')
    expect(err.fields).toEqual({ verdict: 'Choose one' })
  })

  it('flattens FastAPI validation errors', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ detail: [{ msg: 'x must be <= 1' }] }, 422))
    const err = await new TrueCellApi(fetcher).addAnnotation('TC-1', { kind: 'point', x: 2, y: 0 }).catch((e) => e)
    expect(err.code).toBe('validation_error')
    expect(err.message).toBe('x must be <= 1')
  })

  it('returns undefined for 204 responses', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    await expect(new TrueCellApi(fetcher).deleteNote('TC-1', 'N-1')).resolves.toBeUndefined()
  })

  it('sends uploads as multipart form data', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ id: 'TC-9' }, 201))
    await new TrueCellApi(fetcher).createCase('P-001', new Blob(['x'], { type: 'image/png' }), 'a.png')
    const [, init] = fetcher.mock.calls[0]
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.body as FormData).get('patient_id')).toBe('P-001')
    expect((init.body as FormData).get('specimen')).toBeNull()
  })

  it('sends the chosen specimen type with an upload', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ id: 'TC-9' }, 201))
    await new TrueCellApi(fetcher).createCase('P-005', new Blob(['x'], { type: 'image/jpeg' }), 'a.jpg', 'tissue')
    expect((fetcher.mock.calls[0][1].body as FormData).get('specimen')).toBe('tissue')
  })

  it('model() ignores arguments so it is safe as a React Query queryFn', async () => {
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse({})))
    const api = new TrueCellApi(fetcher)
    await (api.model as (...args: unknown[]) => Promise<unknown>)({ queryKey: ['model'] })
    await api.modelFor('tissue')
    expect(fetcher.mock.calls.map((c) => c[0])).toEqual(['/api/model', '/api/model?specimen=tissue'])
  })

  it('streams analysis events and resolves with the final case', async () => {
    const lines = [
      JSON.stringify({ type: 'stage', key: 'received', label: 'Image received', detail: '', progress: 0.1 }) + '\n',
      JSON.stringify({ type: 'result', case: { id: 'TC-7', status: 'awaiting_review' } }) + '\n',
    ]
    const fetcher = vi.fn().mockResolvedValue(new Response(streamOf(lines)))
    const seen: StreamEvent[] = []
    const result = await new TrueCellApi(fetcher).analyze('TC-7', (e) => seen.push(e))
    expect(seen.map((e) => e.type)).toEqual(['stage', 'result'])
    expect(result.id).toBe('TC-7')
  })

  it('fails if the stream ends without a result', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(streamOf(['{"type":"stage","key":"a","label":"","detail":"","progress":0.1}\n'])))
    const err = await new TrueCellApi(fetcher).analyze('TC-7', () => {}).catch((e) => e)
    expect(err.code).toBe('stream_incomplete')
  })
})
