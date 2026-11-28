// Effect engine: moves, the effect stack, prompts, and playing cards (spec 7.4, 7.6, 7.7, 8.3).
import type { CardId, Effect, EngineError, GameState, Move, MoveResult, PlayerId, Prompt } from './types.ts';
import { card } from './cards/index.ts';
import { applyCreeperPassives, getPlayer, removeFromZone } from './zones.ts';
import { checkWin } from './win.ts';
import { validateAnswer } from './prompts.ts';

/** Effect steps allowed in one turn (spec 7.7). */
export const STEP_CAP = 200;
/** Most passives-then-hooks rounds in one settle. */
export const SETTLE_ROUNDS = 4;
export const STEP_CAP_LOG = 'Turn stopped: too many effects.';

export type EffectFn = (s: GameState, e: Effect, now: number) => void;
export type ResumeFn = (s: GameState, pr: Prompt, choice: string[], now: number) => void;
export type AfterStepFn = (s: GameState, now: number) => void;
export type PlayHandlerType = 'goal' | 'rule' | 'action';
export type PlayHandlerFn = (s: GameState, p: PlayerId, card: CardId, now: number) => void;
export type MoveHandlerType = 'use' | 'end-turn' | 'play-random';
/** Validates and applies a move on the working copy. Returns an error, or null on success. */
export type MoveHandlerFn = (s: GameState, p: PlayerId, m: Move, now: number) => EngineError | null;
/** Decides whether p may play `card` from hand as a normal play now. Returns an error, or null to allow. Must not change `s`. */
export type PlayCheckFn = (s: GameState, p: PlayerId, card: CardId) => EngineError | null;

// Maps, not plain objects: keys can come from clients (move types), and a plain-object lookup
// would reach Object.prototype members such as 'constructor'. Module-level, never part of GameState.
const EFFECTS = new Map<string, EffectFn>();
const RESUMES = new Map<string, ResumeFn>();
const AFTER_STEP: AfterStepFn[] = [];
const PLAY_HANDLERS = new Map<string, PlayHandlerFn>();
const MOVE_HANDLERS = new Map<string, MoveHandlerFn>();
const PLAY_CHECKS: PlayCheckFn[] = [];

/** Registers the handler for effect type `t`. A later registration replaces an earlier one. */
export function registerEffect(t: string, fn: EffectFn): void { EFFECTS.set(t, fn); }

/** Registers a prompt resume handler (`Prompt.resume.handler`). A later registration replaces an earlier one. */
export function registerResume(handler: string, fn: ResumeFn): void { RESUMES.set(handler, fn); }

/**
 * Adds a hook that runs after every step, after Creeper passives and before the win check. Runs in registration
 * order. Settle reruns them while Creeper passives keep changing the state (up to SETTLE_ROUNDS rounds), so a Creeper a hook draws is settled before the win check.
 */
export function registerAfterStep(fn: AfterStepFn): void { AFTER_STEP.push(fn); }

/** Registers how `play-card` plays a Goal, New Rule, or Action. A later registration replaces an earlier one. */
export function registerPlayHandler(type: PlayHandlerType, fn: PlayHandlerFn): void { PLAY_HANDLERS.set(type, fn); }

/** Registers the handler for a move type other than `play` and `answer`. Unregistered types give 'invalid-choice'. */
export function registerMoveHandler(type: MoveHandlerType, fn: MoveHandlerFn): void { MOVE_HANDLERS.set(type, fn); }

/**
 * Adds a check for normal `play` moves. Checks run in registration order after the card-not-in-hand and
 * wrong-phase checks; the first error rejects the move.
 */
export function registerPlayCheck(fn: PlayCheckFn): void { PLAY_CHECKS.push(fn); }

export function addLog(s: GameState, text: string, priv?: { player: PlayerId; text: string }): void {
  const seq = (s.log.at(-1)?.seq ?? 0) + 1;
  s.log.push(priv ? { seq, text, private: priv } : { seq, text });
}

function nameOf(s: GameState, p: PlayerId): string { return getPlayer(s, p).name; }

/**
 * Logs a draw into a hand. Public text has the count only (spec 8.2); the drawer's private text also names
 * the cards. `text` is the public sentence without its final period, for example "Ana drew 2 cards".
 */
export function logDraw(s: GameState, p: PlayerId, text: string, got: CardId[]): void {
  if (got.length === 0) { addLog(s, `${text}.`); return; }
  addLog(s, `${text}.`, { player: p, text: `${text}: ${got.map(id => card(id).name).join(', ')}.` });
}

const USE_RULE_NAMES: ReadonlyArray<string> = ['barter', 'wandering-bard', 'fortune-teller'];

/**
 * True when `x` has the shape of a Move (spec 8.3 `play-move`): a plain object with a known `type` and the
 * fields of that type, each of the right JSON type. Moves come from clients: check with this before trusting one.
 */
export function isMove(x: unknown): x is Move {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const m = x as Record<string, unknown>;
  switch (m.type) {
    case 'play': return typeof m.card === 'string';
    case 'play-random': return true;
    case 'end-turn': return true;
    case 'use': return typeof m.rule === 'string' && USE_RULE_NAMES.includes(m.rule);
    case 'answer':
      return Number.isInteger(m.promptId) && Array.isArray(m.choice) && m.choice.every(c => typeof c === 'string');
    default: return false;
  }
}

/**
 * Validates move m for p and applies it to a fresh copy of `s`, without running the stack or changing the version.
 * The answer path runs the prompt's resume handler and one settle step; other moves run their handler.
 */
function prepareMove(s: GameState, p: PlayerId, m: Move, now: number): { ok: true; n: GameState } | { ok: false; error: EngineError } {
  // Client input: a malformed move or an unknown player id is a bad choice, never an exception.
  if (!isMove(m) || typeof p !== 'string' || !s.players.some(x => x.id === p)) return { ok: false, error: 'invalid-choice' };
  if (s.ended) return { ok: false, error: 'game-over' };
  if (getPlayer(s, p).removed) return { ok: false, error: 'player-removed' };
  if (s.pending.length > 0 && m.type !== 'answer') return { ok: false, error: 'must-answer-prompt' };

  const n: GameState = JSON.parse(JSON.stringify(s));

  if (m.type === 'answer') {
    const pr = n.pending.find(x => x.id === m.promptId && x.player === p);
    if (!pr) return { ok: false, error: 'prompt-not-found' };
    if (!validateAnswer(pr, m.choice)) return { ok: false, error: 'invalid-choice' };
    resolvePrompt(n, pr, m.choice, now);
  } else {
    if (n.turn.player !== p) return { ok: false, error: 'not-your-turn' };
    if (m.type === 'play') {
      if (!getPlayer(n, p).hand.includes(m.card)) return { ok: false, error: 'card-not-in-hand' };
      if (n.turn.phase !== 'play') return { ok: false, error: 'wrong-phase' };
      for (const check of PLAY_CHECKS) {
        const err = check(n, p, m.card);
        if (err) return { ok: false, error: err };
      }
      n.stack.push({ t: 'play-card', player: p, card: m.card, counts: true });
    } else {
      const handler = MOVE_HANDLERS.get(m.type);
      if (!handler) return { ok: false, error: 'invalid-choice' };
      const err = handler(n, p, m, now);
      if (err) return { ok: false, error: err };
      settle(n, now);
    }
  }
  return { ok: true, n };
}

/**
 * Applies one move to a copy of `s`. On success the copy has `version + 1` and the stack has run.
 * A value that is not a Move (see isMove) or an unknown player id gives 'invalid-choice'; it never throws for those.
 */
export function applyMove(s: GameState, p: PlayerId, m: Move, now: number): MoveResult {
  const r = prepareMove(s, p, m, now);
  if (!r.ok) return r;
  r.n.version += 1;
  runStack(r.n, now);
  return { ok: true, state: r.n };
}

/** The error applyMove would give for this move now, or null if applyMove would accept it. Does not change `s`. */
export function checkMove(s: GameState, p: PlayerId, m: Move, now: number): EngineError | null {
  const r = prepareMove(s, p, m, now);
  return r.ok ? null : r.error;
}

/**
 * Takes prompt `pr` out of `s.pending`, runs its resume handler with `choice`, then one settle step.
 * The caller has validated the choice (or passes [] for a cancelled prompt with min 0). Does not run the stack.
 */
export function resolvePrompt(s: GameState, pr: Prompt, choice: string[], now: number): void {
  const resume = RESUMES.get(pr.resume.handler);
  if (!resume) throw new Error(`no resume handler: ${pr.resume.handler}`);
  s.pending = s.pending.filter(x => x.id !== pr.id);
  resume(s, pr, [...choice], now);
  settle(s, now);
}

/** Runs effects until the stack is empty, a prompt is pending, or the game has ended. */
export function runStack(s: GameState, now: number): void {
  while (!s.ended && s.pending.length === 0 && s.stack.length > 0) {
    const e = s.stack.pop()!;
    const fn = EFFECTS.get(e.t);
    if (!fn) throw new Error(`unknown effect type: ${e.t}`);
    fn(s, e, now);
    settle(s, now);
  }
}

/**
 * One engine step's aftermath: Creeper passives, then after-step hooks, repeated while a passive pass still
 * changes something (a hook can draw a Creeper, for example the draw-raise hook, and the passives can change a
 * Keeper count a hook depends on, for example Taxes taking Gold under Alms for the Poor). At most
 * SETTLE_ROUNDS rounds; hooks are idempotent, so a round with no change is skipped. Then win check, step count and cap.
 * Exported for timeout.ts and removal.ts, which change the state outside a move.
 */
export function settle(s: GameState, now: number): void {
  if (s.ended) return;
  let settled = false;
  for (let round = 0; round < SETTLE_ROUNDS; round++) {
    const changed = applyCreeperPassives(s);
    if (round > 0 && !changed) { settled = true; break; }
    for (const hook of AFTER_STEP) hook(s, now);
  }
  if (!settled) applyCreeperPassives(s);
  const w = checkWin(s);
  if (w !== null) {
    s.winner = w;
    s.ended = 'win';
    s.stack = [];
    s.pending = [];
    flushLimbo(s);
    addLog(s, `${nameOf(s, w)} wins!`);
    return;
  }
  s.turn.steps += 1;
  if (s.turn.steps === STEP_CAP) {
    s.stack = [];
    s.pending = [];
    flushLimbo(s);
    addLog(s, STEP_CAP_LOG);
    s.stack.push({ t: 'end-turn' });
  } else if (s.turn.steps > 2 * STEP_CAP) {
    // The turn should have ended long ago: end-turn itself is looping. A programming bug.
    throw new Error('engine: turn did not end after the step cap');
  }
}

/** Sends cards stranded by a dropped stack (unfinished Actions, staged draws) to the discard pile. */
export function flushLimbo(s: GameState): void {
  s.discard.push(...s.resolving, ...s.staging);
  s.resolving = [];
  s.staging = [];
}

// --- built-in effects --------------------------------------------------------

/** `{ t: 'play-card', player, card, counts }`: plays a card from wherever it is (hand, staging, or discard). */
registerEffect('play-card', (s, e, now) => {
  const p = e.player as PlayerId;
  const id = e.card as CardId;
  const def = card(id);
  removeFromZone(s, id);
  if (e.counts === true) s.turn.plays += 1;
  addLog(s, `${nameOf(s, p)} played ${def.name}.`);
  if (def.type === 'keeper' || def.type === 'creeper') {
    getPlayer(s, p).inPlay.push(id);
    return;
  }
  if (def.type !== 'goal' && def.type !== 'rule' && def.type !== 'action') throw new Error(`cannot play ${id}`);
  const handler = PLAY_HANDLERS.get(def.type);
  if (!handler) throw new Error(`no play handler for ${def.type}`);
  // An Action waits in `resolving` while it runs. The stack is LIFO: it is discarded after all the effects its handler pushes.
  if (def.type === 'action') {
    s.resolving.push(id);
    s.stack.push({ t: 'discard-card', card: id });
  }
  handler(s, p, id, now);
});

/** `{ t: 'discard-card', card }`: moves a card to the discard pile from its zone (a finished Action: from `resolving`). */
registerEffect('discard-card', (s, e) => {
  const id = e.card as CardId;
  removeFromZone(s, id);
  s.discard.push(id);
});

/** Single goal slot: the new goal replaces the old one, which goes to the discard pile. newRules.ts replaces this with the Double Quest aware handler. */
registerPlayHandler('goal', (s, _p, id) => {
  s.discard.push(...s.goals);
  s.goals = [id];
});
