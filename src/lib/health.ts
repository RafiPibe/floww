// Whether the server can be reached, for the one connection banner. Every callFunction result and every
// heartbeat feeds it, and so do lookups that read tables directly. An unreachable result (no network, or a
// 5xx from the platform with no answer from our own code) turns it 'offline'. A second unreachable result
// that comes more than 15 s after the first, with no answer in between, turns it 'asleep', because a paused
// free project fails exactly like that. Any answer from the server, even a refusal or our own server-error,
// means it is awake. The heartbeat runs every 20 s while a room is open, so it clears the banner on its own.
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';

/** Unreachable for longer than this, in ms, reads as a sleeping server. */
export const ASLEEP_MS = 15_000;

export const ASLEEP_TEXT = 'The server is asleep. Try again in a minute.';
export const OFFLINE_TEXT = 'Cannot reach the server. Check your connection.';

export type HealthStatus = 'ok' | 'offline' | 'asleep';

interface HealthState {
  status: HealthStatus;
  /** Epoch ms of the first unreachable result since the last answer, or null. */
  failingSince: number | null;
}

export const healthStore = createStore<HealthState>()(() => ({ status: 'ok', failingSince: null }));

let retryFn: (() => void) | null = null;

function browserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * A call result. `answered` is true when our own code answered (an envelope with an error code), so even a
 * 5xx then means the server is awake.
 */
type ResultLike = { ok: boolean; error?: string; status?: number; data?: unknown; answered?: boolean };

/** True for a call that never got an answer from our server: no network, or a bare 5xx from the platform. */
export function isUnreachable(result: ResultLike): boolean {
  if (result.ok) return false;
  if (result.error === 'offline') return true;
  return (result.status ?? 0) >= 500 && !result.answered;
}

/** Notes a failed attempt to reach the server. */
export function noteUnreachable(): void {
  const s = healthStore.getState();
  const now = Date.now();
  const since = s.failingSince ?? now;
  const asleep = now - since > ASLEEP_MS && !browserOffline();
  healthStore.setState({ status: asleep ? 'asleep' : 'offline', failingSince: since });
}

/** Notes any answer from the server. */
export function noteReachable(): void {
  const s = healthStore.getState();
  if (s.status !== 'ok' || s.failingSince !== null) healthStore.setState({ status: 'ok', failingSince: null });
}

/** Feeds one call result. */
export function noteResult(result: ResultLike): void {
  if (isUnreachable(result)) noteUnreachable();
  else noteReachable();
}

/**
 * Follows the browser's own online and offline events: going offline shows the banner at once, and coming
 * back online clears it (the next call or heartbeat shows it again if the server is still out of reach).
 * Returns a function that stops listening.
 */
export function watchBrowserConnection(): () => void {
  if (typeof window === 'undefined') return () => {};
  const offline = () => noteUnreachable();
  const online = () => noteReachable();
  window.addEventListener('offline', offline);
  window.addEventListener('online', online);
  return () => {
    window.removeEventListener('offline', offline);
    window.removeEventListener('online', online);
  };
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
  retryFn = null;
  healthStore.setState({ status: 'ok', failingSince: null });
}
