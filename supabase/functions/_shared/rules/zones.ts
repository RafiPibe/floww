// Card zones, drawing, and Creeper passives (spec 6.3, 7.5).
import type { CardId, GameState, PlayerId, PlayerState } from './types.ts';
import { isType } from './cards/index.ts';
import { shuffle } from './rng.ts';

export const BASIC_RULES_ID: CardId = 'basic-rules';

export type Zone = 'hand' | 'inPlay' | 'deck' | 'discard' | 'rules' | 'goals' | 'staging' | 'resolving' | 'basic';

export function getPlayer(s: GameState, p: PlayerId): PlayerState {
  const pl = s.players.find(x => x.id === p);
  if (!pl) throw new Error(`unknown player: ${p}`);
  return pl;
}

/** Players not removed, in seat order. */
export function activePlayers(s: GameState): PlayerState[] {
  return s.players.filter(p => !p.removed);
}

/** Next active player after p in seat order (wraps). Returns p if no other player is active. */
export function nextPlayer(s: GameState, p: PlayerId): PlayerId {
  const i = s.players.findIndex(x => x.id === p);
  if (i < 0) throw new Error(`unknown player: ${p}`);
  const n = s.players.length;
  for (let k = 1; k <= n; k++) {
    const cand = s.players[(i + k) % n]!;
    if (!cand.removed) return cand.id;
  }
  return p;
}

export function findCard(s: GameState, id: CardId): { zone: Zone; player?: PlayerId } {
  if (id === BASIC_RULES_ID) return { zone: 'basic' };
  for (const p of s.players) {
    if (p.hand.includes(id)) return { zone: 'hand', player: p.id };
    if (p.inPlay.includes(id)) return { zone: 'inPlay', player: p.id };
  }
  if (s.deck.includes(id)) return { zone: 'deck' };
  if (s.discard.includes(id)) return { zone: 'discard' };
  if (s.rules.includes(id)) return { zone: 'rules' };
  if (s.goals.includes(id)) return { zone: 'goals' };
  if (s.staging.includes(id)) return { zone: 'staging' };
  if (s.resolving.includes(id)) return { zone: 'resolving' };
  throw new Error(`card not found: ${id}`);
}

function removeFrom(arr: CardId[], id: CardId): void {
  const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1);
}

/** Removes a card from whatever zone holds it. Throws for the basic rules card or a missing card. */
export function removeFromZone(s: GameState, id: CardId): void {
  const loc = findCard(s, id);
  switch (loc.zone) {
    case 'basic': throw new Error('the basic rules card cannot be moved');
    case 'hand': removeFrom(getPlayer(s, loc.player!).hand, id); break;
    case 'inPlay': removeFrom(getPlayer(s, loc.player!).inPlay, id); break;
    case 'deck': removeFrom(s.deck, id); break;
    case 'discard': removeFrom(s.discard, id); break;
    case 'rules': removeFrom(s.rules, id); break;
    case 'goals': removeFrom(s.goals, id); break;
    case 'staging': removeFrom(s.staging, id); break;
    case 'resolving': removeFrom(s.resolving, id); break;
  }
}

/** Puts a card that "would go to a hand" into p's hand, or in front of p if it is a Creeper (no replacement). */
export function placeCardFor(s: GameState, p: PlayerId, id: CardId): void {
  const pl = getPlayer(s, p);
  if (isType(id, 'creeper')) pl.inPlay.push(id);
  else pl.hand.push(id);
}

/**
 * Takes the top card, reshuffling the discard pile into the deck if needed. Null if both are empty.
 * The card is in no zone until the caller places it. A Creeper is not replaced (drawCards does that).
 */
export function takeTop(s: GameState): CardId | null {
  if (s.deck.length === 0) {
    if (s.discard.length === 0) return null;
    s.deck = s.discard;
    s.discard = [];
    shuffle(s, s.deck);
  }
  return s.deck.shift() ?? null;
}

/**
 * Draws n cards for p into `to`. A drawn Creeper goes in front of p and is replaced (spec 6.3).
 * Returns the cards that went to `to`. Stops early when deck and discard are both empty.
 */
export function drawCards(s: GameState, p: PlayerId, n: number, to: 'hand' | 'staging'): CardId[] {
  const pl = getPlayer(s, p);
  const got: CardId[] = [];
  while (got.length < n) {
    const id = takeTop(s);
    if (id === null) break;
    if (isType(id, 'creeper')) { pl.inPlay.push(id); continue; }
    if (to === 'hand') pl.hand.push(id); else s.staging.push(id);
    got.push(id);
  }
  return got;
}

/**
 * Taxes + Gold in the same inPlay: both discarded. Curse + Potion: Curse discarded. Checks every player.
 * Returns true if it discarded anything.
 */
export function applyCreeperPassives(s: GameState): boolean {
  let changed = false;
  for (const pl of s.players) {
    if (pl.inPlay.includes('c-taxes') && pl.inPlay.includes('k-gold')) {
      changed = true;
      removeFrom(pl.inPlay, 'c-taxes');
      removeFrom(pl.inPlay, 'k-gold');
      s.discard.push('c-taxes', 'k-gold');
    }
    if (pl.inPlay.includes('c-curse') && pl.inPlay.includes('k-potion')) {
      changed = true;
      removeFrom(pl.inPlay, 'c-curse');
      s.discard.push('c-curse');
    }
  }
  return changed;
}
