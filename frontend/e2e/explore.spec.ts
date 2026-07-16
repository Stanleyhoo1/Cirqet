import { test, expect } from '@playwright/test'
import { mockApi, TEST_USER, SEARCH_RESULTS } from './support/mocks'

test.describe('Explore search', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
  })

  test('shows the catalog landing state', async ({ page }) => {
    await page.goto('/explore')
    await expect(page.getByRole('heading', { name: 'Find exactly what you need.' })).toBeVisible()
    await expect(page.getByLabel('Search query')).toBeVisible()
  })

  test('searches and renders result cards, dropping irrelevant items', async ({ page }) => {
    await page.route('**/api/search/keywords', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(SEARCH_RESULTS),
      }),
    )

    await page.goto('/explore')
    await page.getByLabel('Search query').fill('10k resistor')
    await page.getByRole('button', { name: 'Search' }).click()

    // The two relevant items render as cards.
    await expect(page.getByText('RES-0805-10K').first()).toBeVisible()
    await expect(page.getByText('ESP32-WROOM-32E').first()).toBeVisible()
    // Card details: price and supplier come from the listing.
    await expect(page.locator('.search-result-price').first()).toHaveText('$0.02')
    await expect(page.locator('.search-result-supplier').first()).toContainText('DigiKey')
    // Item with distance >= 0.60 is dropped entirely.
    await expect(page.getByText('IRRELEVANT-PART')).toHaveCount(0)
    await expect(page.getByText(/2 results/)).toBeVisible()
  })

  test('shows the empty state when nothing relevant matches', async ({ page }) => {
    await page.route('**/api/search/keywords', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ results: [] }),
      }),
    )

    await page.goto('/explore')
    await page.getByLabel('Search query').fill('airpods pro')
    await page.getByRole('button', { name: 'Search' }).click()

    await expect(page.getByText('No relevant parts found')).toBeVisible()
  })

  test('surfaces a search error', async ({ page }) => {
    await page.route('**/api/search/keywords', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Search backend unavailable' }),
      }),
    )

    await page.goto('/explore')
    await page.getByLabel('Search query').fill('anything')
    await page.getByRole('button', { name: 'Search' }).click()

    await expect(page.locator('.search-error-banner')).toBeVisible()
  })

  test('opens the component detail modal from a card', async ({ page }) => {
    await page.route('**/api/search/keywords', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(SEARCH_RESULTS),
      }),
    )

    await page.goto('/explore')
    await page.getByLabel('Search query').fill('10k resistor')
    await page.getByRole('button', { name: 'Search' }).click()

    await page.locator('.search-result-card', { hasText: 'RES-0805-10K' }).first().click()
    const modal = page.getByRole('dialog')
    await expect(modal).toBeVisible()
    await expect(modal.getByText('RES-0805-10K').first()).toBeVisible()
    await modal.getByRole('button', { name: 'Close' }).click()
    await expect(modal).toHaveCount(0)
  })
})
