import { expect, seedTraffic, signedIn as test } from './fixtures'

const tile = (page: import('@playwright/test').Page, name: string) => page.getByRole('group', { name, exact: true })

test('shows an empty router as such', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('No requests yet')).toBeVisible()
})

test('sums up requests, errors and who answered', async ({ page, router }) => {
  await seedTraffic(router)
  await page.goto('/')

  await expect(tile(page, 'Requests')).toContainText('6')
  await expect(tile(page, 'Error rate')).toContainText('50%')
  const answered = page.getByRole('row').filter({ hasText: 'smart' })
  await expect(answered).toContainText('steady')
  await expect(page.getByRole('row').filter({ hasText: 'broken' }).first()).toContainText('0%')
})

test('leads to the model and provider screens from the menu', async ({ page, router }) => {
  await seedTraffic(router)
  await page.goto('/')
  const menu = page.getByRole('navigation', { name: 'Main' })

  await menu.getByRole('link', { name: 'Models' }).click()
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  await menu.getByRole('link', { name: 'Providers' }).click()
  await expect(page.getByRole('heading', { name: 'Providers' })).toBeVisible()
})

test('compares models and narrows them to one provider', async ({ page, router }) => {
  await seedTraffic(router)
  await page.goto('/insights/models')
  const table = page.getByRole('table').first()

  await expect(table.getByRole('row').filter({ hasText: 'broken' })).toContainText('100%')
  await expect(table.getByRole('row').filter({ hasText: 'steady' })).toContainText('0%')

  await page.getByRole('combobox', { name: 'Filter by provider' }).click()
  await page.getByRole('option', { name: 'alpha' }).click()
  await expect(page).toHaveURL(/provider=alpha/)
  await expect(table.getByRole('row').filter({ hasText: 'steady' })).toHaveCount(0)
  await expect(tile(page, 'Requests')).toContainText('3')

  await table.getByRole('link', { name: /broken/ }).click()
  await expect(page).toHaveURL(/requests\?.*model=broken/)
  await expect(page.getByRole('combobox', { name: 'Filter by model' })).toHaveText('broken')
})

test('judges each provider across its models', async ({ page, router }) => {
  await seedTraffic(router)
  await page.goto('/insights/providers')

  const alpha = page.getByRole('region', { name: 'alpha' })
  await expect(alpha).toContainText('2 models')
  await expect(alpha).toContainText('2 provider errors, 1 rate limited')
  await expect(alpha).toContainText('100%')
  await expect(page.getByRole('region', { name: 'beta' })).toContainText('No failures')

  await alpha.getByRole('link', { name: 'Its requests' }).click()
  await expect(page.getByRole('combobox', { name: 'Filter by provider' })).toHaveText('alpha')
})
