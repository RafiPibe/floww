// Captures the screenshots for the How to play guide (src/table/HowToPlay.tsx) from the dev fixture tables.
// Start the fixture build first (FLOWW_FIXTURES=1 npx vite --port 5179), then:
//   node scripts/howto-shots.mjs [base url, default http://localhost:5179]
// Each shot is a JPEG in src/howto/, named after its step. Run it again after the table's look changes.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const base = process.argv[2] ?? 'http://localhost:5179';
const out = fileURLToPath(new URL('../src/howto/', import.meta.url));
mkdirSync(out, { recursive: true });

// name, fixture query, element to capture (null: the whole window)
const SHOTS = [
  ['table', 'view=six', '.fl-arena'],
  ['goal', 'view=mid', '.fl-area--goal'],
  ['turn', 'view=mid', '.fl-status'],
  ['hand', 'view=mid', 'section.fl-hand'],
  ['zoom', 'view=mid&zoom=a-fair-trade', '.fl-zoom__box'],
  ['rules', 'view=mid', '.fl-area--rules'],
  ['action', 'view=mid&action', null],
  ['creepers', 'view=mid', '.fl-inplay'],
  ['end', 'view=mid&end', '.fl-arena'],
  ['win', 'screen=end', null],
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce' });
for (const [name, query, selector] of SHOTS) {
  await page.goto(`${base}/__fixture?${query}`);
  await page.waitForSelector('body[data-fixture-ready]');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  const path = `${out}${name}.jpg`;
  if (selector) await page.locator(selector).first().screenshot({ path, type: 'jpeg', quality: 82 });
  else await page.screenshot({ path, type: 'jpeg', quality: 82 });
  console.log(`${name}: ${path}`);
}
await browser.close();
