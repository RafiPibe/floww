// One shared tick for every countdown and time check on the table. A single interval runs while at least one
// component listens and stops when the last one leaves. Components read the server's clock through a
// selector, so they render again only when the value they show changes (for example the whole second).
import { useSyncExternalStore } from 'react';
import { serverNow } from '../lib/api.ts';

export const TICK_MS = 250;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let current = 0;

function tick(): void {
  current = serverNow();
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    current = serverNow();
    timer = setInterval(tick, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** The server time as of the last tick; before the first listener it is read fresh. */
function read(): number {
  if (timer === null) current = serverNow();
  return current;
}

/**
 * Reads the server's clock in a component. `select` must return a plain value (a number, string or boolean),
 * so the component renders again only when that value changes.
 */
export function useServerTime<T extends string | number | boolean | null>(select: (now: number) => T): T {
  return useSyncExternalStore(subscribe, () => select(read()));
}

/** "m:ss" for a number of whole seconds. */
export function formatSeconds(total: number): string {
  const s = Math.max(0, Math.floor(total));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Whole seconds left until a deadline, rounded up, never below 0. */
export function secondsLeft(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}
