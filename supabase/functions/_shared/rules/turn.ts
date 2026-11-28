// Turn flow and limits (spec 7.2, 7.2a, 7.3, 8.3 "Prompts").
import type { CardId, GameState, PlayerId } from './types.ts';
import { isType } from './cards/index.ts';
import { activePlayers, drawCards, getPlayer, nextPlayer, removeFromZone } from './zones.ts';
import { drawCount, emptyPocketsCount, handLimit, keeperCount, keeperLimit, playLimit } from './numbers.ts';
import { createPrompt } from './prompts.ts';
import {
  addLog, logDraw, registerAfterStep, registerEffect, registerMoveHandler, registerPlayCheck, registerResume,
} from './engine.ts';

export type LimitKind = 'hand' | 'keeper';

const PLAGUE: CardId = 'c-plague';

function nameOf(s: GameState, p: PlayerId): string { return getPlayer(s, p).name; }

function discardCards(s: GameState, ids: CardId[]): void {
  for (const id of ids) {
    removeFromZone(s, id);
    s.discard.push(id);
  }
}

/** Cards p must discard to meet a limit, and the cards to choose from. Zero excess when no such limit is in play. */
function limitExcess(s: GameState, p: PlayerId, kind: LimitKind): { excess: number; options: CardId[] } {
  const pl = getPlayer(s, p);
  if (kind === 'hand') {
    const lim = handLimit(s);
    return { excess: lim === null ? 0 : Math.max(0, pl.hand.length - lim), options: [...pl.hand] };
  }
  const lim = keeperLimit(s);
  return {
    excess: lim === null ? 0 : Math.max(0, keeperCount(s, p) - lim),
    options: pl.inPlay.filter(id => isType(id, 'keeper')),
  };
}

/** Creates a `discard-to-limit` prompt for p when p is over the limit. Returns true when it did. */
function promptLimit(s: GameState, p: PlayerId, kind: LimitKind, now: number): boolean {
  const { excess, options } = limitExcess(s, p, kind);
  if (excess <= 0) return false;
  createPrompt(s, {
    player: p, kind: 'discard-to-limit', options, min: excess, max: excess,
    resume: { handler: 'limit-discard', data: { limit: kind } },
  }, now);
  return true;
}

/**
 * Off-turn limits (spec 7.3): every active player other than `turn.player` who is over the Hand Limit or the
 * Keeper Limit, and has no open `discard-to-limit` prompt, gets one. Hand first; the Keeper prompt follows
 * on a later step. Prompts are separate `s.pending` entries, answered in parallel (spec 8.3).
 */
export function enforceOffTurnLimits(s: GameState, now: number): void {
  for (const pl of activePlayers(s)) {
    if (pl.id === s.turn.player) continue;
    if (s.pending.some(pr => pr.player === pl.id && pr.kind === 'discard-to-limit')) continue;
    if (!promptLimit(s, pl.id, 'hand', now)) promptLimit(s, pl.id, 'keeper', now);
  }
}

/**
 * Spec 7.3: when the Play number drops below the plays already made, the turn ends. `end-turn` goes to the
 * bottom of the stack, so effects already queued (an Action in progress) finish first. Pushed at most once.
 */
export function endTurnIfOverPlayLimit(s: GameState): void {
  if (s.ended || s.turn.phase !== 'play') return;
  const lim = playLimit(s, s.turn.player);
  if (lim === 'all' || s.turn.plays <= lim) return;
  if (s.stack.some(e => e.t === 'end-turn')) return;
  s.stack.unshift({ t: 'end-turn' });
}

/**
 * Spec 7.3: if the current player's Draw number goes up during their play phase (a rule, Fortune's Wheel, or
 * Keepers turning on Tavern Night or Alms for the Poor), they draw the difference at once. A drop does nothing.
 * Idempotent: `drawnFromRule` is raised to the new number, so later steps draw nothing more.
 */
export function drawIfDrawNumberRaised(s: GameState): void {
  if (s.ended || s.turn.phase !== 'play') return;
  const p = s.turn.player;
  const want = drawCount(s, p);
  if (want <= s.turn.drawnFromRule) return;
  const got = drawCards(s, p, want - s.turn.drawnFromRule, 'hand');
  s.turn.drawnFromRule = want;
  logDraw(s, p, `${nameOf(s, p)} drew ${got.length} more ${got.length === 1 ? 'card' : 'cards'}`, got);
}

// --- start of turn ---------------------------------------------------------

/** `{ t: 'start-turn' }`: resets the turn for `turn.player`, then Plague, Empty Pockets, and the draw (spec 7.2). */
registerEffect('start-turn', (s, _e, now) => {
  const p = s.turn.player;
  s.turn = {
    player: p,
    phase: 'start',
    plays: 0,
    drawnFromRule: 0,
    usedOnce: [],
    firstPlayDone: false,
    extraTurns: s.turn.extraTurns,
    steps: 0,
    deadline: s.settings.turnTimerMs !== null ? now + s.settings.turnTimerMs : null,
    pausedRemainingMs: null,
  };
  addLog(s, `${nameOf(s, p)}'s turn.`);
  // LIFO: Empty Pockets runs before the draw; both wait for a Plague prompt.
  s.stack.push({ t: 'turn-draw' });
  s.stack.push({ t: 'turn-empty-pockets' });

  const pl = getPlayer(s, p);
  if (!pl.inPlay.includes(PLAGUE)) return;
  const others = pl.inPlay.filter(id => id !== PLAGUE);
  if (others.length === 0) {
    discardCards(s, [PLAGUE]);
    addLog(s, `${nameOf(s, p)} discarded the Plague.`);
    return;
  }
  createPrompt(s, {
    player: p, kind: 'plague-discard', options: others, min: 1, max: 1,
    resume: { handler: 'plague-discard', data: {} },
  }, now);
});

/** Discards the chosen card only if it is still in front of the player (a late answer may find it moved). */
registerResume('plague-discard', (s, pr, choice) => {
  const inPlay = getPlayer(s, pr.player).inPlay;
  const lost = choice.filter(id => inPlay.includes(id) && id !== PLAGUE);
  discardCards(s, lost);
  if (lost.length > 0) addLog(s, `${nameOf(s, pr.player)} lost a card to the Plague.`);
});

/** `{ t: 'turn-empty-pockets' }`: draws the Empty Pockets cards when the rule is in play and the hand is empty. */
registerEffect('turn-empty-pockets', s => {
  const p = s.turn.player;
  const n = emptyPocketsCount(s);
  if (n === 0 || getPlayer(s, p).hand.length > 0) return;
  const got = drawCards(s, p, n, 'hand');
  logDraw(s, p, `${nameOf(s, p)} drew ${got.length} cards (Empty Pockets)`, got);
});

/** `{ t: 'turn-draw' }`: the normal draw. Records it in `drawnFromRule` and opens the play phase. */
registerEffect('turn-draw', s => {
  const p = s.turn.player;
  const n = drawCount(s, p);
  const got = drawCards(s, p, n, 'hand');
  s.turn.drawnFromRule = n;
  s.turn.phase = 'play';
  logDraw(s, p, `${nameOf(s, p)} drew ${got.length} ${got.length === 1 ? 'card' : 'cards'}`, got);
});

// --- end of turn -----------------------------------------------------------

/** `{ t: 'end-turn' }`: end phase. Hand Limit, then Keeper Limit, then the next turn (spec 7.2 steps 4 and 5). */
registerEffect('end-turn', s => {
  const p = s.turn.player;
  s.turn.phase = 'end';
  s.stack.push({ t: 'turn-next' });
  s.stack.push({ t: 'limit-discard', player: p, limit: 'keeper' });
  s.stack.push({ t: 'limit-discard', player: p, limit: 'hand' });
});

/** `{ t: 'limit-discard', player, limit }`: prompts the player to discard down to the limit, if over it. */
registerEffect('limit-discard', (s, e, now) => {
  promptLimit(s, e.player as PlayerId, e.limit as LimitKind, now);
});

/**
 * Discards only the chosen cards still where the prompt found them (p's hand, or p's in-play Keepers): a hand
 * swap or a pass may have moved them while the prompt was open (a late or timed-out answer). If p is still
 * over the limit, enforceOffTurnLimits asks again on the same step; at end of turn the limit is not re-checked.
 */
registerResume('limit-discard', (s, pr, choice) => {
  const pl = getPlayer(s, pr.player);
  const zone = pr.resume.data.limit === 'keeper' ? pl.inPlay : pl.hand;
  const still = choice.filter(id => zone.includes(id));
  discardCards(s, still);
  const what = pr.resume.data.limit === 'keeper' ? 'Keepers' : 'cards';
  addLog(s, `${nameOf(s, pr.player)} discarded ${still.length} ${what} to the limit.`);
});

/** `{ t: 'turn-next' }`: Second Wind keeps the same player (one owed turn used); else the next active player. */
registerEffect('turn-next', s => {
  if (s.turn.extraTurns > 0) s.turn.extraTurns -= 1;
  else s.turn.player = nextPlayer(s, s.turn.player);
  s.stack.push({ t: 'start-turn' });
});

// --- moves and checks --------------------------------------------------------

/** Spec 7.2a: end turn only at the Play number or with an empty hand. Under Deeds Unbound, only with an empty hand. */
registerMoveHandler('end-turn', (s, p) => {
  if (s.turn.phase !== 'play') return 'wrong-phase';
  if (getPlayer(s, p).hand.length > 0) {
    const lim = playLimit(s, p);
    if (lim === 'all' || s.turn.plays < lim) return 'plays-remaining';
  }
  s.stack.push({ t: 'end-turn' });
  return null;
});

/** No normal play once the Play number is reached. */
registerPlayCheck((s, p) => {
  const lim = playLimit(s, p);
  return lim !== 'all' && s.turn.plays >= lim ? 'no-plays-left' : null;
});

registerAfterStep(s => drawIfDrawNumberRaised(s));
registerAfterStep(enforceOffTurnLimits);
registerAfterStep(s => endTurnIfOverPlayLimit(s));
