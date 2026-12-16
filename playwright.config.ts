import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // WebGL maps and lazy chunks on a cold dev server can exceed the 5 s default
  // when several workers start at once; assertions still fail on wrong states.
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  outputDir:
    './.superpowers/sdd/2026-09-26-fireops-map-first-mvp/playwright-results',
  use: { baseURL: 'http://127.0.0.1:4173', trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: [
    {
      command: 'pnpm dev --host 127.0.0.1 --port 4173 --strictPort',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
});
