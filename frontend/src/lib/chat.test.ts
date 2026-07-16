import { describe, it, expect, vi, afterEach } from 'vitest'
import { ChatApiError, getSession } from './chat'

afterEach(() => {
  vi.restoreAllMocks()
})

function mockFetch(status: number, body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response)
}

describe('getSession', () => {
  it('GETs the session with credentials and returns it', async () => {
    const fetchSpy = mockFetch(200, { id: 7, kind: 'search', title: 't', messages: [] })
    const res = await getSession(7)
    expect(res.id).toBe(7)
    const [url, opts] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/chat/sessions/7')
    expect(opts?.credentials).toBe('include')
  })

  it('throws a ChatApiError carrying the HTTP status on 404', async () => {
    mockFetch(404, { detail: 'Session not found' })
    const err = await getSession(999).catch((e) => e)
    expect(err).toBeInstanceOf(ChatApiError)
    expect((err as ChatApiError).status).toBe(404)
    expect((err as ChatApiError).message).toBe('Session not found')
  })

  it('carries the status even when the error body is not JSON', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error('not json')
      },
    } as unknown as Response)
    const err = await getSession(1).catch((e) => e)
    expect(err).toBeInstanceOf(ChatApiError)
    expect((err as ChatApiError).status).toBe(500)
    expect((err as ChatApiError).message).toBe('Request failed (500)')
  })
})
