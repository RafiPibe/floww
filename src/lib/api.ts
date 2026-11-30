// Calls to the eight Edge Functions, their error codes as friendly sentences, and the server clock offset.
import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';
import type { EngineError } from '../../supabase/functions/_shared/rules/types.ts';
import type { ServerError } from '../../supabase/functions/_shared/server/types.ts';
import { noteResult, OFFLINE_TEXT } from './health.ts';
import { ensureSignedIn, supabase } from './supabase.ts';

export type FunctionName =
  | 'create-room'
  | 'join-room'
  | 'start-game'
  | 'play-move'
  | 'claim-timeout'
  | 'leave-room'
  | 'remove-player'
  | 'rematch';

export type CallResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };

/** Every code a call can fail with: server and engine errors, the HTTP layer's two, and 'offline'. */
export type ErrorCode = ServerError | EngineError | 'unauthorized' | 'method-not-allowed' | 'offline';

const OFFLINE = { ok: false, error: 'offline', status: 0 } as const;

let offsetMs = 0;

/** Server time minus local time, in ms, from the last readable Date header; 0 until one was read. */
export function serverOffsetMs(): number {
  return offsetMs;
}

/** The best guess of the server's clock now, in epoch ms. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}

/**
 * Reads the Date header when the browser exposes it. Cross-origin responses hide it unless the server sends
 * Access-Control-Expose-Headers: Date, so the offset may stay 0. The header has whole seconds, so half a
 * second is added, and the local time is the midpoint of the request.
 */
function noteServerDate(response: Response | undefined, sentAt: number, receivedAt: number): void {
  const header = response?.headers?.get('Date');
  if (!header) return;
  const server = Date.parse(header);
  if (Number.isNaN(server)) return;
  offsetMs = server + 500 - (sentAt + receivedAt) / 2;
}

function codeForStatus(status: number): string {
  if (status === 401) return 'unauthorized';
  if (status === 405) return 'method-not-allowed';
  if (status === 409) return 'stale-version';
  if (status === 400) return 'bad-request';
  return 'server-error';
}

function isNetworkError(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name;
  return e instanceof FunctionsFetchError || e instanceof TypeError || name === 'FunctionsFetchError' || name === 'AuthRetryableFetchError';
}

/** The error code of our own { ok: false, error } envelope in a failed response, or null for any other body. */
async function readEnvelopeError(response: Response | undefined): Promise<string | null> {
  if (!response) return null;
  try {
    const body = (await response.json()) as { ok?: unknown; error?: unknown } | null;
    return body?.ok === false && typeof body.error === 'string' ? body.error : null;
  } catch {
    return null;
  }
}

/**
 * POSTs a JSON body to an Edge Function and unwraps the { ok, data | error } envelope. Every result also
 * tells the connection banner whether the server could be reached.
 */
export async function callFunction<T>(name: FunctionName, body: object): Promise<CallResult<T>> {
  const { result, answered } = await invoke<T>(name, body);
  noteResult({ ...result, answered });
  return result;
}

/** One call. `answered` is true when our own function code answered, with data or an error code. */
async function invoke<T>(name: FunctionName, body: object): Promise<{ result: CallResult<T>; answered: boolean }> {
  // Every function needs a user token. A call made before the anonymous sign-in has finished (Create room
  // pressed as Home opens) would go out with only the publishable key and come back 401, so it waits for the
  // sign-in first; ensureSignedIn shares one sign-in between callers.
  try {
    await ensureSignedIn();
  } catch (e) {
    if (isNetworkError(e)) return { result: OFFLINE, answered: false };
    return { result: { ok: false, error: 'server-error', status: 0 }, answered: false };
  }
  const sentAt = Date.now();
  let result: { data: unknown; error: unknown; response?: Response };
  try {
    result = (await supabase.functions.invoke(name, { body })) as typeof result;
  } catch (e) {
    if (isNetworkError(e)) return { result: OFFLINE, answered: false };
    return { result: { ok: false, error: 'server-error', status: 0 }, answered: false };
  }
  const { data, error } = result;
  const response =
    result.response ??
    (error instanceof FunctionsHttpError || error instanceof FunctionsRelayError ? (error.context as Response) : undefined);
  noteServerDate(response, sentAt, Date.now());

  if (!error) {
    const envelope = data as { ok?: unknown; data?: unknown; error?: unknown } | null;
    if (envelope?.ok === true) return { result: { ok: true, data: envelope.data as T }, answered: true };
    if (envelope?.ok === false && typeof envelope.error === 'string') {
      return { result: { ok: false, error: envelope.error, status: response?.status ?? 200 }, answered: true };
    }
    return { result: { ok: false, error: 'server-error', status: response?.status ?? 200 }, answered: false };
  }
  if (isNetworkError(error)) return { result: OFFLINE, answered: false };
  const status = response?.status ?? 0;
  const envelopeCode = await readEnvelopeError(response);
  return { result: { ok: false, error: envelopeCode ?? codeForStatus(status), status }, answered: envelopeCode !== null };
}

const MESSAGES: Record<ErrorCode, string> = {
  'bad-request': 'That request was not understood. Please try again.',
  'not-found': 'That room could not be found. Check the code.',
  'not-a-member': 'You are not in this room.',
  'not-host': 'Only the host can do that.',
  'room-full': 'This room is full.',
  'name-taken': 'Someone in this room already has that name.',
  'bad-name': 'Please choose a name of 1 to 20 characters.',
  'wrong-status': 'The game has already started or finished.',
  'not-enough-players': 'You need at least 2 players to start.',
  'stale-version': 'Someone moved first. The table has been refreshed.',
  'not-gone': 'That player was here recently, so they cannot be removed yet.',
  'too-early': 'The timer has not run out yet.',
  'too-many-rooms': 'You are already in 3 open rooms. Leave one first.',
  'server-error': 'Something went wrong on the server. Please try again.',
  'game-over': 'The game is over.',
  'not-your-turn': 'It is not your turn.',
  'card-not-in-hand': 'That card is no longer in your hand.',
  'must-answer-prompt': 'Answer the open choice first.',
  'prompt-not-found': 'That choice is no longer open.',
  'invalid-choice': 'That choice is not allowed.',
  'plays-remaining': 'You still have plays left this turn.',
  'no-plays-left': 'You have no plays left this turn.',
  'rule-not-in-play': 'That rule is not in play.',
  'once-per-turn-used': 'You have already used that this turn.',
  'must-play-random': 'Your first play must be a random card from your hand.',
  'player-removed': 'You have been removed from this game.',
  'wrong-phase': 'You cannot do that right now.',
  unauthorized: 'Your session has expired. Reload the page to sign in again.',
  'method-not-allowed': 'That request was not allowed.',
  offline: OFFLINE_TEXT,
};

const GENERIC = 'Something went wrong. Please try again.';

/** A short sentence for an error code; unknown codes get a generic sentence. */
export function errorMessage(code: string): string {
  return Object.prototype.hasOwnProperty.call(MESSAGES, code) ? MESSAGES[code as ErrorCode] : GENERIC;
}
