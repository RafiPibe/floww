// Seeded RNG (sfc32). State is 4 unsigned 32-bit ints stored in s.rng (128 bits).
// 128 bits of state means a player cannot recover the seed from their opening hand by brute force, as they
// could with a 32-bit state. The backend must seed each game from crypto.getRandomValues(new Uint32Array(4)).
// Never use Math.random() in the rules module.
import type { GameState, RngState } from './types.ts';

/** Outputs thrown away after seeding, so similar seeds do not give similar first outputs. */
const WARM_UP = 15;

/** One sfc32 step: advances `st` in place and returns a uint32. */
function step(st: RngState): number {
  let [a, b, c, d] = st;
  const t = (((a + b) | 0) + d) | 0;
  d = (d + 1) | 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) | 0;
  c = (c << 21) | (c >>> 11);
  c = (c + t) | 0;
  st[0] = a >>> 0;
  st[1] = b >>> 0;
  st[2] = c >>> 0;
  st[3] = d >>> 0;
  return t >>> 0;
}

/**
 * Makes the RNG state from a seed of 4 integers (each taken mod 2^32). Throws RangeError for anything else.
 * The backend must pass 4 words from crypto.getRandomValues; tests may pass fixed values.
 */
export function seedRng(seed: RngState): RngState {
  if (!Array.isArray(seed) || seed.length !== 4 || !seed.every(x => Number.isInteger(x))) {
    throw new RangeError('seedRng: seed must be 4 integers (uint32 words)');
  }
  const st: RngState = [seed[0] >>> 0, seed[1] >>> 0, seed[2] >>> 0, seed[3] >>> 0];
  for (let i = 0; i < WARM_UP; i++) step(st);
  return st;
}

/** Returns a float in [0, 1) and advances s.rng. */
export function nextFloat(s: GameState): number {
  return step(s.rng) / 4294967296;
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
