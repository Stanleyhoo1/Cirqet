import { test, expect } from '@playwright/test'
import { mockApi, TEST_USER } from './support/mocks'

test.describe('Promo code redemption', () => {
  test('redeems a valid code while logged in', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await page.route('**/api/codes/redeem', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          tier: 'pro',
          expires_at: '2026-08-15T00:00:00+00:00',
          message: 'Pro access activated for 30 days.',
        }),
      }),
    )

    await page.goto('/redeem')
    await page.locator('#redeem-code').fill('abcd-efgh-ijkl')
    // Input force-uppercases.
    await expect(page.locator('#redeem-code')).toHaveValue('ABCD-EFGH-IJKL')
    await page.getByRole('button', { name: 'Activate', exact: true }).click()

    await expect(page.getByRole('status')).toContainText('Pro access activated')
    // Auto-redirects into the app after ~2s.
    await expect(page).toHaveURL(/\/explore/, { timeout: 10_000 })
  })

  test('shows the backend error for an invalid code', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await page.route('**/api/codes/redeem', (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Invalid code' }),
      }),
    )

    await page.goto('/redeem')
    await page.locator('#redeem-code').fill('NOPE-NOPE-NOPE')
    await page.getByRole('button', { name: 'Activate', exact: true }).click()

    await expect(page.getByRole('alert')).toContainText(/invalid code/i)
  })

  test('logged-out redemption stashes the code and goes to signup', async ({ page }) => {
    await mockApi(page)
    await page.goto('/redeem')
    await page.locator('#redeem-code').fill('ABCD-EFGH-IJKL')
    await page.getByRole('button', { name: 'Continue' }).click()

    await expect(page).toHaveURL(/\/signup/)
    const stashed = await page.evaluate(() =>
      window.sessionStorage.getItem('pending_redeem_code'),
    )
    expect(stashed).toBe('ABCD-EFGH-IJKL')
  })
})
