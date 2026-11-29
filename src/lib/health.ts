// Whether the server can be reached, for the one connection banner. Every callFunction result feeds it, and
// so do lookups that read tables directly. An unreachable call (offline, or a 5xx) turns it 'offline'; when
// calls keep failing with no answer in between for more than 15 s it turns 'asleep', because a paused free
// project fails exactly like that. Any answer from the server, even a refusal, means it is awake again.
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';

/** Unreachable for longer than this, in ms, reads as a sleeping server. */
export const ASLEEP_MS = 15_000;

export const ASLEEP_TEXT = 'The server is asleep. Try again in a minute.';
export const OFFLINE_TEXT = 'Cannot reach the server. Check your connection.';

export type HealthStatus = 'ok' | 'offline' | 'asleep';

interface HealthState {
  status: HealthStatus;
  /** Epoch ms of the first unreachable call since the last answer, or null. */
  failingSince: number | null;
}

export const healthStore = createStore<HealthState>()(() => ({ status: 'ok', failingSince: null }));

let asleepTimer: ReturnType<typeof setTimeout> | null = null;
let retryFn: (() => void) | null = null;

function browserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function clearTimer(): void {
  if (asleepTimer) clearTimeout(asleepTimer);
  asleepTimer = null;
}

/** A callFunction result, or anything shaped like one. */
type ResultLike = { ok: boolean; error?: string; status?: number; data?: unknown };

/** True for a call that never got an answer from the server: no network, or a 5xx from the platform. */
export function isUnreachable(result: ResultLike): boolean {
  if (result.ok) return false;
  return result.error === 'offline' || (result.status ?? 0) >= 500;
}

/** Notes a failed attempt to reach the server. */
export function noteUnreachable(): void {
  const s = healthStore.getState();
  const now = Date.now();
  const since = s.failingSince ?? now;
  const asleep = now - since > ASLEEP_MS && !browserOffline();
  healthStore.setState({ status: asleep ? 'asleep' : 'offline', failingSince: since });
  if (asleep || asleepTimer) return;
  // Still failing once the streak is longer than ASLEEP_MS: the server is asleep.
  asleepTimer = setTimeout(() => {
    asleepTimer = null;
    const cur = healthStore.getState();
    if (cur.failingSince !== since) return;
    healthStore.setState({ status: browserOffline() ? 'offline' : 'asleep' });
  }, since + ASLEEP_MS + 1 - now);
}

/** Notes any answer from the server. */
export function noteReachable(): void {
  clearTimer();
  const s = healthStore.getState();
  if (s.status !== 'ok' || s.failingSince !== null) healthStore.setState({ status: 'ok', failingSince: null });
}

/** Feeds one callFunction result. */
export function noteResult(result: ResultLike): void {
  if (isUnreachable(result)) noteUnreachable();
  else noteReachable();
}

/**
 * Registers what Retry does: the lookup that just failed. The newest registration wins. The returned function
 * drops it again if it is still the current one.
 */
export function setRetry(fn: () => void): () => void {
  retryFn = fn;
  return () => {
    if (retryFn === fn) retryFn = null;
  };
}

function reloadPage(): void {
  window.location.reload();
}

/** Runs the registered retry, or reloads the view when there is none. */
export function retry(fallback: () => void = reloadPage): void {
  if (retryFn) retryFn();
  else fallback();
}

/** The banner sentence for a status, or null when all is well. */
export function healthText(status: HealthStatus): string | null {
  if (status === 'offline') return OFFLINE_TEXT;
  if (status === 'asleep') return ASLEEP_TEXT;
  return null;
}

export function useHealth(): HealthStatus {
  return useStore(healthStore, (s) => s.status);
}

/** Back to a clean state; for tests and a fresh page. */
export function resetHealth(): void {
  clearTimer();
  retryFn = null;
  healthStore.setState({ status: 'ok', failingSince: null });
}
