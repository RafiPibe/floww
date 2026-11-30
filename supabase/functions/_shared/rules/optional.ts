// Optional New Rules used by moves: Blindfolded Joust, Barter, Wandering Bard, Fortune Teller (spec 6.5, 7.2a).
import type { CardId, EngineError, GameState, PlayerId } from './types.ts';
import { isType } from './cards/index.ts';
import { drawCards, getPlayer, placeCardFor, removeFromZone, takeTop } from './zones.ts';
import { playLimit } from './numbers.ts';
import { randInt } from './rng.ts';
import { createPrompt } from './prompts.ts';
import { addLog, logDraw, registerMoveHandler, registerPlayCheck, registerResume } from './engine.ts';

export const BLINDFOLDED_JOUST: CardId = 'r-blindfolded-joust';
export const BARTER: CardId = 'r-barter';
export const WANDERING_BARD: CardId = 'r-wandering-bard';
export const FORTUNE_TELLER: CardId = 'r-fortune-teller';

type UseRule = 'barter' | 'wandering-bard' | 'fortune-teller';
const USE_RULES: Record<UseRule, CardId> = {
  'barter': BARTER,
  'wandering-bard': WANDERING_BARD,
  'fortune-teller': FORTUNE_TELLER,
};

function nameOf(s: GameState, p: PlayerId): string { return getPlayer(s, p).name; }
function cards(n: number): string { return `${n} ${n === 1 ? 'card' : 'cards'}`; }

/** Blindfolded Joust applies: rule in play and no normal play made yet this turn (forced plays do not count). */
export function mustPlayRandom(s: GameState): boolean {
  return s.rules.includes(BLINDFOLDED_JOUST) && s.turn.plays === 0;
}

/** Cards Barter draws for p: plays left, or the hand size under Deeds Unbound. Never below 0. */
export function barterCount(s: GameState, p: PlayerId): number {
  const lim = playLimit(s, p);
  return Math.max(0, lim === 'all' ? getPlayer(s, p).hand.length : lim - s.turn.plays);
}

// --- Blindfolded Joust -----------------------------------------------------------

registerPlayCheck(s => (mustPlayRandom(s) ? 'must-play-random' : null));

/** `play-random`: the first normal play under Blindfolded Joust. The engine picks the card with the seeded RNG. */
registerMoveHandler('play-random', (s, p) => {
  if (s.turn.phase !== 'play') return 'wrong-phase';
  if (!s.rules.includes(BLINDFOLDED_JOUST)) return 'rule-not-in-play';
  if (!mustPlayRandom(s)) return 'invalid-choice';
  const hand = getPlayer(s, p).hand;
  if (hand.length === 0) return 'card-not-in-hand';
  const id = hand[randInt(s, hand.length)]!;
  s.stack.push({ t: 'play-card', player: p, card: id, counts: true });
  return null;
});

// --- use: Barter, Wandering Bard, Fortune Teller ----------------------------------

registerMoveHandler('use', (s, p, m, now) => {
  // Moves come from clients: only an exact string key of USE_RULES (hasOwn alone would coerce arrays and objects).
  if (m.type !== 'use' || typeof m.rule !== 'string' || !Object.hasOwn(USE_RULES, m.rule)) return 'invalid-choice';
  if (s.turn.phase !== 'play') return 'wrong-phase';
  if (!s.rules.includes(USE_RULES[m.rule])) return 'rule-not-in-play';
  if (m.rule === 'barter') return useBarter(s, p);
  if (s.turn.usedOnce.includes(m.rule)) return 'once-per-turn-used';
  // Wandering Bard with no Goals in hand would only waste the use: not a legal move.
  if (m.rule === 'wandering-bard' && !getPlayer(s, p).hand.some(id => isType(id, 'goal'))) return 'invalid-choice';
  s.turn.usedOnce.push(m.rule);
  return m.rule === 'wandering-bard' ? useWanderingBard(s, p, now) : useFortuneTeller(s, p);
});

/** Barter: draw one card per play left (hand size under Deeds Unbound, measured before drawing), then end the turn. */
function useBarter(s: GameState, p: PlayerId): EngineError | null {
  const got = drawCards(s, p, barterCount(s, p), 'hand');
  logDraw(s, p, `${nameOf(s, p)} bartered and drew ${cards(got.length)}`, got);
  s.stack.push({ t: 'end-turn' });
  return null;
}

/**
 * Wandering Bard: choose one or more Goals in hand; the answer discards them and draws as many. At least one,
 * because the use is spent on the move: a Confirm with nothing picked would do nothing and waste it.
 */
function useWanderingBard(s: GameState, p: PlayerId, now: number): EngineError | null {
  const goals = getPlayer(s, p).hand.filter(id => isType(id, 'goal'));
  createPrompt(s, {
    player: p, kind: 'choose-cards', options: goals, min: 1, max: goals.length,
    resume: { handler: 'wandering-bard', data: {} },
  }, now);
  return null;
}

/** Discards only the chosen Goals still in the player's hand (a late answer may find them moved), and draws as many. */
registerResume('wandering-bard', (s, pr, choice) => {
  const hand = getPlayer(s, pr.player).hand;
  const still = choice.filter(id => hand.includes(id));
  for (const id of still) {
    removeFromZone(s, id);
    s.discard.push(id);
  }
  const got = drawCards(s, pr.player, still.length, 'hand');
  logDraw(s, pr.player, `${nameOf(s, pr.player)} discarded ${still.length} ${still.length === 1 ? 'Goal' : 'Goals'} and drew ${cards(got.length)}`, got);
});

/**
 * Fortune Teller: take the top card. A Creeper goes in front of p and nothing is played. Otherwise the card waits
 * in staging and is played as a forced play (`counts: false`). Nothing to draw: the use is spent anyway.
 */
function useFortuneTeller(s: GameState, p: PlayerId): EngineError | null {
  const id = takeTop(s);
  if (id === null) {
    addLog(s, `${nameOf(s, p)} consulted the Fortune Teller, but there was nothing to draw.`);
    return null;
  }
  if (isType(id, 'creeper')) {
    placeCardFor(s, p, id);
    addLog(s, `${nameOf(s, p)} consulted the Fortune Teller and drew a Creeper.`);
    return null;
  }
  s.staging.push(id);
  s.stack.push({ t: 'play-card', player: p, card: id, counts: false });
  return null;
}
