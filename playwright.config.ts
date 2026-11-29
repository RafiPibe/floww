// The end-to-end test (tests/e2e): three players in three browser contexts play a game against the live
// Supabase project. Run with `npm run e2e`; see docs/frontend.md, "End-to-end test". The layout checks have
// their own config in tests/layout (port 4178); this one serves a normal production build on port 4180.
// The Supabase URL and publishable key default to the public values in docs/backend.md, so no .env file is
// needed; VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY override them. FLOWW_CHROME may name a Chrome
// to use instead of Playwright's own Chromium.
import { defineConfig } from '@playwright/test';

const PORT = 4180;
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://qwkosdxnppljktjxxpfl.supabase.co';
const SUPABASE_KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_W2vGXzb33zrbITWtevgaQw_RRhh1Vil';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '*.spec.ts',
  outputDir: 'test-results/e2e',
  // Realtime and cold Edge Functions are slow at times; one game takes a few minutes.
  timeout: 6 * 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  // Every run uses 3 anonymous sign-ins (the free plan allows 30 per hour per IP), so no retries.
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: process.env.FLOWW_CHROME || undefined,
      args: process.env.FLOWW_CHROME ? ['--no-sandbox'] : [],
    },
  },
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      VITE_SUPABASE_URL: SUPABASE_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: SUPABASE_KEY,
    },
  },
});
