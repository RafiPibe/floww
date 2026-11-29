// Who may press Start. It mirrors the server's host rule (supabase/functions/_shared/server/lobby.ts) so the
// button shows for the same person the server will accept. The server stays the judge: a wrong guess here
// only changes who sees the button, never what is allowed.

/** A player seen within this many ms counts as connected, as on the server. */
export const CONNECTED_MS = 45_000;

export interface SeatInfo {
  userId: string;
  seat: number;
  /** Epoch ms of the last heartbeat. */
  lastSeen: number;
  left: boolean;
}

/**
 * The player the host role passes to: the next connected seat after the host (wrapping), failing that the
 * next seat that has not left. When the host is connected (or is the only one who could act) this is the
 * host's successor, so callers use canStart for the full rule.
 */
function successor(players: SeatInfo[], hostId: string, now: number): string | null {
  const sorted = [...players].sort((a, b) => a.seat - b.seat);
  const at = sorted.findIndex((p) => p.userId === hostId);
  const ordered = [...sorted.slice(at + 1), ...sorted.slice(0, Math.max(at, 0))];
  const rest = ordered.filter((p) => p.userId !== hostId && !p.left);
  const connected = rest.find((p) => now - p.lastSeen <= CONNECTED_MS);
  return (connected ?? rest[0])?.userId ?? null;
}

/** The user who sees Start: the host, or the successor when the host is left, missing or idle. */
export function pickStarter(players: SeatInfo[], hostId: string, now: number): string | null {
  const host = players.find((p) => p.userId === hostId);
  const absent = !host || host.left || now - host.lastSeen > CONNECTED_MS;
  return absent ? successor(players, hostId, now) : hostId;
}

/**
 * True when `me` sees Start. The server accepts the host at any time, so the host keeps the button even when
 * their own heartbeat looks stale; the successor gets it too once the host is absent.
 */
export function canStart(players: SeatInfo[], hostId: string, me: string | null, now: number): boolean {
  if (me === null) return false;
  return me === hostId || pickStarter(players, hostId, now) === me;
}
