// The connection health tracker: offline at the first unreachable result, asleep when another one comes
// more than 15 s later with no answer between, back to ok on any answer from the server or a heartbeat.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';
import { fake } from './fakeSupabase.ts';

vi.mock('../../src/lib/supabase.ts', async () => (await import('./fakeSupabase.ts')).fakeModule);

import { callFunction } from '../../src/lib/api.ts';
import { noteBeat, startHeartbeat } from '../../src/lib/heartbeat.ts';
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
  watchBrowserConnection,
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
    // Our own function answered with its server-error envelope: the server is awake.
    expect(isUnreachable({ ok: false, error: 'server-error', status: 500, answered: true })).toBe(false);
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

  test('turns asleep only when another unreachable result comes more than 15 s after the first', () => {
    noteResult(OFFLINE);
    vi.advanceTimersByTime(ASLEEP_MS);
    noteResult({ ok: false, error: 'server-error', status: 503 });
    expect(status()).toBe('offline');
    vi.advanceTimersByTime(1);
    noteResult(OFFLINE);
    expect(status()).toBe('asleep');
    expect(healthText('asleep')).toBe(ASLEEP_TEXT);
    expect(ASLEEP_TEXT).toBe('The server is asleep. Try again in a minute.');
  });

  test('one failure and then 20 s with no calls is not asleep', () => {
    noteResult({ ok: false, error: 'server-error', status: 503 });
    vi.advanceTimersByTime(20_000);
    expect(status()).toBe('offline');
  });

  test('a success in between starts the 15 s again', () => {
    noteResult(OFFLINE);
    vi.advanceTimersByTime(10_000);
    noteResult({ ok: true, data: {} });
    expect(status()).toBe('ok');
    noteResult(OFFLINE);
    vi.advanceTimersByTime(10_000);
    noteResult(OFFLINE);
    expect(status()).toBe('offline');
    vi.advanceTimersByTime(6_000);
    noteResult(OFFLINE);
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
    noteUnreachable();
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

describe('browser events', () => {
  test('offline shows the banner and online clears it', () => {
    vi.stubGlobal('window', new EventTarget());
    const stop = watchBrowserConnection();
    window.dispatchEvent(new Event('offline'));
    expect(status()).toBe('offline');
    window.dispatchEvent(new Event('online'));
    expect(status()).toBe('ok');
    stop();
    window.dispatchEvent(new Event('offline'));
    expect(status()).toBe('ok');
  });
});

describe('heartbeat feeds health', () => {
  test('a heartbeat that gets through clears the banner on its own', async () => {
    noteResult(OFFLINE);
    const stop = startHeartbeat('room-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.rpcCalls).toHaveLength(1);
    expect(status()).toBe('ok');
    stop();
  });

  test('a failed fetch or a bare 5xx is unreachable; a database error with a code is an answer', () => {
    noteBeat({ error: { message: 'Failed to fetch' } as never, status: 0 });
    expect(status()).toBe('offline');
    noteBeat({ error: { code: 'P0001' }, status: 500 });
    expect(status()).toBe('ok');
    noteBeat({ error: { code: null }, status: 503 });
    expect(status()).toBe('offline');
    noteBeat({ error: null, status: 204 });
    expect(status()).toBe('ok');
  });
});

describe('callFunction feeds health', () => {
  test('our own server-error envelope on a 500 counts as an answer', async () => {
    fake.invoke = async () => ({ data: null, error: new FunctionsFetchError(new TypeError('Failed to fetch')) });
    await callFunction('leave-room', { roomId: 'r' });
    expect(status()).toBe('offline');
    const response = new Response(JSON.stringify({ ok: false, error: 'server-error' }), { status: 500 });
    fake.invoke = async () => ({ data: null, error: new FunctionsHttpError(response), response });
    expect(await callFunction('leave-room', { roomId: 'r' })).toEqual({ ok: false, error: 'server-error', status: 500 });
    expect(status()).toBe('ok');
  });

  test('only { ok: false, error: string } is our envelope; another body with an error field is not', async () => {
    const platform = new Response(JSON.stringify({ error: 'not-gone', message: 'relay' }), { status: 400 });
    fake.invoke = async () => ({ data: null, error: new FunctionsHttpError(platform), response: platform });
    expect(await callFunction('remove-player', { roomId: 'r', target: 'b' })).toEqual({ ok: false, error: 'bad-request', status: 400 });
    const odd = new Response(JSON.stringify({ ok: false, error: 42 }), { status: 503 });
    fake.invoke = async () => ({ data: null, error: new FunctionsHttpError(odd), response: odd });
    expect(await callFunction('remove-player', { roomId: 'r', target: 'b' })).toEqual({ ok: false, error: 'server-error', status: 503 });
    expect(status()).toBe('offline');
    const ours = new Response(JSON.stringify({ ok: false, error: 'not-gone' }), { status: 400 });
    fake.invoke = async () => ({ data: null, error: new FunctionsHttpError(ours), response: ours });
    expect(await callFunction('remove-player', { roomId: 'r', target: 'b' })).toEqual({ ok: false, error: 'not-gone', status: 400 });
    expect(status()).toBe('ok');
  });

  test('waits for a sign-in in progress before calling the function, so the call carries a user token', async () => {
    let signedIn: (id: string) => void = () => {};
    fake.signIn = () => new Promise((r) => (signedIn = r));
    const invoke = vi.fn(async () => ({ data: { ok: true, data: { roomId: 'r' } }, error: null }));
    fake.invoke = invoke;
    const call = callFunction('create-room', { name: 'Ana' });
    await vi.advanceTimersByTimeAsync(50);
    expect(invoke).not.toHaveBeenCalled();
    signedIn('user-me');
    expect(await call).toEqual({ ok: true, data: { roomId: 'r' } });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  test('a sign-in that cannot reach the server gives offline; another sign-in failure gives server-error', async () => {
    const invoke = vi.fn(async () => ({ data: { ok: true, data: null }, error: null }));
    fake.invoke = invoke;
    fake.signIn = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await callFunction('create-room', { name: 'Ana' })).toEqual(OFFLINE);
    expect(status()).toBe('offline');
    const retryable = Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 });
    fake.signIn = async () => {
      throw retryable;
    };
    expect(await callFunction('create-room', { name: 'Ana' })).toEqual(OFFLINE);
    fake.signIn = async () => {
      throw Object.assign(new Error('Anonymous sign-ins are disabled'), { name: 'AuthApiError', status: 422 });
    };
    expect(await callFunction('create-room', { name: 'Ana' })).toEqual({ ok: false, error: 'server-error', status: 0 });
    expect(invoke).not.toHaveBeenCalled();
  });

  test('a bare platform 503 counts as unreachable', async () => {
    const response = new Response('upstream down', { status: 503 });
    fake.invoke = async () => ({ data: null, error: new FunctionsHttpError(response), response });
    await callFunction('leave-room', { roomId: 'r' });
    expect(status()).toBe('offline');
  });

  test('a network failure turns it offline and a later success clears it', async () => {
    fake.invoke = async () => ({ data: null, error: new FunctionsFetchError(new TypeError('Failed to fetch')) });
    await callFunction('leave-room', { roomId: 'r' });
    expect(status()).toBe('offline');
    fake.invoke = async () => ({ data: { ok: true, data: { left: true } }, error: null });
    await callFunction('leave-room', { roomId: 'r' });
    expect(status()).toBe('ok');
  });
});
