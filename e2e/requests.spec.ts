import type { Page } from '@playwright/test'
import { expect, seedTraffic, signedIn as test } from './fixtures'

/** Rows of the list, without its header. */
const rows = (page: Page) =>
  page
    .getByRole('table')
    .getByRole('row')
    .filter({ has: page.getByRole('cell') })

async function choose(page: Page, filter: string, option: string | RegExp) {
  await page.getByRole('combobox', { name: filter }).click()
  await page.getByRole('option', { name: option }).click()
}

test('filters by provider, model and status together', async ({ page, router }) => {
  await seedTraffic(router)
  await page.goto('/requests')
  await expect(rows(page)).toHaveCount(6)

  await choose(page, 'Filter by provider', 'alpha')
  await expect(rows(page)).toHaveCount(3)

  // Only the chosen provider's models are offered.
  await page.getByRole('combobox', { name: 'Filter by model' }).click()
  await expect(page.getByRole('option')).toHaveText(['All models', 'broken', 'limited'])
  await page.getByRole('option', { name: 'broken' }).click()
  await expect(rows(page)).toHaveCount(2)

  await choose(page, 'Filter by status', 'Succeeded')
  await expect(page.getByText('No requests match.')).toBeVisible()

  await choose(page, 'Filter by status', 'All statuses')
  await choose(page, 'Filter by provider', 'All providers')
  await expect(rows(page)).toHaveCount(6)
})

test('keeps the filters when the page is reloaded', async ({ page, router }) => {
  await seedTraffic(router)
  await page.goto('/requests')
  await choose(page, 'Filter by model', 'steady')
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Filter by model' })).toHaveText('steady')
  await expect(rows(page)).toHaveCount(3)
})
