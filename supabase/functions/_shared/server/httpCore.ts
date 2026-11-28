// Pure parts of the HTTP layer: CORS headers, the result to status mapping, bearer token parsing and
// unbiased random letters. No npm or Deno imports, so Vitest and tsc cover this module; http.ts holds the
// Deno glue.
import type { HandlerResult } from './types.ts';

export const CORS_HEADERS: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export interface Reply {
  status: number;
  body: unknown;
}

/** 200 for ok, 409 for stale-version, 500 for server-error, 400 for every other error. */
export function statusFor(result: HandlerResult<unknown>): number {
  if (result.ok) return 200;
  if (result.error === 'stale-version') return 409;
  if (result.error === 'server-error') return 500;
  return 400;
}

/**
 * The HTTP reply for a handler result. The body is the HandlerResult itself, { ok: true, data } or
 * { ok: false, error }, so clients can share the type.
 */
export function replyFor(result: HandlerResult<unknown>): Reply {
  if (!result.ok) return { status: statusFor(result), body: { ok: false, error: result.error } };
  return { status: 200, body: { ok: true, data: result.data } };
}

export const SERVER_ERROR: Reply = { status: 500, body: { ok: false, error: 'server-error' } };
export const UNAUTHORIZED: Reply = { status: 401, body: { ok: false, error: 'unauthorized' } };
export const METHOD_NOT_ALLOWED: Reply = { status: 405, body: { ok: false, error: 'method-not-allowed' } };
export const BAD_REQUEST: Reply = { status: 400, body: { ok: false, error: 'bad-request' } };

/** The token from an "Authorization: Bearer <token>" header, or null when the header is missing or malformed. */
export function bearerToken(header: string | null): string | null {
  if (header === null) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header.trim());
  return m ? m[1]! : null;
}

/**
 * n letters drawn uniformly from alphabet. Bytes at or above the largest multiple of the alphabet length
 * are thrown away (rejection sampling), so no letter is more likely than another.
 */
export function randomLetters(n: number, alphabet: string, randomBytes: (count: number) => Uint8Array): string {
  const size = alphabet.length;
  if (size < 1 || size > 256) throw new Error('randomLetters: alphabet must have 1 to 256 letters');
  const limit = 256 - (256 % size);
  let out = '';
  while (out.length < n) {
    for (const b of randomBytes(Math.max(n - out.length, 8))) {
      if (b >= limit) continue;
      out += alphabet[b % size];
      if (out.length === n) break;
    }
  }
  return out;
}
