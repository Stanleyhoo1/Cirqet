import { test, expect } from '@playwright/test'
import { mockApi, seedCart, TEST_USER, CART_ITEMS } from './support/mocks'

test.describe('Checkout (sourcing list)', () => {
  test('shows the empty state when nothing is selected', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await seedCart(
      page,
      CART_ITEMS.map((it) => ({ ...it, selected: false })),
    )
    await page.goto('/checkout')

    await expect(page.getByText('Nothing selected')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to cart' })).toBeVisible()
  })

  test('renders the sourcing list with buy links', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await seedCart(page, CART_ITEMS)
    await page.goto('/checkout')

    await expect(page.getByRole('heading', { name: 'Your sourcing list' })).toBeVisible()
    await expect(page.locator('.sourcing-card')).toHaveCount(2)

    const buyLink = page.getByRole('link', { name: 'Buy on Mouser ↗' })
    await expect(buyLink).toBeVisible()
    await expect(buyLink).toHaveAttribute('href', 'https://example.com/mouser/esp32-wroom-32e')
  })

  test('exports the sourcing list as CSV', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await seedCart(page, CART_ITEMS)
    await page.goto('/checkout')

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export CSV' }).click()
    const download = await downloadPromise

    expect(download.suggestedFilename()).toMatch(/^cirqet-bom-.*\.csv$/)
    const path = await download.path()
    const fs = await import('node:fs')
    const csv = fs.readFileSync(path!, 'utf-8')
    expect(csv).toContain('RES-0805-10K')
    expect(csv).toContain('ESP32-WROOM-32E')
  })

  test('exports JSON and Markdown too', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await seedCart(page, CART_ITEMS)
    await page.goto('/checkout')

    let downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export JSON' }).click()
    expect((await downloadPromise).suggestedFilename()).toMatch(/\.json$/)

    downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export Markdown' }).click()
    expect((await downloadPromise).suggestedFilename()).toMatch(/\.md$/)
  })
})
