// Win check (spec 7.4).
import type { CardId, GameState, PlayerId } from './types.ts';
import { card, isType } from './cards/index.ts';
import { getPlayer } from './zones.ts';
import { keeperCount } from './numbers.ts';

/**
 * True when p meets the goal and is not blocked by a Creeper.
 * A Creeper blocks unless the goal is a pair that names it. Dragon's Hoard's 5 is fixed (not a Fortune's Wheel number).
 */
export function meetsGoal(s: GameState, p: PlayerId, goalId: CardId): boolean {
  const req = card(goalId).goal;
  if (!req) throw new Error(`not a goal: ${goalId}`);
  const inPlay = getPlayer(s, p).inPlay;
  const named: CardId[] = req.kind === 'pair' ? req.cards : [];
  if (inPlay.some(id => isType(id, 'creeper') && !named.includes(id))) return false;
  if (req.kind === 'pair') return req.cards.every(id => inPlay.includes(id));
  return keeperCount(s, p) >= req.min;
}

/** The winner, if any: the current player first, then active players in seat order after them. */
export function checkWin(s: GameState): PlayerId | null {
  if (s.goals.length === 0) return null;
  const start = s.players.findIndex(x => x.id === s.turn.player);
  const n = s.players.length;
  for (let k = 0; k < n; k++) {
    const pl = s.players[(start + k + n) % n]!;
    if (pl.removed) continue;
    if (s.goals.some(g => meetsGoal(s, pl.id, g))) return pl.id;
  }
  return null;
}
