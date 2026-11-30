// Three players play a real game against the live Supabase project, each in a browser context of its own
// (so each is a separate anonymous user). Ana creates a room, Ben and Cara join by its code, Ana starts.
// Then the loop below plays: every step it finds the page that has an open prompt or whose turn it is,
// makes the first valid move there, and waits for that page's view to move on. On the way Ben reloads and
// must come back to the same table, Cara leaves and the others must see her gone, and at the end everyone
// leaves so no room stays live. Run with `npm run e2e` (see docs/frontend.md, "End-to-end test").
import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { layoutIssues } from '../layout/measure.ts';
import { countStall, pickActor, turnKey, type Snap } from './choose.ts';
import { act, hand, leaveRoom, liveTable, noticeText, prepare, readSnap, settle, waitForMove } from './table.ts';

/** Turn changes to play in all. Ben reloads after the first mark, Cara leaves after the second. */
const RELOAD_AT = 3;
const LEAVE_AT = 6;
const TURNS = 10;
/** How long one move may take to show in the mover's view (a cold function can take a few seconds). */
const MOVE_MS = 20_000;
/** How long nobody may be able to move before the test gives up. */
const IDLE_MS = 45_000;
/** After this long without a move, a page that shows an older version may move too. */
const BEHIND_MS = 8_000;
/** Moves in a row that change nothing before the test gives up. */
const MAX_STALLS = 6;
/** Rematches allowed when a game ends before the reload or the leave has been tried. */
const MAX_REMATCHES = 3;

interface Player {
  name: string;
  context: BrowserContext;
  page: Page;
  console: string[];
  /** True once the player has left the room. */
  gone: boolean;
}

interface Progress {
  turns: number;
  last: { game: string; player: string } | null;
  moves: string[];
  rematches: number;
}

async function newPlayer(browser: Browser, name: string, info: TestInfo): Promise<Player> {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    viewport: { width: 1280, height: 800 },
    // No card flights or win rise: the End screen comes at once and nothing moves under a click.
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const lines: string[] = [];
  const stamp = () => new Date().toISOString().slice(11, 23);
  page.on('console', (m) => lines.push(`${stamp()} [${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => lines.push(`${stamp()} [pageerror] ${e.message}`));
  page.on('requestfailed', (r) => lines.push(`${stamp()} [requestfailed] ${r.method()} ${r.url()} ${r.failure()?.errorText ?? ''}`));
  return { name, context, page, console: lines, gone: false };
}

function describe(players: Player[], snaps: Array<Snap | null>): string {
  return players
    .map((p, i) => {
      const s = snaps[i];
      if (!s) return `${p.name}: unreadable`;
      const bits = [s.screen, `v${s.version}`, s.myTurn ? 'my turn' : 'not my turn', s.prompt ? `prompt ${s.prompt}` : null,
        s.busy ? 'busy' : null, `playable ${s.playable}`, s.endTurn ? 'end turn on' : null, s.random ? 'random on' : null,
        s.notice ? `notice "${s.notice}"` : null];
      return `${p.name}: ${bits.filter(Boolean).join(', ')}`;
    })
    .join('; ');
}

/**
 * Plays until `goal` turn changes in all, or until a page shows the End screen. Returns which happened.
 */
async function play(all: Player[], progress: Progress, goal: number): Promise<'turns' | 'ended'> {
  const players = all.filter((p) => !p.gone);
  let stalls = 0;
  let lastProgress = Date.now();
  for (;;) {
    const snaps = await Promise.all(players.map((p) => readSnap(p.page)));
    const key = turnKey(snaps);
    if (key) {
      if (progress.last && progress.last.game === key.game && progress.last.player !== key.player) progress.turns += 1;
      progress.last = key;
    }
    if (snaps.some((s) => s?.screen === 'end')) return 'ended';
    if (progress.turns >= goal) return 'turns';

    const idle = Date.now() - lastProgress;
    const pick = pickActor(snaps, idle > BEHIND_MS);
    if (!pick) {
      if (idle > IDLE_MS) throw new Error(`Nobody could move for ${IDLE_MS / 1000} s. ${describe(players, snaps)}`);
      await players[0]!.page.waitForTimeout(200);
      continue;
    }
    const mover = players[pick.index]!;
    const before = snaps[pick.index]!.version;
    // The page may change between the read above and a click (a prompt just closed, the hand just emptied,
    // a button just went off), so a failed click counts as a stall and the loop reads the pages again.
    let line: string;
    let moved = false;
    try {
      await prepare(mover.page);
      const noticeBefore = await noticeText(mover.page);
      line = await act(mover.page, pick.action, stalls);
      moved = await waitForMove(mover.page, before, noticeBefore, MOVE_MS);
    } catch (e) {
      line = `${pick.action} failed: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`;
    }
    const after = await readSnap(mover.page);
    progress.moves.push(
      `turn ${progress.turns} v${before} ${mover.name}: ${line}${moved ? '' : '; no change'}${after?.notice ? `; notice "${after.notice}"` : ''}`,
    );
    const count = countStall(stalls, moved, MAX_STALLS);
    stalls = count.stalls;
    if (moved) lastProgress = Date.now();
    if (count.giveUp) {
      throw new Error(`${MAX_STALLS} moves in a row changed nothing. Last: ${mover.name} ${line}. ${describe(players, snaps)}`);
    }
    if (progress.moves.length > 400) throw new Error('More than 400 moves without reaching the goal.');
  }
}

/** Waits until every player still here shows the same view version (realtime has caught up everywhere). */
async function synced(all: Player[]): Promise<void> {
  const players = all.filter((p) => !p.gone);
  await expect
    .poll(async () => {
      const snaps = await Promise.all(players.map((p) => readSnap(p.page)));
      return new Set(snaps.map((s) => (s && s.screen === 'table' ? s.version : 'not at the table'))).size === 1;
    }, { timeout: 30_000, message: 'every player shows the same version' })
    .toBe(true);
}

/** The game has ended early: Ana (the host) starts a rematch and every player still here gets the new table. */
async function rematch(all: Player[], progress: Progress): Promise<void> {
  if (++progress.rematches > MAX_REMATCHES) throw new Error(`The game ended ${MAX_REMATCHES + 1} times before the test was done.`);
  const players = all.filter((p) => !p.gone);
  const host = all[0]!;
  const old = progress.last?.game ?? null;
  const end = host.page.getByTestId('end');
  await expect(end).toBeVisible({ timeout: 30_000 });
  progress.moves.push(`game over (${await end.getAttribute('data-ended')}): ${await end.locator('h1').textContent()}; rematch`);
  const button = end.getByRole('button', { name: 'Rematch', exact: true });
  await expect(button).toBeEnabled();
  await button.click();
  for (const p of players) {
    await expect(liveTable(p.page)).toBeVisible({ timeout: 30_000 });
    if (old) await expect(liveTable(p.page)).not.toHaveAttribute('data-game', old);
  }
  progress.last = null;
}

/** Plays to `goal` turn changes; a game that ends first is replaced by a rematch and played on. */
async function playTo(all: Player[], progress: Progress, goal: number): Promise<void> {
  while ((await play(all, progress, goal)) === 'ended') await rematch(all, progress);
}

test('three players play a game against the live backend', async ({ browser }, info) => {
  const players = await Promise.all(['Ana', 'Ben', 'Cara'].map((n) => newPlayer(browser, n, info)));
  const [ana, ben, cara] = players as [Player, Player, Player];
  const progress: Progress = { turns: 0, last: null, moves: [], rematches: 0 };
  let failed = false;
  let code = '';

  try {
    await test.step('Ana creates a room', async () => {
      await ana.page.goto('/');
      await ana.page.getByLabel('Your name').fill(ana.name);
      await ana.page.getByRole('button', { name: 'Create room', exact: true }).click();
      await expect(ana.page).toHaveURL(/\/r\/[A-Z]{5}$/, { timeout: 30_000 });
      code = new URL(ana.page.url()).pathname.split('/').pop()!;
      await expect(ana.page.getByTestId('lobby')).toBeVisible();
    });

    await test.step('Ben and Cara join by code', async () => {
      for (const p of [ben, cara]) {
        await p.page.goto(`/r/${code}`);
        await p.page.getByLabel('Your name').fill(p.name);
        await p.page.getByRole('button', { name: 'Join', exact: true }).click();
        await expect(p.page.getByTestId('lobby')).toBeVisible({ timeout: 30_000 });
      }
      await expect(ana.page.getByTestId('lobby').getByRole('listitem')).toHaveCount(3, { timeout: 30_000 });
    });

    await test.step('Ana starts with the turn timer off', async () => {
      await ana.page.getByRole('radiogroup', { name: 'Turn timer' }).getByRole('radio', { name: 'Off' }).check();
      await ana.page.getByRole('button', { name: 'Start', exact: true }).click();
      for (const p of players) await expect(liveTable(p.page)).toBeVisible({ timeout: 30_000 });
    });

    await test.step('the live table has no layout problems at 1280 x 800', async () => {
      for (const p of players) {
        await settle(p.page);
        // The covered check only looks at lines inside the window; text below the fold is not checked.
        const issues = await layoutIssues(p.page);
        expect.soft(issues, `layout issues on ${p.name}'s table`).toEqual([]);
      }
    });

    await test.step(`play to ${RELOAD_AT} turn changes`, async () => {
      await playTo(players, progress, RELOAD_AT);
    });

    await test.step('Ben reloads and comes back to the same table', async () => {
      await synced(players);
      const table = liveTable(ben.page);
      const game = await table.getAttribute('data-game');
      const cards = await hand(ben.page).getByRole('button').count();
      await ben.page.reload();
      await expect(ben.page).toHaveURL(new RegExp(`/r/${code}$`));
      await expect(table).toBeVisible({ timeout: 30_000 });
      await expect(table).toHaveAttribute('data-game', game!);
      await expect(hand(ben.page)).toBeVisible();
      await expect(hand(ben.page).getByRole('button')).toHaveCount(cards);
      // Ben's view agrees with Ana's on whose turn it is.
      await expect
        .poll(async () => {
          const [a, b] = await Promise.all([readSnap(ana.page), readSnap(ben.page)]);
          return a && b && a.version === b.version ? a.turnPlayer === b.turnPlayer : 'catching up';
        }, { timeout: 30_000 })
        .toBe(true);
    });

    await test.step(`play to ${LEAVE_AT} turn changes`, async () => {
      await playTo(players, progress, LEAVE_AT);
    });

    await test.step('Cara leaves and Ana and Ben see her gone', async () => {
      await synced(players);
      await leaveRoom(cara.page);
      cara.gone = true;
      for (const p of [ana, ben]) {
        await expect(p.page.getByRole('group', { name: /^Cara, .*left the game$/ })).toBeVisible({ timeout: 30_000 });
      }
    });

    await test.step(`Ana and Ben play to ${TURNS} turn changes or the end of the game`, async () => {
      await play(players, progress, TURNS);
    });

    await test.step('everyone leaves', async () => {
      await leaveRoom(ana.page);
      ana.gone = true;
      // With one player left the game ends with no winner (or it had already ended): Ben gets the End screen.
      await expect(ben.page.getByTestId('end')).toBeVisible({ timeout: 30_000 });
      await leaveRoom(ben.page);
      ben.gone = true;
    });
  } catch (e) {
    failed = true;
    throw e;
  } finally {
    const bad = failed || info.errors.length > 0;
    for (const p of players) {
      if (bad && !p.page.isClosed()) {
        const shot = await p.page.screenshot({ fullPage: true }).catch(() => null);
        if (shot) await info.attach(`${p.name}-screenshot.png`, { body: shot, contentType: 'image/png' });
      }
      await info.attach(`${p.name}-console.txt`, { body: p.console.join('\n') || '(nothing)', contentType: 'text/plain' });
    }
    await info.attach('moves.txt', {
      body: [`room ${code}, ${progress.turns} turn changes, ${progress.rematches} rematches`, ...progress.moves].join('\n'),
      contentType: 'text/plain',
    });
    // Leave whatever room is still open, so a failed run leaves nothing live behind.
    for (const p of players) {
      if (p.gone || !code) continue;
      await Promise.race([leaveRoom(p.page), new Promise((r) => setTimeout(r, 15_000))]).catch(() => {});
    }
    await Promise.all(players.map((p) => p.context.close().catch(() => {})));
  }
});
