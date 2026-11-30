/// <reference lib="dom" />
// Browser helpers for the end-to-end game: read what a page shows (a Snap), make one move, leave. The
// choices themselves are in choose.ts. Selectors are roles and visible names where the page has them, plus
// the data attributes the Table and the prompt carry for tests (data-version, data-game, data-turn-player,
// data-my-turn on the table; data-testid="prompt" with data-kind, data-min, data-max on a prompt).
import { expect, type Page } from '@playwright/test';
import { planAnswer, playerKind, type Action, type Snap } from './choose.ts';

/** Runs in the page. Kept free of outside references so Playwright can send it as it is. */
function snapInPage(): Snap {
  const q = (sel: string) => document.querySelector<HTMLElement>(sel);
  const table = q('main[data-testid="table"][data-version]');
  const screen: Snap['screen'] = table
    ? 'table'
    : q('[data-testid="end"]')
      ? 'end'
      : q('[data-testid="lobby"]')
        ? 'lobby'
        : q('[data-testid="home"]')
          ? 'home'
          : 'other';
  const turnButton = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.fl-status button, .fl-end-ready button')].find((b) => (b.textContent ?? '').trim() === text);
  const enabled = (b: HTMLButtonElement | undefined) => b !== undefined && !b.disabled;
  const prompt = q('[data-testid="prompt"]');
  return {
    screen,
    version: table ? Number(table.dataset.version) : -1,
    game: table?.dataset.game ?? null,
    turnPlayer: table?.dataset.turnPlayer ?? null,
    myTurn: table?.dataset.myTurn === 'true',
    prompt: table && prompt ? (prompt.dataset.kind ?? 'unknown') : null,
    busy: !!q('.fl-status[aria-busy="true"]'),
    random: enabled(turnButton('Play a random card')),
    endTurn: enabled(turnButton('End turn')),
    playable: table ? document.querySelectorAll('section.fl-hand button.fl-card:not([aria-disabled="true"])').length : 0,
    notice: q('.fl-notice')?.textContent?.replace(/\s*×\s*$/, '').trim() ?? null,
  };
}

/** What the page shows now, or null while it cannot be read (a reload or navigation in progress). */
export async function readSnap(page: Page): Promise<Snap | null> {
  try {
    return await page.evaluate(snapInPage);
  } catch {
    return null;
  }
}

/** The loaded table (a view is shown, not "Dealing the cards..."). */
export function liveTable(page: Page) {
  return page.locator('main[data-testid="table"][data-version]');
}

export function hand(page: Page) {
  return page.getByRole('region', { name: 'Your hand' });
}

/** Answers my open prompt with the first valid choice (see planAnswer) and presses Confirm. */
export async function answerPrompt(page: Page): Promise<string> {
  const dialog = page.getByTestId('prompt');
  const kind = (await dialog.getAttribute('data-kind')) ?? 'unknown';
  const min = Number(await dialog.getAttribute('data-min'));
  const max = Number(await dialog.getAttribute('data-max'));
  const options = playerKind(kind)
    ? dialog.locator('.fl-prompt__players:not(.fl-prompt__targets) > button')
    : dialog.locator('button.fl-prompt__pick');
  const targets = dialog.locator('.fl-prompt__targets > button');
  const read = await options.evaluateAll((els) =>
    els.map((e) => ({ name: (e.getAttribute('aria-label') ?? e.textContent ?? '').trim(), pressed: e.getAttribute('aria-pressed') === 'true' })),
  );
  const steps = planAnswer({
    kind,
    min,
    max,
    options: read.map((o) => o.name),
    pressed: read.map((o) => o.pressed),
    targets: await targets.count(),
  });
  for (const step of steps) await (step.click === 'option' ? options : targets).nth(step.index).click();
  const confirm = dialog.getByRole('button', { name: 'Confirm', exact: true });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  const picked = steps.filter((s) => s.click === 'option').map((s) => read[s.index]?.name ?? `#${s.index}`);
  return `answer ${kind} (min ${min}, max ${max}): ${picked.join(' | ') || 'nothing'}`;
}

/**
 * Plays the first playable card in my hand. By default with Enter on the focused card (the hand's keyboard
 * path); withZoom opens the card large with Space and presses its Play button instead. Both avoid clicking
 * into the fan, where each card partly covers the one before it.
 */
export async function playFirstCard(page: Page, withZoom: boolean): Promise<string> {
  const card = hand(page).getByRole('button', { disabled: false }).first();
  const title = ((await card.locator('.fl-card__title').textContent()) ?? '?').trim();
  if (!withZoom) {
    await card.press('Enter');
    return `play ${title} (Enter)`;
  }
  await card.press('Space');
  const zoom = page.locator('.fl-zoom__box');
  await zoom.getByRole('button', { name: /^Play / }).click();
  return `play ${title} (zoom)`;
}

/** Closes a leftover card zoom and dismisses a leftover notice, before a move. */
export async function prepare(page: Page): Promise<void> {
  // A leftover card zoom or notice from an earlier step would get in the way or hide the result.
  if (await page.locator('.fl-zoom__box').isVisible()) await page.keyboard.press('Escape');
  const dismiss = page.locator('.fl-notice').getByRole('button', { name: 'Dismiss' });
  if (await dismiss.isVisible()) await dismiss.click();
}

/** The notice line's text now (without its close mark), or null when there is none. */
export async function noticeText(page: Page): Promise<string | null> {
  return (await readSnap(page))?.notice ?? null;
}

/** Makes one move of the given kind (call prepare first). Returns a line for the move log. */
export async function act(page: Page, action: Action, attempt: number): Promise<string> {
  switch (action) {
    case 'answer':
      return answerPrompt(page);
    case 'random':
      await page.getByRole('button', { name: 'Play a random card', exact: true }).click();
      return 'play a random card';
    case 'play':
      return playFirstCard(page, attempt % 2 === 1);
    case 'end-turn':
      await page.getByRole('button', { name: 'End turn', exact: true }).click();
      return 'end turn';
  }
}

/**
 * Waits until the page shows a newer view than `version`, leaves the table, or, once no move is in flight,
 * shows a notice whose text differs from `noticeBefore` (the server refused the move; a notice that was
 * already there does not count). Returns true when the view moved on.
 */
export async function waitForMove(page: Page, version: number, noticeBefore: string | null, timeout: number): Promise<boolean> {
  try {
    await page.waitForFunction(
      ({ v, before }) => {
        const t = document.querySelector<HTMLElement>('main[data-testid="table"]');
        if (!t || !t.dataset.version) return true;
        if (Number(t.dataset.version) > v) return true;
        if (document.querySelector('.fl-status[aria-busy="true"]')) return false;
        const n = document.querySelector('.fl-notice');
        if (!n) return false;
        // The same text as snapInPage reads: the line without its close mark.
        const text = (n.textContent ?? '').replace(/\s*×\s*$/, '').trim();
        return text !== before;
      },
      { v: version, before: noticeBefore },
      { timeout },
    );
  } catch {
    return false;
  }
  const after = await readSnap(page);
  return after === null || after.screen !== 'table' || after.version > version;
}

/**
 * Leaves the room from whatever screen is up: the End screen's Leave, the table's Leave and its confirm
 * (the prompt's own "Leave game" when a prompt covers the header), or the lobby's Leave. Ends on Home.
 */
export async function leaveRoom(page: Page): Promise<void> {
  const end = page.getByTestId('end');
  const table = liveTable(page);
  const lobby = page.getByTestId('lobby');
  await expect(end.or(table).or(lobby)).toBeVisible();
  if (await end.isVisible()) {
    await end.getByRole('button', { name: 'Leave', exact: true }).click();
  } else if (await lobby.isVisible()) {
    await lobby.getByRole('button', { name: 'Leave', exact: true }).click();
  } else {
    if (await page.locator('.fl-zoom__box').isVisible()) await page.keyboard.press('Escape');
    // The header's button is named by aria-label; a prompt's own button comes later in the page.
    await page.getByRole('button', { name: 'Leave game', exact: true }).last().click();
    const confirm = page.getByRole('dialog', { name: 'Leave the game?' });
    await confirm.getByRole('button', { name: 'Leave', exact: true }).click();
  }
  await expect(page.getByTestId('home')).toBeVisible();
}

/** Waits for web fonts and for running animations to finish (at most about 5 s), before a layout check. */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (let i = 0; i < 50; i++) {
      if (!document.getAnimations().some((a) => a.playState === 'running')) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  });
}
