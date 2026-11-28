// Seeded RNG (mulberry32). State is an unsigned 32-bit int stored in s.rng.
// Never use Math.random() in the rules module.
import type { GameState } from './types.ts';

export function seedRng(seed: number): number {
  return seed >>> 0;
}

/** Returns a float in [0, 1) and advances s.rng. */
export function nextFloat(s: GameState): number {
  const state = (s.rng + 0x6d2b79f5) >>> 0;
  s.rng = state;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Returns an integer in 0..n-1 and advances s.rng. */
export function randInt(s: GameState, n: number): number {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`randInt: n must be an integer >= 1, got ${n}`);
  return Math.floor(nextFloat(s) * n);
}

/** Fisher-Yates shuffle in place. Advances s.rng. */
export function shuffle<T>(s: GameState, arr: T[]): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(s, i + 1);
    const tmp = arr[i] as T;
    arr[i] = arr[j] as T;
    arr[j] = tmp;
  }
}
