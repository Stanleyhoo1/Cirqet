import { test, expect } from '@playwright/test'
import { mockApi, seedCart, TEST_USER, SEARCH_RESULTS, CART_ITEMS } from './support/mocks'

test.describe('Cart', () => {
  test('shows the empty state', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await page.goto('/cart')
    await expect(page.getByText('Your cart is empty')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Browse parts' })).toBeVisible()
  })

  test('adds a part from Explore and updates the sidebar badge', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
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

    await page.getByRole('button', { name: 'Add RES-0805-10K to cart' }).click()
    await expect(page.getByRole('button', { name: 'RES-0805-10K added to cart' })).toBeVisible()
    await expect(page.locator('.app-sidebar-link-badge')).toHaveText('1')

    // Cart page shows the line item.
    await page.getByRole('link', { name: 'Cart' }).click()
    await expect(page).toHaveURL(/\/cart/)
    await expect(page.locator('.cart-line', { hasText: 'RES-0805-10K' })).toBeVisible()
  })

  test('adjusts quantity, removes items, and clears', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await seedCart(page, CART_ITEMS)
    await page.goto('/cart')

    const esp32Line = page.locator('.cart-line', { hasText: 'ESP32-WROOM-32E' })
    await expect(esp32Line).toBeVisible()

    // Increment quantity: 1 -> 2 doubles the line total.
    await expect(esp32Line.locator('.cart-line-total')).toContainText('3.50')
    await esp32Line.getByRole('button', { name: 'Increase quantity' }).click()
    await expect(esp32Line.locator('.cart-stepper-input')).toHaveValue('2')
    await expect(esp32Line.locator('.cart-line-total')).toContainText('7.00')

    // Remove one line. (CSS selector: the cart row is itself role=button and
    // would trip strict mode on an accessible-name match.)
    await page.locator('button[aria-label="Remove RES-0805-10K"]').click()
    await expect(page.locator('.cart-line')).toHaveCount(1)

    // Clear the cart entirely.
    await page.getByRole('button', { name: 'Clear cart' }).click()
    await expect(page.getByText('Your cart is empty')).toBeVisible()
  })

  test('cart persists across a reload for the same user', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await seedCart(page, CART_ITEMS)
    await page.goto('/cart')
    await expect(page.locator('.cart-line')).toHaveCount(2)

    await page.reload()
    await expect(page.locator('.cart-line')).toHaveCount(2)
  })
})
