import { test, expect } from '@playwright/test'
import { mockApi } from './support/mocks'

test.describe('Contact form', () => {
  test('sends a message', async ({ page }) => {
    await mockApi(page)
    await page.route('**/api/contact', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      }),
    )

    await page.goto('/contact')
    await expect(page.getByRole('heading', { name: 'Get in touch' })).toBeVisible()

    await page.locator('#contact-email').fill('someone@example.com')
    await page
      .locator('#contact-message')
      .fill('Could you add Digi-Key Japan as a supplier? It would help a lot.')
    await page.getByRole('button', { name: 'Send message →' }).click()

    await expect(page.getByText('Message sent.')).toBeVisible()
  })

  test('shows the rate-limit message on 429', async ({ page }) => {
    await mockApi(page)
    await page.route('**/api/contact', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Too many messages' }),
      }),
    )

    await page.goto('/contact')
    await page
      .locator('#contact-message')
      .fill('This is another message that should get rate limited by the backend.')
    await page.getByRole('button', { name: 'Send message →' }).click()

    await expect(page.getByRole('alert')).toContainText('Give it an hour')
  })
})
