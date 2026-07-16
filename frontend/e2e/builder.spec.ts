import { test, expect } from '@playwright/test'
import { mockApi, sseNamedResponse, TEST_USER, V2_COMPLETE_PAYLOAD } from './support/mocks'

const DESCRIPTION =
  'A battery-powered bluetooth temperature sensor that lasts 6 months on a CR2032'

/** The Builder runs the v2 agentic flow (VITE_USE_BOM_AGENT_V2=true is pinned
 *  in playwright.config.ts): POST /api/find-parts-v2 streams named SSE frames
 *  and finishes with a `complete` payload. */
async function mockAgentRun(page: import('@playwright/test').Page) {
  await page.route('**/api/find-parts-v2', (route) =>
    route.fulfill(
      sseNamedResponse([
        ['status', { message: 'Planning components…' }],
        ['status', { message: 'Sourcing ESP32 module across suppliers…' }],
        ['complete', V2_COMPLETE_PAYLOAD],
      ]),
    ),
  )
}

/** Skill-pick buttons include their description in the accessible name, so
 *  match on substring rather than exact. */
function skillPick(page: import('@playwright/test').Page, name: string) {
  return page.getByRole('button', { name })
}

async function fillBuilderForm(page: import('@playwright/test').Page) {
  await skillPick(page, 'Engineer').click()
  await page.locator('#description').fill(DESCRIPTION)
}

test.describe('Project Builder', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
  })

  test('validates the form before submitting', async ({ page }) => {
    await page.goto('/build')
    await expect(page.getByRole('heading', { name: 'Project Builder' })).toBeVisible()

    // No skill selected.
    await page.locator('#description').fill(DESCRIPTION)
    await page.getByRole('button', { name: 'Generate parts list →' }).click()
    await expect(page.getByRole('alert')).toContainText('Pick your skill level')

    // Skill picked but description too short.
    await skillPick(page, 'Engineer').click()
    await page.locator('#description').fill('too short')
    await page.getByRole('button', { name: 'Generate parts list →' }).click()
    await expect(page.getByRole('alert')).toContainText('at least 20 characters')
  })

  test('streams the agent run and renders the sourced BOM', async ({ page }) => {
    await mockAgentRun(page)
    await page.goto('/build')
    await fillBuilderForm(page)
    await page.getByRole('button', { name: 'Generate parts list →' }).click()

    await expect(page.getByRole('heading', { name: /Recommended parts \(1\)/ })).toBeVisible()
    await expect(page.getByText('ESP32-WROOM-32E').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save build' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download CSV' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add all to cart' })).toBeVisible()
  })

  test('adds a sourced part to the cart', async ({ page }) => {
    await mockAgentRun(page)
    await page.goto('/build')
    await fillBuilderForm(page)
    await page.getByRole('button', { name: 'Generate parts list →' }).click()
    await expect(page.getByRole('heading', { name: /Recommended parts \(1\)/ })).toBeVisible()

    await page.getByRole('button', { name: 'Add to cart' }).click()
    await expect(page.getByRole('button', { name: 'Added ✓' })).toBeVisible()
    await expect(page.locator('.app-sidebar-link-badge')).toHaveText('1')
  })

  test('surfaces an agent error', async ({ page }) => {
    await page.route('**/api/find-parts-v2', (route) =>
      route.fulfill(
        sseNamedResponse([
          ['status', { message: 'Planning components…' }],
          ['error', { message: 'The build service is unavailable.' }],
        ]),
      ),
    )

    await page.goto('/build')
    await fillBuilderForm(page)
    await page.getByRole('button', { name: 'Generate parts list →' }).click()

    await expect(page.getByRole('heading', { name: 'Build failed' })).toBeVisible()
  })
})
