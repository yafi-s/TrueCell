import type {
  Annotation,
  AnnotationKind,
  AuditEvent,
  Case,
  CaseSummary,
  ModelCard,
  Note,
  NoteVisibility,
  Patient,
  PatientCaseView,
  Report,
  Sample,
  Showcase,
  StreamEvent,
  User,
  Verdict,
} from './types'

/** Error thrown for any non-2xx response; carries the API's error code and field messages. */
export class ApiError extends Error {
  status: number
  code: string
  fields: Record<string, string>

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.fields = fields
  }
}

type Fetch = typeof fetch

/**
 * Thin API client. The demo has no login: the active persona is sent in the
 * X-Demo-User header and the server applies role checks from it.
 */
export class TrueCellApi {
  private persona: string | null = null
  private fetcher: Fetch

  constructor(fetcher?: Fetch) {
    this.fetcher = fetcher ?? ((...args) => fetch(...args))
  }

  setPersona(id: string | null) {
    this.persona = id
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return this.persona ? { 'X-Demo-User': this.persona, ...extra } : extra
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const init: RequestInit = { method, headers: this.headers() }
    if (body instanceof FormData) {
      init.body = body
    } else if (body !== undefined) {
      init.body = JSON.stringify(body)
      init.headers = this.headers({ 'Content-Type': 'application/json' })
    }
    const res = await this.fetcher(path, init)
    if (!res.ok) throw await toApiError(res)
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  }

  // ---------------------------------------------------------------- public
  personas = () => this.request<User[]>('GET', '/api/personas')
  /** Default (blood) model card. Takes no arguments so it is safe as a React Query `queryFn`. */
  model = () => this.request<ModelCard>('GET', '/api/model')
  modelFor = (specimen: string) => this.request<ModelCard>('GET', `/api/model?specimen=${encodeURIComponent(specimen)}`)
  models = () => this.request<ModelCard[]>('GET', '/api/models')
  showcase = () => this.request<Showcase>('GET', '/api/showcase')
  reset = () => this.request<{ ok: boolean }>('POST', '/api/demo/reset')

  // ---------------------------------------------------------------- clinician
  samples = () => this.request<Sample[]>('GET', '/api/samples')
  patients = () => this.request<Patient[]>('GET', '/api/patients')
  audit = (caseId?: string) =>
    this.request<AuditEvent[]>('GET', caseId ? `/api/audit?case_id=${encodeURIComponent(caseId)}` : '/api/audit')

  cases = () => this.request<CaseSummary[]>('GET', '/api/cases')
  getCase = (id: string) => this.request<Case>('GET', `/api/cases/${id}`)

  createCase(patientId: string, file: Blob, filename: string, specimen?: string) {
    const form = new FormData()
    form.append('patient_id', patientId)
    if (specimen) form.append('specimen', specimen)
    form.append('file', file, filename)
    return this.request<Case>('POST', '/api/cases', form)
  }

  /** Runs the analysis and calls `onEvent` for each streamed NDJSON line. Resolves with the analyzed case. */
  async analyze(caseId: string, onEvent: (e: StreamEvent) => void): Promise<Case> {
    const res = await this.fetcher(`/api/cases/${caseId}/analysis`, { method: 'POST', headers: this.headers() })
    if (!res.ok || !res.body) throw await toApiError(res)
    let result: Case | null = null
    for await (const event of readNdjson<StreamEvent>(res.body)) {
      onEvent(event)
      if (event.type === 'result') result = event.case
    }
    if (!result) throw new ApiError(500, 'stream_incomplete', 'The analysis stream ended without a result.')
    return result
  }

  addAnnotation = (caseId: string, body: { kind: AnnotationKind; x: number; y: number; w?: number; h?: number; label?: string; text?: string }) =>
    this.request<Annotation>('POST', `/api/cases/${caseId}/annotations`, body)
  updateAnnotation = (caseId: string, id: string, patch: Partial<Pick<Annotation, 'x' | 'y' | 'w' | 'h' | 'label' | 'text'>>) =>
    this.request<Annotation>('PATCH', `/api/cases/${caseId}/annotations/${id}`, patch)
  deleteAnnotation = (caseId: string, id: string) => this.request<void>('DELETE', `/api/cases/${caseId}/annotations/${id}`)

  addNote = (caseId: string, text: string, visibility: NoteVisibility) =>
    this.request<Note>('POST', `/api/cases/${caseId}/notes`, { text, visibility })
  deleteNote = (caseId: string, id: string) => this.request<void>('DELETE', `/api/cases/${caseId}/notes/${id}`)

  finalize = (caseId: string, body: { verdict?: Verdict; final_diagnosis?: string; patient_summary?: string }) =>
    this.request<Case>('POST', `/api/cases/${caseId}/finalize`, body)

  report = (caseId: string) => this.request<Report>('GET', `/api/cases/${caseId}/report`)

  // ---------------------------------------------------------------- patient
  myCases = () => this.request<PatientCaseView[]>('GET', '/api/cases')
  myCase = (id: string) => this.request<PatientCaseView>('GET', `/api/cases/${id}`)
}

export async function toApiError(res: Response): Promise<ApiError> {
  let code = `http_${res.status}`
  let message = res.statusText || 'Request failed'
  let fields: Record<string, string> = {}
  try {
    const body = await res.json()
    const detail = body?.detail
    if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
      code = detail.code ?? code
      message = detail.message ?? message
      fields = detail.fields ?? {}
    } else if (Array.isArray(detail)) {
      // FastAPI request validation errors
      code = 'validation_error'
      message = detail.map((d: { msg?: string }) => d.msg).filter(Boolean).join('; ') || message
    } else if (typeof detail === 'string') {
      message = detail
    }
  } catch {
    /* non-JSON body */
  }
  return new ApiError(res.status, code, message, fields)
}

/** Parse a newline-delimited JSON stream, tolerating lines split across chunks. */
export async function* readNdjson<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line) yield JSON.parse(line) as T
      newline = buffer.indexOf('\n')
    }
    if (done) break
  }
  const rest = buffer.trim()
  if (rest) yield JSON.parse(rest) as T
}

export const api = new TrueCellApi()
