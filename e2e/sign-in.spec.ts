import { expect, KEY, test } from './fixtures'

test('asks for the gateway key and refuses a wrong one', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Gateway key').fill('not-the-key')
  await page.getByRole('button', { name: 'Open dashboard' }).click()
  await expect(page.getByRole('alert')).toHaveText('That key was not accepted.')

  await page.getByLabel('Gateway key').fill(KEY)
  await page.getByRole('button', { name: 'Open dashboard' }).click()
  await expect(page.getByRole('heading', { name: 'Insights' })).toBeVisible()
})
