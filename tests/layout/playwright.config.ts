// Layout checks in a real browser against a production build with the fixture tables (FLOWW_FIXTURES=1,
// served by vite preview). Run with `npm run layout`. FLOWW_CHROME may name a Chrome to use instead of
// Playwright's own Chromium (for example /usr/bin/google-chrome); FLOWW_SHOTS names the folder for the
// screenshots (default test-results/layout).
import { defineConfig } from '@playwright/test';

const PORT = 4178;

export default defineConfig({
  testDir: '.',
  testMatch: 'layout.spec.ts',
  outputDir: '../../test-results/layout-output',
  timeout: 60_000,
  workers: 2,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    launchOptions: {
      executablePath: process.env.FLOWW_CHROME || undefined,
      args: process.env.FLOWW_CHROME ? ['--no-sandbox'] : [],
    },
  },
  webServer: {
    command: `FLOWW_FIXTURES=1 npx vite build && npx vite preview --outDir dist-fixtures --port ${PORT} --strictPort`,
    cwd: '../..',
    url: `http://localhost:${PORT}/__fixture`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
