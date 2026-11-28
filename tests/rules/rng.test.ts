import { expect, test } from 'vitest';
import type { GameState } from '../../supabase/functions/_shared/rules/types.ts';
import { nextFloat, randInt, seedRng, shuffle } from '../../supabase/functions/_shared/rules/rng.ts';

const fresh = (seed: number) => ({ rng: seedRng(seed) }) as GameState;

test('same seed gives same sequence', () => {
  const a = fresh(42), b = fresh(42);
  expect([nextFloat(a), nextFloat(a), nextFloat(a)]).toEqual([nextFloat(b), nextFloat(b), nextFloat(b)]);
});

test('different seeds differ', () => {
  const a = fresh(1), b = fresh(2);
  const xa = [nextFloat(a), nextFloat(a), nextFloat(a)];
  const xb = [nextFloat(b), nextFloat(b), nextFloat(b)];
  expect(xa).not.toEqual(xb);
});

test('nextFloat is in [0, 1) and advances state', () => {
  const s = fresh(123);
  for (let i = 0; i < 1000; i++) {
    const before = s.rng;
    const x = nextFloat(s);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThan(1);
    expect(s.rng).not.toBe(before);
    expect(Number.isInteger(s.rng) && s.rng >= 0 && s.rng <= 0xffffffff).toBe(true);
  }
});

test('randInt stays in range', () => {
  const s = fresh(99);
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
  shuffle(fresh(7), x);
  shuffle(fresh(7), y);
  expect(x).toEqual(y);
  expect([...x].sort((p, q) => p - q)).toEqual(base);
  expect(x).not.toEqual(base);
});

test('seedRng normalizes to unsigned 32-bit', () => {
  expect(seedRng(42)).toBe(42);
  expect(seedRng(-1)).toBe(0xffffffff);
});

test('randInt throws RangeError for n < 1 or non-integer n', () => {
  const s = fresh(5);
  expect(() => randInt(s, 0)).toThrow(RangeError);
  expect(() => randInt(s, -3)).toThrow(RangeError);
  expect(() => randInt(s, 2.5)).toThrow(RangeError);
  expect(() => randInt(s, Number.NaN)).toThrow(RangeError);
});
