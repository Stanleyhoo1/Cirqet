/**
 * Network-layer mocks for the E2E suite.
 *
 * `mockApi(page, { user })` installs a catch-all route for `/api/**` that
 * answers the app-wide endpoints (auth/me, login, signup, logout,
 * codes/my-access, search/by-mpns) and 404s anything unmocked with a clear
 * message. Specs register their own `page.route()` handlers AFTER calling
 * `mockApi` — Playwright matches routes in reverse registration order, so
 * spec-specific handlers win over the catch-all.
 */
import type { Page } from '@playwright/test'

/* ---------------------------------- Auth --------------------------------- */

export const GOOD_PASSWORD = 'Sup3rSecret!Pass'

export const TEST_USER = {
  id: 1,
  email: 'test@example.com',
  name: 'Test User',
  role: 'Engineer',
  marketing_opt_in: false,
  member_since: '2026-01-01T00:00:00+00:00',
}

export interface MockState {
  /** Current "session" user; login/signup/logout handlers mutate this. */
  user: Record<string, unknown> | null
}

function jsonResponse(body: unknown, status = 200) {
  return {
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  }
}

export async function mockApi(
  page: Page,
  opts: { user?: Record<string, unknown> | null } = {},
): Promise<MockState> {
  const state: MockState = { user: opts.user ?? null }

  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()

    if (path === '/api/auth/me' && method === 'GET') {
      return route.fulfill(
        state.user
          ? jsonResponse(state.user)
          : jsonResponse({ detail: 'Not authenticated' }, 401),
      )
    }
    if (path === '/api/auth/login' && method === 'POST') {
      const body = request.postDataJSON() as { email: string; password: string }
      if (body.password === GOOD_PASSWORD) {
        state.user = { ...TEST_USER, email: body.email }
        return route.fulfill(jsonResponse(state.user))
      }
      return route.fulfill(jsonResponse({ detail: 'Invalid email or password' }, 401))
    }
    if (path === '/api/auth/signup' && method === 'POST') {
      const body = request.postDataJSON() as { name: string; email: string }
      state.user = { ...TEST_USER, name: body.name, email: body.email }
      return route.fulfill(jsonResponse(state.user, 201))
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      state.user = null
      return route.fulfill(jsonResponse({ ok: true }))
    }
    if (path === '/api/codes/my-access' && method === 'GET') {
      return route.fulfill(
        jsonResponse({ tier: 'free', expires_at: null, days_remaining: null }),
      )
    }
    // Curated Explore shelves lazy-load these; empty results keeps the page quiet.
    if (path === '/api/search/by-mpns' && method === 'POST') {
      return route.fulfill(jsonResponse({ results: [] }))
    }

    return route.fulfill(
      jsonResponse({ detail: `E2E: no mock registered for ${method} ${path}` }, 404),
    )
  })

  return state
}

/** Log in through the real login form (exercises the auth flow end to end). */
export async function loginViaForm(page: Page): Promise<void> {
  await page.goto('/login')
  await page.locator('#login-email').fill(TEST_USER.email)
  await page.locator('#login-password').fill(GOOD_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL('**/explore')
}

/* ---------------------------------- SSE ---------------------------------- */

/** Chat-style stream: `data: {json}\n\n` frames, type field discriminates. */
export function sseBody(events: object[]): string {
  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')
}

export function sseResponse(events: object[]) {
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: sseBody(events),
  }
}

/** BOM-agent-style stream: `event: <name>\ndata: {json}\n\n` frames. */
export function sseNamedResponse(frames: Array<[string, object]>) {
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: frames
      .map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
      .join(''),
  }
}

/* ----------------------------- Chat fixtures ----------------------------- */

export const CHAT_SESSION_SUMMARY = {
  id: 1,
  public_id: 'sess_e2e_1',
  kind: 'build' as const,
  title: 'Bluetooth temperature sensor',
  created_at: '2026-07-01T10:00:00+00:00',
  updated_at: '2026-07-01T10:05:00+00:00',
  message_count: 2,
  preview: 'I want a battery-powered bluetooth temperature sensor',
}

export const CHAT_SESSION_FULL = {
  ...CHAT_SESSION_SUMMARY,
  messages: [
    {
      id: 11,
      role: 'user',
      content: 'I want a battery-powered bluetooth temperature sensor',
      created_at: '2026-07-01T10:00:00+00:00',
    },
    {
      id: 12,
      role: 'assistant',
      content: 'Great project! I put together a parts list for a BLE temperature sensor.',
      created_at: '2026-07-01T10:00:05+00:00',
    },
  ],
}

/* ---------------------------- Search fixtures ---------------------------- */

/** Two relevant items (distance under the 0.60 cutoff, listings with
 *  product_url) plus one irrelevant item the UI must drop. */
export const SEARCH_RESULTS = {
  results: [
    {
      id: 'part-1',
      mpn: 'RES-0805-10K',
      manufacturer: 'Yageo',
      description: '10k Ohm 1% 0805 thick film chip resistor',
      category: 'Resistors',
      image_url: null,
      datasheet_url: 'https://example.com/res-0805-10k.pdf',
      distance: 0.3,
      listings: [
        {
          supplier: 'DigiKey',
          supplier_pn: 'RES-0805-10K',
          unit_price: 0.02,
          stock_qty: 5000,
          product_url: 'https://example.com/digikey/res-0805-10k',
        },
      ],
    },
    {
      id: 'part-2',
      mpn: 'ESP32-WROOM-32E',
      manufacturer: 'Espressif',
      description: 'WiFi + BLE microcontroller module',
      category: 'RF Modules',
      image_url: null,
      datasheet_url: null,
      distance: 0.45,
      listings: [
        {
          supplier: 'Mouser',
          supplier_pn: 'ESP32-WROOM-32E',
          unit_price: 3.5,
          stock_qty: 8,
          product_url: 'https://example.com/mouser/esp32-wroom-32e',
        },
      ],
    },
    {
      id: 'part-3',
      mpn: 'IRRELEVANT-PART',
      manufacturer: 'Nobody',
      description: 'Semantically unrelated to the query',
      category: 'Misc',
      distance: 0.9,
      listings: [
        {
          supplier: 'DigiKey',
          supplier_pn: 'IRRELEVANT-PART',
          unit_price: 1,
          stock_qty: 100,
          product_url: 'https://example.com/digikey/irrelevant',
        },
      ],
    },
  ],
}

/* ----------------------------- Cart seeding ------------------------------ */

export interface SeedCartItem {
  partNo: string
  name: string
  description?: string
  supplier: string
  unitPrice: number
  quantity: number
  selected: boolean
  manufacturer?: string
  productUrl?: string
  datasheetUrl?: string
  mpn?: string
}

export const CART_ITEMS: SeedCartItem[] = [
  {
    partNo: 'RES-0805-10K',
    name: 'RES-0805-10K',
    description: '10k Ohm 1% 0805 thick film chip resistor',
    supplier: 'DigiKey',
    unitPrice: 0.02,
    quantity: 10,
    selected: true,
    manufacturer: 'Yageo',
    productUrl: 'https://example.com/digikey/res-0805-10k',
    mpn: 'RES-0805-10K',
  },
  {
    partNo: 'ESP32-WROOM-32E',
    name: 'ESP32-WROOM-32E',
    description: 'WiFi + BLE microcontroller module',
    supplier: 'Mouser',
    unitPrice: 3.5,
    quantity: 1,
    selected: true,
    manufacturer: 'Espressif',
    productUrl: 'https://example.com/mouser/esp32-wroom-32e',
    mpn: 'ESP32-WROOM-32E',
  },
]

/** Seed the per-user cart before the app boots (must run before goto). */
export async function seedCart(
  page: Page,
  items: SeedCartItem[],
  userId: number = TEST_USER.id,
): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value)
    },
    [`cirqet_cart_items_${userId}`, JSON.stringify(items)] as const,
  )
}

/* ---------------------------- Builds fixtures ---------------------------- */

export const SAVED_BUILD_SUMMARY = {
  id: 1,
  public_id: 'build_e2e_1',
  name: 'Bluetooth temperature sensor',
  item_count: 2,
  has_schematic: false,
  created_at: '2026-07-01T10:10:00+00:00',
  updated_at: '2026-07-01T10:10:00+00:00',
}

export const BOM_COMPONENTS = [
  {
    type: 'ESP32 module',
    specs: { interface: 'BLE' },
    quantity: 1,
    role: 'MCU',
    reasoning: 'Handles BLE and sensor readout.',
    required: true,
  },
  {
    type: '10k resistor',
    specs: { package: '0805' },
    quantity: 2,
    role: 'Pull-up',
    reasoning: 'I2C pull-ups.',
    required: true,
  },
]

/** One sourced slot for the v2 agentic Builder's `complete` payload. */
export const V2_BOM_SLOT = {
  component_type: 'ESP32 module',
  role: 'MCU',
  required: true,
  quantity: 1,
  selected: {
    provider: 'Mouser',
    title: 'ESP32-WROOM-32E WiFi + BLE module',
    manufacturer: 'Espressif',
    manufacturer_part_number: 'ESP32-WROOM-32E',
    supplier_part_number: '356-ESP32WROOM32E',
    unit_price: 3.5,
    min_order_qty: 1,
    price_currency: 'USD',
    in_stock_quantity: 1200,
    product_url: 'https://example.com/mouser/esp32-wroom-32e',
    image_url: null,
    datasheet_url: 'https://example.com/esp32.pdf',
  },
  alternatives: [],
  selection_reason: 'Cheapest in-stock module meeting the BLE requirement.',
  auto_added: false,
  auto_added_reason: null,
}

export const V2_COMPLETE_PAYLOAD = {
  build_id: 'run_e2e_1',
  bom: [V2_BOM_SLOT],
  compatible: true,
  warnings: [],
  compatibility: { summary: 'No compatibility issues found.', issues: [] },
  session_id: 1,
}

export const FIND_PARTS_RESULT = {
  build: [
    {
      component_type: 'ESP32 module',
      specs: { interface: 'BLE' },
      required: true,
      role: 'MCU',
      quantity: 1,
      selected: {
        provider: 'Mouser',
        title: 'ESP32-WROOM-32E WiFi + BLE module',
        manufacturer: 'Espressif',
        manufacturer_part_number: 'ESP32-WROOM-32E',
        supplier_part_number: '356-ESP32WROOM32E',
        unit_price: 3.5,
        min_order_qty: 1,
        price_currency: 'USD',
        in_stock_quantity: 1200,
        product_url: 'https://example.com/mouser/esp32-wroom-32e',
        image_url: null,
        datasheet_url: 'https://example.com/esp32.pdf',
      },
      alternatives: [],
      selection_reason: 'Cheapest in-stock module meeting the BLE requirement.',
    },
  ],
  errors: [],
  compatibility: { summary: 'No compatibility issues found.', issues: [] },
}
