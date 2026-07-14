import { describe, it, expect, vi, afterEach } from 'vitest'
import { redeemCode, fetchMyAccess } from './codes'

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

describe('redeemCode', () => {
  it('POSTs the code and returns the parsed response', async () => {
    const fetchSpy = mockFetch(200, { tier: 'pro', expires_at: '2026-12-31', message: 'ok' })
    const res = await redeemCode('WELCOME')
    expect(res.tier).toBe('pro')

    const [url, opts] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/codes/redeem')
    expect(opts?.method).toBe('POST')
    expect(opts?.credentials).toBe('include')
    expect(JSON.parse(opts?.body as string)).toEqual({ code: 'WELCOME' })
  })

  it('throws with the server detail on error', async () => {
    mockFetch(400, { detail: 'Code already redeemed' })
    await expect(redeemCode('DUP')).rejects.toThrow('Code already redeemed')
  })

  it('throws a generic message when the error body is not JSON', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error('not json')
      },
    } as unknown as Response)
    await expect(redeemCode('X')).rejects.toThrow('Request failed (500)')
  })
})

describe('fetchMyAccess', () => {
  it('GETs with credentials and returns access info', async () => {
    const fetchSpy = mockFetch(200, { tier: 'free', expires_at: null, days_remaining: null })
    const res = await fetchMyAccess()
    expect(res.tier).toBe('free')
    const [url, opts] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/codes/my-access')
    expect(opts?.credentials).toBe('include')
  })
})
