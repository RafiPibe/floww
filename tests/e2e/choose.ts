// The decisions of the end-to-end game loop, kept free of Playwright so a unit test can check them
// (tests/e2e/choose.test.ts). The browser side reads a Snap from each page (tests/e2e/table.ts), these
// functions say who moves and how, and the browser side clicks.

/** What one player's page shows, read from the DOM in one go. */
export interface Snap {
  /** Which screen is up. 'table' only once a view has loaded (data-version is set). */
  screen: 'table' | 'end' | 'lobby' | 'home' | 'other';
  /** The view's version, or -1 when no table is shown. */
  version: number;
  game: string | null;
  turnPlayer: string | null;
  myTurn: boolean;
  /** The kind of my open prompt, or null. */
  prompt: string | null;
  /** True while a move of mine is in flight (the turn bar is aria-busy). */
  busy: boolean;
  /** "Play a random card" is shown and enabled. */
  random: boolean;
  /** "End turn" is shown and enabled. */
  endTurn: boolean;
  /** Cards in my hand that the server lists as playable. */
  playable: number;
  /** The table's notice line (an error or "Someone moved first"), or null. */
  notice: string | null;
}

export type Action = 'answer' | 'random' | 'play' | 'end-turn';

/**
 * The move this page should make now, or null when it has nothing to do. An open prompt comes first (it may
 * belong to a player whose turn it is not); then, on my turn, a forced random play, a card, End turn.
 */
export function nextAction(s: Snap): Action | null {
  if (s.screen !== 'table' || s.busy) return null;
  if (s.prompt) return 'answer';
  if (!s.myTurn) return null;
  if (s.random) return 'random';
  if (s.playable > 0) return 'play';
  if (s.endTurn) return 'end-turn';
  return null;
}

/**
 * Which page moves next: the index into snaps, or null when nobody can. Pages that show the newest version
 * go first, because a page that lags may still show a turn that has already passed. A prompt goes before a
 * turn move (while a prompt is open the turn player has nothing enabled anyway).
 */
export function pickActor(snaps: Array<Snap | null>, allowBehind = false): { index: number; action: Action } | null {
  const newest = Math.max(-1, ...snaps.map((s) => (s && s.screen === 'table' ? s.version : -1)));
  let best: { index: number; action: Action } | null = null;
  for (let index = 0; index < snaps.length; index++) {
    const s = snaps[index];
    if (!s) continue;
    if (!allowBehind && s.version < newest) continue;
    const action = nextAction(s);
    if (!action) continue;
    if (!best || (action === 'answer' && best.action !== 'answer')) best = { index, action };
  }
  return best;
}

/** The turn as the newest table shows it, "game:player", or null when no table is shown. */
export function turnKey(snaps: Array<Snap | null>): { game: string; player: string } | null {
  let top: Snap | null = null;
  for (const s of snaps) {
    if (s && s.screen === 'table' && s.game && s.turnPlayer && (!top || s.version > top.version)) top = s;
  }
  return top ? { game: top.game!, player: top.turnPlayer! } : null;
}

/** An open prompt as the page shows it. pressed[i] is the aria-pressed state of option i. */
export interface PromptShape {
  kind: string;
  min: number;
  max: number;
  /** The option buttons' visible names, in order (cards, players, or Left and Right). */
  options: string[];
  pressed: boolean[];
  /** How many target places an assign-cards prompt has; 0 for the other kinds. */
  targets: number;
}

export type Step = { click: 'option' | 'target'; index: number };

/** True for the prompts whose options are player badges (or the two directions) rather than cards. */
export function playerKind(kind: string): boolean {
  return kind === 'choose-player' || kind === 'choose-direction';
}

/**
 * The clicks that make the first valid answer: the first player, Left, the first `min` cards, or card i to
 * target i. Options already pressed but not wanted are clicked off first, so it also works on a prompt that
 * already has a choice in it. Confirm comes after these steps.
 */
export function planAnswer(p: PromptShape): Step[] {
  if (p.kind === 'assign-cards') {
    const steps: Step[] = [];
    for (let i = 0; i < p.targets; i++) steps.push({ click: 'option', index: i }, { click: 'target', index: i });
    return steps;
  }
  let want: number[];
  if (p.kind === 'choose-direction') {
    const left = p.options.findIndex((o) => /left/i.test(o));
    want = [left >= 0 ? left : 0];
  } else if (p.kind === 'choose-player') {
    want = [0];
  } else {
    const n = Math.min(Math.max(p.min, 0), p.options.length);
    want = Array.from({ length: n }, (_, i) => i);
  }
  const steps: Step[] = [];
  p.pressed.forEach((on, i) => {
    if (on && !want.includes(i)) steps.push({ click: 'option', index: i });
  });
  for (const i of want) if (!p.pressed[i]) steps.push({ click: 'option', index: i });
  return steps;
}

/**
 * Stall accounting after one move. A move that moved the view on resets the count; one that changed nothing
 * or threw (the page changed between reading it and the click) adds one. giveUp is true at `max` in a row.
 */
export function countStall(stalls: number, moved: boolean, max: number): { stalls: number; giveUp: boolean } {
  if (moved) return { stalls: 0, giveUp: false };
  const next = stalls + 1;
  return { stalls: next, giveUp: next >= max };
}
