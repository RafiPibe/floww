// The table at each screen size with a large game (6 players, 11 New Rules, 16 cards in hand) and with
// prompts and a card zoom open: no text crosses other text or runs out of its card, nothing covers text,
// every button is at least 44 px tall, and the page never scrolls sideways. Screenshots are saved for a look.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { layoutIssues, type LayoutOptions } from './measure.ts';

const SHOTS = resolve(process.env.FLOWW_SHOTS ?? 'test-results/layout');
mkdirSync(SHOTS, { recursive: true });

const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'wide', width: 1920, height: 1080 },
  { name: 'tablet', width: 1024, height: 768 },
  { name: 'phone', width: 700, height: 390 },
] as const;

interface Case {
  name: string;
  query: string;
  /** Limit the check to an open dialog or panel, which covers the table on purpose. */
  root?: string;
  sizes?: Array<(typeof SIZES)[number]['name']>;
}

const CASES: Case[] = [
  { name: 'big', query: 'view=big' },
  { name: 'six', query: 'view=six' },
  { name: 'eight', query: 'view=eight' },
  { name: 'action', query: 'view=eight&action', root: '.fl-action' },
  { name: 'howto', query: 'view=mid&help=8', root: '.fl-howto__box' },
  { name: 'big-closed', query: 'view=big&others=closed', sizes: ['tablet', 'phone'] },
  { name: 'big-log', query: 'view=big&log=open', sizes: ['tablet'] },
  { name: 'big-log-panel', query: 'view=big&log=open', root: '.fl-log-pop', sizes: ['phone'] },
  { name: 'mid', query: 'view=mid' },
  { name: 'start', query: 'view=start' },
  { name: 'waiting', query: 'view=mid&waiting' },
  { name: 'assign', query: 'view=big&prompt=assign', root: '.fl-prompt__box' },
  { name: 'cards', query: 'view=big&prompt=cards', root: '.fl-prompt__box' },
  { name: 'zoom-keeper', query: 'view=mid&zoom=k-lute', root: '.fl-zoom__box' },
  { name: 'zoom-rule', query: 'view=big&zoom=r-lean-winter', root: '.fl-zoom__box' },
  { name: 'home', query: 'screen=home' },
  { name: 'home-howto', query: 'screen=home&help', root: '.fl-howto__box' },
  { name: 'lobby', query: 'screen=lobby' },
  { name: 'end', query: 'screen=end' },
];

async function open(page: Page, query: string) {
  await page.goto(`/__fixture?${query}`);
  await page.waitForSelector('body[data-fixture-ready]');
  // Fonts from Google may not load offline; the check then runs on the fallback serif.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // Let the assign prompt's second click and any entry animation finish.
  await page.waitForTimeout(700);
}

for (const size of SIZES) {
  for (const c of CASES) {
    if (c.sizes && !c.sizes.includes(size.name)) continue;
    test(`${c.name} at ${size.width} x ${size.height}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await open(page, c.query);
      await page.screenshot({ path: `${SHOTS}/${c.name}-${size.width}x${size.height}.png` });
      if (c.name === 'big') await page.screenshot({ path: `${SHOTS}/${c.name}-${size.width}x${size.height}-full.png`, fullPage: true });
      const opts: LayoutOptions = c.root ? { root: c.root } : {};
      expect(await layoutIssues(page, opts)).toEqual([]);
    });
  }
}

test('a usual 6-player game fits 1280 x 800, with the other players seated left, top and right', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, 'view=six');
  const seats = await page.evaluate(() => ['left', 'top', 'right'].map((s) => document.querySelectorAll(`.fl-seat--${s} .fl-opponent`).length));
  expect(seats).toEqual([1, 3, 1]);
  const size = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth }));
  expect(size).toEqual({ h: 800, w: 1280 });
});

test('an 8-player game fits 1280 x 800, with two players on each side and three along the top', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, 'view=eight');
  const seats = await page.evaluate(() => ['left', 'top', 'right'].map((s) => document.querySelectorAll(`.fl-seat--${s} .fl-opponent`).length));
  expect(seats).toEqual([2, 3, 2]);
  const size = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth }));
  expect(size).toEqual({ h: 800, w: 1280 });
});

test('the rotate notice is only at the table', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'screen=home');
  await expect(page.getByTestId('rotate-notice')).toHaveCount(0);
  await open(page, 'screen=lobby');
  await expect(page.getByTestId('rotate-notice')).toHaveCount(0);
});

test('a portrait phone shows the sideways notice, readable, over the table', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'view=big');
  await page.screenshot({ path: `${SHOTS}/portrait-390x844.png` });
  await page.screenshot({ path: `${SHOTS}/portrait-390x844-full.png`, fullPage: true });
  const notice = page.getByTestId('rotate-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Turn your phone sideways');
  expect(await layoutIssues(page, { root: '.fl-rotate' })).toEqual([]);
  // The table under it is still there to read.
  await expect(page.getByRole('heading', { name: 'Floww', level: 1 })).toBeVisible();
});

test('no notice on a landscape phone', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 390 });
  await open(page, 'view=big');
  await expect(page.getByTestId('rotate-notice')).toHaveCount(0);
});

test('keyboard focus is visible on the table', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, 'view=big');
  // Tab through the first stops and check each focused control draws an outline at least 2 px wide.
  const missing: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const res = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const ring = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2;
      return { ring, what: `${el.tagName.toLowerCase()}.${el.className} ${el.getAttribute('aria-label') ?? el.textContent?.slice(0, 30) ?? ''}` };
    });
    if (res && !res.ring) missing.push(res.what);
  }
  await page.screenshot({ path: `${SHOTS}/focus-1280x800.png` });
  expect(missing).toEqual([]);
});
