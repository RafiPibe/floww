// The connection health tracker: offline at the first unreachable call, asleep after more than 15 s of
// unreachable calls with no success between, back to ok on any answer from the server.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FunctionsFetchError } from '@supabase/supabase-js';
import { fake } from './fakeSupabase.ts';

vi.mock('../../src/lib/supabase.ts', async () => (await import('./fakeSupabase.ts')).fakeModule);

import { callFunction } from '../../src/lib/api.ts';
import {
  ASLEEP_MS,
  ASLEEP_TEXT,
  healthStore,
  healthText,
  isUnreachable,
  noteReachable,
  noteResult,
  noteUnreachable,
  resetHealth,
  retry,
  setRetry,
} from '../../src/lib/health.ts';

const OFFLINE = { ok: false, error: 'offline', status: 0 } as const;
const status = () => healthStore.getState().status;

function setOnline(online: boolean) {
  vi.stubGlobal('navigator', { onLine: online });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  resetHealth();
  fake.reset();
  setOnline(true);
});

afterEach(() => {
  resetHealth();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('isUnreachable', () => {
  test('offline and 5xx are unreachable; answers from the server are not', () => {
    expect(isUnreachable(OFFLINE)).toBe(true);
    expect(isUnreachable({ ok: false, error: 'server-error', status: 503 })).toBe(true);
    expect(isUnreachable({ ok: false, error: 'server-error', status: 500 })).toBe(true);
    expect(isUnreachable({ ok: false, error: 'not-host', status: 403 })).toBe(false);
    expect(isUnreachable({ ok: false, error: 'stale-version', status: 409 })).toBe(false);
    expect(isUnreachable({ ok: true, data: null })).toBe(false);
  });
});

describe('health', () => {
  test('starts ok and turns offline at the first unreachable call', () => {
    expect(status()).toBe('ok');
    noteResult(OFFLINE);
    expect(status()).toBe('offline');
    expect(healthText('offline')).toBe('Cannot reach the server. Check your connection.');
  });

  test('turns asleep only after more than 15 s of unreachable calls', () => {
    noteResult(OFFLINE);
    vi.advanceTimersByTime(ASLEEP_MS - 1);
    noteResult({ ok: false, error: 'server-error', status: 503 });
    expect(status()).toBe('offline');
    vi.advanceTimersByTime(1);
    expect(status()).toBe('offline');
    vi.advanceTimersByTime(1);
    expect(status()).toBe('asleep');
    expect(healthText('asleep')).toBe(ASLEEP_TEXT);
    expect(ASLEEP_TEXT).toBe('The server is asleep. Try again in a minute.');
  });

  test('a success in between starts the 15 s again', () => {
    noteResult(OFFLINE);
    vi.advanceTimersByTime(10_000);
    noteResult({ ok: true, data: {} });
    expect(status()).toBe('ok');
    noteResult(OFFLINE);
    vi.advanceTimersByTime(10_000);
    expect(status()).toBe('offline');
    vi.advanceTimersByTime(6_000);
    expect(status()).toBe('asleep');
  });

  test('a 4xx answer means the server is awake', () => {
    noteResult(OFFLINE);
    noteResult({ ok: false, error: 'not-host', status: 403 });
    expect(status()).toBe('ok');
    vi.advanceTimersByTime(20_000);
    expect(status()).toBe('ok');
  });

  test('when the browser itself is offline it stays offline instead of asleep', () => {
    setOnline(false);
    noteUnreachable();
    vi.advanceTimersByTime(20_000);
    expect(status()).toBe('offline');
  });

  test('lookups outside callFunction feed it too', () => {
    noteUnreachable();
    expect(status()).toBe('offline');
    noteReachable();
    expect(status()).toBe('ok');
  });

  test('retry runs the last registered retry, and a disposed one no longer runs', () => {
    const first = vi.fn();
    const second = vi.fn();
    setRetry(first);
    const dispose = setRetry(second);
    retry();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    dispose();
    const reload = vi.fn();
    retry(reload);
    expect(second).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('callFunction feeds health', () => {
  test('a network failure turns it offline and a later success clears it', async () => {
    fake.invoke = async () => ({ data: null, error: new FunctionsFetchError(new TypeError('Failed to fetch')) });
    await callFunction('leave-room', { roomId: 'r' });
    expect(status()).toBe('offline');
    fake.invoke = async () => ({ data: { ok: true, data: { left: true } }, error: null });
    await callFunction('leave-room', { roomId: 'r' });
    expect(status()).toBe('ok');
  });
});
