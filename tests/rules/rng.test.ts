import { expect, test } from 'vitest';
import type { GameState, RngState } from '../../supabase/functions/_shared/rules/types.ts';
import { nextFloat, randInt, seedRng, shuffle } from '../../supabase/functions/_shared/rules/rng.ts';
import { createGame } from '../../supabase/functions/_shared/rules/index.ts';
import { CREEPER_CARDS } from '../../supabase/functions/_shared/rules/setup.ts';
import { seed4 } from './helpers.ts';

const fresh = (seed: RngState) => ({ rng: seedRng(seed) }) as GameState;
const isU32 = (x: number) => Number.isInteger(x) && x >= 0 && x <= 0xffffffff;

test('same seed gives same sequence', () => {
  const a = fresh([1, 2, 3, 42]), b = fresh([1, 2, 3, 42]);
  expect([nextFloat(a), nextFloat(a), nextFloat(a)]).toEqual([nextFloat(b), nextFloat(b), nextFloat(b)]);
});

test('different seeds differ, even in one word', () => {
  const a = fresh([1, 2, 3, 4]), b = fresh([1, 2, 3, 5]), c = fresh([2, 2, 3, 4]);
  const xa = [nextFloat(a), nextFloat(a), nextFloat(a)];
  const xb = [nextFloat(b), nextFloat(b), nextFloat(b)];
  const xc = [nextFloat(c), nextFloat(c), nextFloat(c)];
  expect(xa).not.toEqual(xb);
  expect(xa).not.toEqual(xc);
});

test('state is 4 uint32 words; nextFloat is in [0, 1) and advances state', () => {
  const s = fresh([123, 0, 0, 0]);
  for (let i = 0; i < 1000; i++) {
    const before = [...s.rng];
    const x = nextFloat(s);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThan(1);
    expect(s.rng).not.toEqual(before);
    expect(s.rng).toHaveLength(4);
    expect(s.rng.every(isU32)).toBe(true);
  }
  expect(JSON.parse(JSON.stringify(s.rng))).toEqual(s.rng);
});

test('randInt stays in range', () => {
  const s = fresh([99, 98, 97, 96]);
  const seen = new Set<number>();
  for (let i = 0; i < 1000; i++) {
    const r = randInt(s, 6);
    expect(Number.isInteger(r)).toBe(true);
    expect(r).toBeGreaterThanOrEqual(0);
    expect(r).toBeLessThanOrEqual(5);
    seen.add(r);
  }
  expect(seen.size).toBe(6);
});

test('shuffle keeps all items and is deterministic', () => {
  const base = Array.from({ length: 100 }, (_, i) => i);
  const x = [...base], y = [...base];
  shuffle(fresh([7, 7, 7, 7]), x);
  shuffle(fresh([7, 7, 7, 7]), y);
  expect(x).toEqual(y);
  expect([...x].sort((p, q) => p - q)).toEqual(base);
  expect(x).not.toEqual(base);
});

test('different 4-word seeds give different shuffles; the same seed replays identically', () => {
  const base = Array.from({ length: 100 }, (_, i) => i);
  const run = (seed: RngState) => { const a = [...base]; shuffle(fresh(seed), a); return a; };
  const seeds: RngState[] = [[0, 0, 0, 1], [0, 0, 1, 0], [0, 1, 0, 0], [1, 0, 0, 0], [0xffffffff, 1, 2, 3]];
  const outs = seeds.map(run);
  for (let i = 0; i < outs.length; i++) {
    expect(run(seeds[i]!)).toEqual(outs[i]);
    for (let j = i + 1; j < outs.length; j++) expect(outs[i]).not.toEqual(outs[j]);
  }
  const pl = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const g1 = createGame(pl, { seed: seed4(5), turnTimerMs: null, now: 0 });
  const g2 = createGame(pl, { seed: seed4(5), turnTimerMs: null, now: 0 });
  const g3 = createGame(pl, { seed: seed4(6), turnTimerMs: null, now: 0 });
  expect(g1).toEqual(g2);
  expect(g1.deck).not.toEqual(g3.deck);
});

test('seedRng normalizes each word to unsigned 32-bit and rejects bad seeds', () => {
  const s = seedRng([-1, 1.5e10, 0, 7]);
  expect(s).toHaveLength(4);
  expect(s.every(isU32)).toBe(true);
  expect(seedRng([-1, 0, 0, 0])).toEqual(seedRng([0xffffffff, 0, 0, 0]));
  expect(() => seedRng([1, 2, 3] as unknown as RngState)).toThrow(RangeError);
  expect(() => seedRng([1, 2, 3, Number.NaN])).toThrow(RangeError);
  expect(() => seedRng([1, 2, 3, 0.5])).toThrow(RangeError);
  expect(() => seedRng(42 as unknown as RngState)).toThrow(RangeError);
});

test('randInt throws RangeError for n < 1 or non-integer n', () => {
  const s = fresh([5, 5, 5, 5]);
  expect(() => randInt(s, 0)).toThrow(RangeError);
  expect(() => randInt(s, -3)).toThrow(RangeError);
  expect(() => randInt(s, 2.5)).toThrow(RangeError);
  expect(() => randInt(s, Number.NaN)).toThrow(RangeError);
});

test('a game without Creepers leaves out the Creepers, the Goal that needs one and the Creeper-only Actions', () => {
  expect([...CREEPER_CARDS].sort()).toEqual([
    'a-holy-water', 'a-pass-the-plague', 'c-curse', 'c-dragon', 'c-plague', 'c-taxes', 'g-slay-the-dragon',
  ]);
  const pl = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const all = (g: GameState) => [...g.deck, ...g.discard, ...g.rules, ...g.goals, ...g.players.flatMap(p => [...p.hand, ...p.inPlay])];
  const without = createGame(pl, { seed: seed4(5), turnTimerMs: null, now: 0, creepers: false });
  expect(all(without).filter(id => CREEPER_CARDS.has(id))).toEqual([]);
  const withThem = createGame(pl, { seed: seed4(5), turnTimerMs: null, now: 0 });
  expect(all(withThem).length - all(without).length).toBe(CREEPER_CARDS.size);
});
