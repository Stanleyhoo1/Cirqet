import { test, expect } from '@playwright/test'
import { mockApi } from './support/mocks'

test.describe('Landing page', () => {
  test('renders the hero and links to signup', async ({ page }) => {
    await mockApi(page)
    await page.goto('/')

    await expect(page.locator('.pcb-hero-title')).toContainText('Describe the circuit.')
    const heroCta = page.getByRole('main').getByRole('link', { name: 'Start building →' })
    await expect(heroCta).toBeVisible()

    await heroCta.click()
    await expect(page).toHaveURL(/\/signup/)
    await expect(page.getByText('Create your account')).toBeVisible()
  })

  test('unknown routes fall back to the landing page', async ({ page }) => {
    await mockApi(page)
    await page.goto('/this-route-does-not-exist')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('.pcb-hero-title')).toBeVisible()
  })
})
