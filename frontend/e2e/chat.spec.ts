import { test, expect } from '@playwright/test'
import {
  mockApi,
  sseResponse,
  TEST_USER,
  CHAT_SESSION_SUMMARY,
  CHAT_SESSION_FULL,
} from './support/mocks'

/** Install chat-session handlers on top of the catch-all. */
async function mockChatSessions(page: import('@playwright/test').Page) {
  await page.route('**/api/chat/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()

    if (method === 'GET' && path === '/api/chat/sessions') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessions: [CHAT_SESSION_SUMMARY], next_cursor: null }),
      })
    }
    // Session detail — the frontend may address it by id or public_id.
    if (
      method === 'GET' &&
      (path === '/api/chat/sessions/1' ||
        path === `/api/chat/sessions/${CHAT_SESSION_SUMMARY.public_id}`)
    ) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(CHAT_SESSION_FULL),
      })
    }
    if (method === 'POST' && path === '/api/chat/sessions/1/messages') {
      return route.fulfill(
        sseResponse([
          { type: 'text', delta: 'Swapping the BLE chip ' },
          { type: 'text', delta: 'for an ESP32 works great.' },
          { type: 'assistant_done' },
          {
            type: 'persisted',
            messages: [
              {
                id: 13,
                role: 'user',
                content: 'Can I use an ESP32 instead?',
                created_at: '2026-07-01T10:06:00+00:00',
              },
              {
                id: 14,
                role: 'assistant',
                content: 'Swapping the BLE chip for an ESP32 works great.',
                created_at: '2026-07-01T10:06:05+00:00',
              },
            ],
            session_updated_at: '2026-07-01T10:06:05+00:00',
            session_title: CHAT_SESSION_SUMMARY.title,
          },
        ]),
      )
    }
    if (method === 'DELETE' && path === '/api/chat/sessions/1') {
      return route.fulfill({ status: 204, body: '' })
    }
    return route.fallback()
  })
}

test.describe('My Projects chat', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await mockChatSessions(page)
  })

  test('lists conversations and shows the empty thread state', async ({ page }) => {
    await page.goto('/my-projects')

    await expect(page.getByText('All conversations')).toBeVisible()
    await expect(page.getByText(CHAT_SESSION_SUMMARY.title)).toBeVisible()
    await expect(page.getByText('No project selected')).toBeVisible()
  })

  test('opens a conversation and renders its messages', async ({ page }) => {
    await page.goto('/my-projects')
    await page.getByText(CHAT_SESSION_SUMMARY.title).click()

    await expect(
      page.getByText('I want a battery-powered bluetooth temperature sensor').first(),
    ).toBeVisible()
    await expect(
      page.getByText('Great project! I put together a parts list', { exact: false }),
    ).toBeVisible()
  })

  test('sends a message and streams the assistant reply', async ({ page }) => {
    await page.goto('/my-projects')
    await page.getByText(CHAT_SESSION_SUMMARY.title).click()
    await expect(page.getByText('Great project!', { exact: false })).toBeVisible()

    await page.locator('.chat-composer-input').fill('Can I use an ESP32 instead?')
    await page.getByRole('button', { name: 'Send' }).click()

    // Both the user's message and the streamed assistant reply appear.
    await expect(page.getByText('Can I use an ESP32 instead?').first()).toBeVisible()
    await expect(
      page.getByText('Swapping the BLE chip for an ESP32 works great.').first(),
    ).toBeVisible()
  })

  test('deletes a conversation from the sidebar', async ({ page }) => {
    await page.goto('/my-projects')
    await expect(page.getByText(CHAT_SESSION_SUMMARY.title)).toBeVisible()

    page.once('dialog', (dialog) => dialog.accept())
    // The session row is itself role=button; target the action by aria-label.
    await page.locator('button[aria-label="Delete conversation"]').click()

    await expect(page.getByText(CHAT_SESSION_SUMMARY.title)).toHaveCount(0)
    await expect(page.getByText('No conversations yet.')).toBeVisible()
  })
})
