// Effective numbers: rule values with Fortune's Wheel and bonus rules applied (spec 6.5, 7.2).
import type { CardId, GameState, PlayerId, RuleGroup } from './types.ts';
import { card, isType } from './cards/index.ts';
import { activePlayers, getPlayer } from './zones.ts';

const WHEEL: CardId = 'r-fortunes-wheel';

/** Printed number i (default 0) of a card, +1 when Fortune's Wheel is in play (the wheel never raises itself). */
export function num(s: GameState, id: CardId, i?: number): number {
  const n = card(id).numbers?.[i ?? 0];
  if (n === undefined) throw new Error(`card has no number ${i ?? 0}: ${id}`);
  return n + (id !== WHEEL && s.rules.includes(WHEEL) ? 1 : 0);
}

function ruleInGroup(s: GameState, g: RuleGroup): CardId | undefined {
  return s.rules.find(id => card(id).group === g);
}

/** Keepers in front of p. Creepers do not count. */
export function keeperCount(s: GameState, p: PlayerId): number {
  return getPlayer(s, p).inPlay.filter(id => isType(id, 'keeper')).length;
}

/** Keeper counts of the other active players. */
function otherCounts(s: GameState, p: PlayerId): number[] {
  return activePlayers(s).filter(x => x.id !== p).map(x => keeperCount(s, x.id));
}

function strictlyFewest(s: GameState, p: PlayerId): boolean {
  const mine = keeperCount(s, p);
  const others = otherCounts(s, p);
  return others.length > 0 && others.every(n => mine < n);
}

function strictlyMost(s: GameState, p: PlayerId): boolean {
  const mine = keeperCount(s, p);
  const others = otherCounts(s, p);
  return others.length > 0 && others.every(n => mine > n);
}

function tavernActive(s: GameState): boolean {
  return s.rules.includes('r-tavern-night')
    && activePlayers(s).some(x => x.inPlay.includes('k-ale') || x.inPlay.includes('k-lute'));
}

/** Cards p draws at the start of a turn: Draw rule (or basic 1), plus Alms and Tavern Night. */
export function drawCount(s: GameState, p: PlayerId): number {
  const rule = ruleInGroup(s, 'draw');
  let n = rule ? num(s, rule) : 1;
  if (s.rules.includes('r-alms-for-the-poor') && strictlyFewest(s, p)) n += num(s, 'r-alms-for-the-poor');
  if (tavernActive(s)) n += num(s, 'r-tavern-night', 0);
  return n;
}

/** Normal plays p gets this turn: 'all' under Deeds Unbound, else Play rule (or basic 1) plus Royal Favor and Tavern Night. */
export function playLimit(s: GameState, p: PlayerId): number | 'all' {
  const rule = ruleInGroup(s, 'play');
  if (rule && card(rule).playAll) return 'all';
  let n = rule ? num(s, rule) : 1;
  if (s.rules.includes('r-royal-favor') && strictlyMost(s, p)) n += num(s, 'r-royal-favor');
  if (tavernActive(s)) n += num(s, 'r-tavern-night', 1);
  return n;
}

export function handLimit(s: GameState): number | null {
  const rule = ruleInGroup(s, 'hand-limit');
  return rule ? num(s, rule) : null;
}

export function keeperLimit(s: GameState): number | null {
  const rule = ruleInGroup(s, 'keeper-limit');
  return rule ? num(s, rule) : null;
}

/** Cards Empty Pockets draws (3, or 4 with Fortune's Wheel); 0 when Empty Pockets is not in play. */
export function emptyPocketsCount(s: GameState): number {
  return s.rules.includes('r-empty-pockets') ? num(s, 'r-empty-pockets') : 0;
}
