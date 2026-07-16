/**
 * Full user journeys — multiple features chained in a single browser session,
 * navigating between pages exactly as a real user would.
 */
import { test, expect } from '@playwright/test'
import {
  mockApi,
  loginViaForm,
  sseNamedResponse,
  GOOD_PASSWORD,
  SEARCH_RESULTS,
  V2_COMPLETE_PAYLOAD,
} from './support/mocks'

test('journey: sign up → search parts → cart → sourcing list export', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/search/keywords', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(SEARCH_RESULTS),
    }),
  )

  // 1. Land on the marketing page and follow the CTA to signup.
  await page.goto('/')
  await page.getByRole('main').getByRole('link', { name: 'Start building →' }).click()
  await expect(page).toHaveURL(/\/signup/)

  // 2. Create an account.
  await page.locator('#signup-name').fill('Journey Tester')
  await page.locator('#signup-email').fill('journey@example.com')
  await page.locator('#signup-password').fill(GOOD_PASSWORD)
  await page.locator('#signup-confirm').fill(GOOD_PASSWORD)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/explore/)

  // 3. Search the catalog and add both relevant parts to the cart.
  await page.getByLabel('Search query').fill('parts for a BLE temperature sensor')
  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByRole('button', { name: 'Add RES-0805-10K to cart' }).click()
  await page.getByRole('button', { name: 'Add ESP32-WROOM-32E to cart' }).click()
  await expect(page.locator('.app-sidebar-link-badge')).toHaveText('2')

  // 4. Review the cart and bump the resistor quantity.
  await page.getByRole('link', { name: 'Cart' }).click()
  await expect(page.locator('.cart-line')).toHaveCount(2)
  const resistorLine = page.locator('.cart-line', { hasText: 'RES-0805-10K' })
  await resistorLine.getByRole('button', { name: 'Increase quantity' }).click()
  await expect(resistorLine.locator('.cart-stepper-input')).toHaveValue('2')

  // 5. Get the sourcing list and export it.
  await page.getByRole('link', { name: 'Get sourcing list →' }).click()
  await expect(page).toHaveURL(/\/checkout/)
  await expect(page.getByRole('heading', { name: 'Your sourcing list' })).toBeVisible()
  await expect(page.locator('.sourcing-card')).toHaveCount(2)

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/^cirqet-bom-.*\.csv$/)
  const fs = await import('node:fs')
  const csv = fs.readFileSync((await download.path())!, 'utf-8')
  expect(csv).toContain('RES-0805-10K')
  expect(csv).toContain('ESP32-WROOM-32E')
})

test('journey: log in → describe project → agent sources BOM → save build', async ({ page }) => {
  await mockApi(page)

  // The v2 agent streams progress and finishes with the sourced BOM.
  await page.route('**/api/find-parts-v2', (route) =>
    route.fulfill(
      sseNamedResponse([
        ['status', { message: 'Planning components…' }],
        ['component_selected', { component_type: 'ESP32 module', mpn: 'ESP32-WROOM-32E' }],
        ['complete', V2_COMPLETE_PAYLOAD],
      ]),
    ),
  )

  // Stateful builds store: POST creates, GET lists.
  const builds: Array<Record<string, unknown>> = []
  await page.route('**/api/builds', async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as { name: string; bom_items: unknown[] }
      const created = {
        id: builds.length + 1,
        public_id: `build_e2e_${builds.length + 1}`,
        name: body.name,
        bom_items: body.bom_items,
        schematic: null,
        source_session_id: null,
        created_at: '2026-07-01T10:10:00+00:00',
        updated_at: '2026-07-01T10:10:00+00:00',
      }
      builds.push(created)
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(created),
      })
    }
    if (request.method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          builds: builds.map((b) => ({
            id: b.id,
            public_id: b.public_id,
            name: b.name,
            item_count: (b.bom_items as unknown[]).length,
            has_schematic: false,
            created_at: b.created_at,
            updated_at: b.updated_at,
          })),
        }),
      })
    }
    return route.fallback()
  })

  // 1. Log in through the form.
  await loginViaForm(page)

  // 2. Describe the project in the Builder.
  await page.getByRole('link', { name: 'Project Builder' }).click()
  await expect(page.getByRole('heading', { name: 'Project Builder' })).toBeVisible()
  await page.getByRole('button', { name: 'Hobbyist' }).click()
  await page
    .locator('#description')
    .fill('A battery-powered bluetooth temperature sensor that lasts 6 months on a CR2032')
  await page.getByRole('button', { name: 'Generate parts list →' }).click()

  // 3. The agent streams and the sourced BOM appears.
  await expect(page.getByRole('heading', { name: /Recommended parts \(1\)/ })).toBeVisible()
  await expect(page.getByText('ESP32-WROOM-32E').first()).toBeVisible()

  // 4. Save the build and confirm it shows up under Saved Builds.
  await page.getByRole('button', { name: 'Save build' }).click()
  await expect(page.getByRole('button', { name: 'Saved ✓' })).toBeVisible()

  await page.getByRole('link', { name: 'Saved Builds' }).click()
  await expect(page).toHaveURL(/\/builds/)
  // Saved builds are named from the project description (first 80 chars).
  await expect(
    page.getByText('A battery-powered bluetooth temperature sensor').first(),
  ).toBeVisible()
})
