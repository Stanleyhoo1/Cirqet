import { test, expect } from '@playwright/test'
import { mockApi, TEST_USER, SAVED_BUILD_SUMMARY } from './support/mocks'

test.describe('Saved builds', () => {
  test('shows the empty state', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await page.route('**/api/builds', (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ builds: [] }),
      })
    })

    await page.goto('/builds')
    await expect(page.getByText('No saved builds yet')).toBeVisible()
  })

  test('lists saved builds and deletes one', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    let builds = [SAVED_BUILD_SUMMARY]
    await page.route('**/api/builds*', (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ builds }),
      })
    })
    await page.route(`**/api/builds/${SAVED_BUILD_SUMMARY.id}`, (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback()
      builds = []
      return route.fulfill({ status: 204, body: '' })
    })

    await page.goto('/builds')
    await expect(page.getByText(SAVED_BUILD_SUMMARY.name)).toBeVisible()
    await expect(page.getByText(/2 parts/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Open' })).toBeVisible()

    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByText(SAVED_BUILD_SUMMARY.name)).toHaveCount(0)
  })

  test('downloads a build as CSV', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await page.route('**/api/builds', (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ builds: [SAVED_BUILD_SUMMARY] }),
      })
    })
    await page.route(`**/api/builds/${SAVED_BUILD_SUMMARY.id}/export.csv`, (route) =>
      route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': 'attachment; filename="bluetooth-temperature-sensor.csv"',
        },
        body: 'component_type,quantity,mpn\nESP32 module,1,ESP32-WROOM-32E\n',
      }),
    )

    await page.goto('/builds')
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download CSV' }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/\.csv$/)
  })
})
