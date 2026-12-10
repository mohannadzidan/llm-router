import { expect, signedIn as test } from './fixtures'

test('adds a policy to a provider and keeps it', async ({ page }) => {
  await page.goto('/configuration')
  await page.getByRole('button', { name: 'Edit provider alpha' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Add a policy' }).click()
  await page.getByRole('option', { name: /context limit/i }).click()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  await page.reload()
  await page.getByRole('button', { name: 'Edit provider alpha' }).click()
  await expect(page.getByRole('dialog')).toContainText(/context limit/i)
})
