import { test, expect } from '@playwright/test'
import { mockApi, loginViaForm, GOOD_PASSWORD, TEST_USER } from './support/mocks'

test.describe('Authentication', () => {
  test('redirects logged-out visitors from protected routes to login', async ({ page }) => {
    await mockApi(page)
    await page.goto('/explore')

    await expect(page).toHaveURL(/\/login\?return=%2Fexplore/)
    await expect(page.getByText('Welcome back')).toBeVisible()
  })

  test('logs in with email and password', async ({ page }) => {
    await mockApi(page)
    await loginViaForm(page)

    // Landed inside the app shell with the user block visible.
    await expect(page).toHaveURL(/\/explore/)
    await expect(page.getByText(TEST_USER.email)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Find exactly what you need.' })).toBeVisible()
  })

  test('shows an error on wrong credentials', async ({ page }) => {
    await mockApi(page)
    await page.goto('/login')
    await page.locator('#login-email').fill(TEST_USER.email)
    await page.locator('#login-password').fill('WrongPassword1!')
    await page.getByRole('button', { name: 'Sign in' }).click()

    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page).toHaveURL(/\/login/)
  })

  test('signs up a new account', async ({ page }) => {
    await mockApi(page)
    await page.goto('/signup')
    await page.locator('#signup-name').fill('New Builder')
    await page.locator('#signup-email').fill('new@example.com')
    await page.locator('#signup-password').fill(GOOD_PASSWORD)
    await page.locator('#signup-confirm').fill(GOOD_PASSWORD)
    await page.getByRole('button', { name: 'Create account' }).click()

    await expect(page).toHaveURL(/\/explore/)
    await expect(page.getByText('new@example.com')).toBeVisible()
  })

  test('rejects a weak password client-side', async ({ page }) => {
    await mockApi(page)
    await page.goto('/signup')
    await page.locator('#signup-name').fill('New Builder')
    await page.locator('#signup-email').fill('new@example.com')
    await page.locator('#signup-password').fill('short')
    await page.locator('#signup-confirm').fill('short')
    await page.getByRole('button', { name: 'Create account' }).click()

    await expect(page.getByRole('alert')).toContainText('at least 12 characters')
    await expect(page).toHaveURL(/\/signup/)
  })

  test('signs out from the sidebar', async ({ page }) => {
    await mockApi(page, { user: TEST_USER })
    await page.goto('/explore')
    await expect(page.getByText(TEST_USER.email)).toBeVisible()

    await page.getByRole('button', { name: 'Sign Out' }).click()

    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('.pcb-hero-title')).toBeVisible()
  })
})
