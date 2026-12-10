import { defineConfig } from '@playwright/test'

// The router under test runs inside the test process; keep its log out of the report.
process.env.LOG_LEVEL ??= 'silent'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'list' : [['list'], ['html', { open: 'never' }]],
  use: {
    // The installed Chrome, so that there is no browser to download.
    // `E2E_CHANNEL=chromium` uses Playwright's own, after `pnpm exec playwright install chromium`.
    channel: process.env.E2E_CHANNEL ?? 'chrome',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
})
