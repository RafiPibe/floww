// The room heartbeat: updates my room_players.last_seen now and every 20 seconds while a room is open. It
// keeps running in a hidden tab (Presence shows who is online); call stop() when the room closes.
import { supabase } from './supabase.ts';

export const HEARTBEAT_MS = 20_000;

export function startHeartbeat(roomId: string): () => void {
  const beat = () => {
    // A failed beat is retried by the next one.
    Promise.resolve(supabase.rpc('heartbeat', { p_room: roomId })).catch(() => {});
  };
  beat();
  const id = setInterval(beat, HEARTBEAT_MS);
  return () => clearInterval(id);
}
