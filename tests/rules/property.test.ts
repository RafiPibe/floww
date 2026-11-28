// Property test (Task 13): random full games keep the engine's invariants after every move.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { GameState, Move, PlayerId } from '../../supabase/functions/_shared/rules/types.ts';
import {
  applyMove, createGame, isType, legalMoves, removePlayer, resolveTimeout, toPlayerView,
} from '../../supabase/functions/_shared/rules/internal.ts';
import { cardLocations, countAllCards, hiddenIdsRegex, legalMovesForAnyone, seed4 } from './helpers.ts';

const MAX_MOVES = 2000;
const TIMEOUT_JUMP_CHANCE = 0.05;

/** Small local PRNG (mulberry32) for move choices, seeded from the fast-check value: every run replays. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rand: () => number, xs: readonly T[]): T {
  return xs[Math.floor(rand() * xs.length)]!;
}

function checkInvariants(s: GameState): void {
  expect(countAllCards(s)).toBe(101);
  expect([...cardLocations(s).values()].every(n => n === 1)).toBe(true);
  expect(s.players.every(p => p.hand.every(id => !isType(id, 'creeper')))).toBe(true);
  expect(s.ended !== null || legalMovesForAnyone(s).length > 0).toBe(true); // never stalls
  for (const p of s.players) expect(JSON.stringify(toPlayerView(s, p.id))).not.toMatch(hiddenIdsRegex(s, p.id));
  expect(JSON.parse(JSON.stringify(s))).toEqual(s);
}

/** removeChance: chance per move that a random player is removed. Low values give long games. */
interface RunOpts { timer: number | null; removeChance: number }

/** Plays one random game. Throws (with the seed and step in the message) on the first broken invariant. */
function playRandomGame(seed: number, playerCount: number, opts: RunOpts): void {
  const rand = prng(seed ^ 0x9e3779b9);
  const players = Array.from({ length: playerCount }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}` }));
  let now = 1_000_000;
  let s = createGame(players, { seed: seed4(seed), turnTimerMs: opts.timer, now });
  let step = 0;
  const check = (what: string) => {
    try {
      checkInvariants(s);
    } catch (e) {
      throw new Error(`seed=${seed} players=${playerCount} timer=${opts.timer} step=${step} after ${what}: ${(e as Error).message}`);
    }
  };
  check('createGame');

  for (step = 1; step <= MAX_MOVES && s.ended === null; step++) {
    now += 1000;

    if (rand() < opts.removeChance) {
      const active = s.players.filter(p => !p.removed);
      const victim = pick(rand, active).id;
      s = removePlayer(s, victim, now);
      check(`removePlayer(${victim})`);
      continue;
    }

    if (opts.timer !== null && rand() < TIMEOUT_JUMP_CHANCE) {
      now += 61_000;
      const t = resolveTimeout(s, now);
      if (t) {
        s = t;
        check('resolveTimeout');
        continue;
      }
    }

    const prompted = [...new Set(s.pending.map(pr => pr.player))];
    const actor: PlayerId = prompted.length > 0 ? pick(rand, prompted) : s.turn.player;
    let choices: Array<{ player: PlayerId; move: Move }> = legalMoves(s, actor).map(move => ({ player: actor, move }));
    if (choices.length === 0) choices = legalMovesForAnyone(s);
    const { player, move } = pick(rand, choices);
    const r = applyMove(s, player, move, now);
    if (!r.ok) {
      throw new Error(`seed=${seed} players=${playerCount} timer=${opts.timer} step=${step}: legal move rejected (${r.error}): ${player} ${JSON.stringify(move)}`);
    }
    s = r.state;
    check(`${player} ${JSON.stringify(move)}`);
  }
}

const gameArb = fc.record({ seed: fc.integer({ min: 0, max: 0x7fffffff }), players: fc.integer({ min: 2, max: 6 }) });

describe('property: random full games', () => {
  it('keeps every invariant, timer off (300 runs)', () => {
    fc.assert(fc.property(gameArb, ({ seed, players }) => { playRandomGame(seed, players, { timer: null, removeChance: 0.02 }); }), { numRuns: 300 });
  }, 600_000);

  it('keeps every invariant, timer on with timeouts (50 runs)', () => {
    fc.assert(fc.property(gameArb, ({ seed, players }) => { playRandomGame(seed, players, { timer: 60_000, removeChance: 0.02 }); }), { numRuns: 50 });
  }, 600_000);

  it('keeps every invariant in long games, removal chance 0.002 (60 runs)', () => {
    fc.assert(fc.property(gameArb, ({ seed, players }) => { playRandomGame(seed, players, { timer: null, removeChance: 0.002 }); }), { numRuns: 60 });
  }, 600_000);
});
