import { describe, expect, test } from 'vitest';
import { CODE_ALPHABET } from '../../supabase/functions/_shared/server/codes.ts';
import {
  CORS_HEADERS, METHOD_NOT_ALLOWED, SERVER_ERROR, UNAUTHORIZED, authFailure, bearerToken, defaultSecret, randomLetters,
  replyFor, responseInit, statusFor,
} from '../../supabase/functions/_shared/server/httpCore.ts';

describe('statusFor and replyFor', () => {
  test('ok is 200 with the data', () => {
    expect(statusFor({ ok: true, data: { version: 3 } })).toBe(200);
    expect(replyFor({ ok: true, data: { version: 3 } })).toEqual({ status: 200, body: { ok: true, data: { version: 3 } } });
  });

  test('stale-version is 409', () => {
    expect(replyFor({ ok: false, error: 'stale-version' })).toEqual({ status: 409, body: { ok: false, error: 'stale-version' } });
  });

  test('server-error is 500 and rule or lobby errors are 400', () => {
    expect(statusFor({ ok: false, error: 'server-error' })).toBe(500);
    for (const error of ['bad-request', 'not-found', 'not-host', 'room-full', 'wrong-status', 'too-early'] as const) {
      expect(replyFor({ ok: false, error })).toEqual({ status: 400, body: { ok: false, error } });
    }
  });

  test('the generic server error carries no details', () => {
    expect(SERVER_ERROR).toEqual({ status: 500, body: { ok: false, error: 'server-error' } });
  });

  test('CORS headers allow any origin, the client headers and POST', () => {
    expect(CORS_HEADERS['Access-Control-Allow-Origin']).toBe('*');
    expect(CORS_HEADERS['Access-Control-Allow-Headers']).toBe('authorization, x-client-info, apikey, content-type');
    expect(CORS_HEADERS['Access-Control-Allow-Methods']).toContain('POST');
  });

  test('every response exposes the Date header so clients can read the server clock', () => {
    expect(CORS_HEADERS['Access-Control-Expose-Headers']).toBe('Date');
    const replies = [
      replyFor({ ok: true, data: { version: 1 } }),
      replyFor({ ok: false, error: 'bad-name' }),
      replyFor({ ok: false, error: 'stale-version' }),
      SERVER_ERROR,
      UNAUTHORIZED,
      METHOD_NOT_ALLOWED,
    ];
    for (const r of replies) {
      const init = responseInit(r);
      expect(init.status).toBe(r.status);
      expect(init.headers['Access-Control-Expose-Headers']).toBe('Date');
      expect(init.headers['Access-Control-Allow-Origin']).toBe('*');
      expect(init.headers['Content-Type']).toBe('application/json');
    }
  });
});

describe('bearerToken', () => {
  test('reads the token from a Bearer header, any case', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(bearerToken('bearer   tok ')).toBe('tok');
  });

  test('null for a missing, empty or other scheme header', () => {
    expect(bearerToken(null)).toBeNull();
    expect(bearerToken('')).toBeNull();
    expect(bearerToken('Bearer')).toBeNull();
    expect(bearerToken('Bearer ')).toBeNull();
    expect(bearerToken('Basic abc')).toBeNull();
    expect(bearerToken('Bearer a b')).toBeNull();
  });
});

describe('randomLetters', () => {
  /** A byte source that replays a fixed list, then repeats its last byte. */
  const bytesFrom = (list: number[]) => {
    let i = 0;
    return (count: number) => Uint8Array.from({ length: count }, () => list[Math.min(i++, list.length - 1)]!);
  };

  test('maps bytes below the limit to letters', () => {
    // 24 letters: limit 240. 0 -> A, 23 -> Z, 24 -> A, 239 -> Z.
    expect(randomLetters(4, CODE_ALPHABET, bytesFrom([0, 23, 24, 239]))).toBe('AZAZ');
  });

  test('skips bytes at or above the limit', () => {
    expect(randomLetters(3, CODE_ALPHABET, bytesFrom([240, 255, 1, 250, 2, 3]))).toBe('BCD');
  });

  test('returns exactly n letters from the alphabet', () => {
    const real = (count: number) => Uint8Array.from({ length: count }, () => Math.floor(Math.random() * 256));
    for (let i = 0; i < 200; i++) {
      const code = randomLetters(5, CODE_ALPHABET, real);
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ]{5}$/);
    }
  });

  test('every byte value below the limit is used, each letter equally often', () => {
    const counts = new Map<string, number>();
    const all = Array.from({ length: 256 }, (_, b) => b);
    const s = randomLetters(240, CODE_ALPHABET, bytesFrom(all));
    for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    expect(counts.size).toBe(24);
    for (const n of counts.values()) expect(n).toBe(10);
  });

  test('zero letters is the empty string', () => {
    expect(randomLetters(0, CODE_ALPHABET, bytesFrom([0]))).toBe('');
  });
});

describe('defaultSecret', () => {
  test('reads the default key from the JSON object', () => {
    expect(defaultSecret('{"default":"sb_secret_x","other":"y"}')).toBe('sb_secret_x');
  });

  test('null when there is no usable default key', () => {
    expect(defaultSecret('{"other":"y"}')).toBeNull();
    expect(defaultSecret('{"default":""}')).toBeNull();
    expect(defaultSecret('{"default":5}')).toBeNull();
    expect(defaultSecret('["sb_secret_x"]')).toBeNull();
    expect(defaultSecret('null')).toBeNull();
  });

  test('malformed JSON throws a fixed message that does not contain the value', () => {
    const raw = 'sb_secret_SHOULD_NOT_LEAK';
    let caught: unknown;
    try {
      defaultSecret(raw);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    const err = caught as Error;
    expect(err.message).toBe('SUPABASE_SECRET_KEYS is not valid JSON');
    expect(String(err.stack)).not.toContain('SHOULD_NOT_LEAK');
    expect(err.cause).toBeUndefined();
  });
});

describe('authFailure', () => {
  test('4xx from Auth is unauthorized', () => {
    for (const status of [400, 401, 403, 404, 422]) expect(authFailure(status)).toBe('unauthorized');
  });

  test('rate limiting, 5xx and unknown failures are server errors', () => {
    for (const status of [429, 500, 502, 503, undefined]) expect(authFailure(status)).toBe('server-error');
  });
});
