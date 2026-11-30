// The room heartbeat: updates my room_players.last_seen now and every 20 seconds while a room is open. It
// keeps running in a hidden tab (Presence shows who is online), but browsers slow timers there, so one beat
// also goes out as soon as the tab is shown again. Call stop() when the room closes. Each beat also tells the
// connection banner whether the server answered, so the banner clears on its own.
import { noteReachable, noteResult, noteUnreachable } from './health.ts';
import { supabase } from './supabase.ts';

interface RpcResult {
  error: { code?: string | null } | null;
  status?: number;
}

/**
 * Feeds one heartbeat result to the health tracker. A database error with a code is an answer; no status
 * (the fetch failed) or a 5xx with no code is the platform failing to reach the database.
 */
export function noteBeat(r: RpcResult): void {
  if (!r.error) return noteReachable();
  const status = r.status ?? 0;
  noteResult({ ok: false, error: status === 0 ? 'offline' : 'server-error', status, answered: Boolean(r.error.code) });
}

export const HEARTBEAT_MS = 20_000;

export function startHeartbeat(roomId: string): () => void {
  const beat = () => {
    // A failed beat is retried by the next one.
    Promise.resolve(supabase.rpc('heartbeat', { p_room: roomId })).then(
      (r) => noteBeat(r as RpcResult),
      () => noteUnreachable(),
    );
  };
  beat();
  const id = setInterval(beat, HEARTBEAT_MS);
  const onVisible = () => {
    if (document.visibilityState === 'visible') beat();
  };
  const doc = typeof document === 'undefined' ? null : document;
  doc?.addEventListener('visibilitychange', onVisible);
  return () => {
    clearInterval(id);
    doc?.removeEventListener('visibilitychange', onVisible);
  };
}
