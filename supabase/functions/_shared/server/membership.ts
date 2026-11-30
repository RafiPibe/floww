// Membership handlers: leave a room in any state, remove a player who has been gone for 10 minutes, and
// start a rematch. Presence itself (the heartbeat) is a Postgres function; this module only reads lastSeen.
import { createGame, MAX_PLAYERS, MIN_PLAYERS, removePlayer } from '../rules/index.ts';
import { CONNECTED_MS, GONE_MS } from './codes.ts';
import { access, buildCommit, currentGame, lastSeqOf } from './game.ts';
import type { Membership } from './game.ts';
import { actsAsHost, leaveLobby, passHost } from './lobby.ts';
import type { Deps, GameCommit, GameRow, HandlerResult, RoomPatch, RoomPlayerRow } from './types.ts';
import { asRecord, fail } from './util.ts';

/** How many times leaving or removal re-reads and retries after losing a commit race. */
const COMMIT_ATTEMPTS = 3;

/** Seen within the last CONNECTED_MS (inclusive). */
export function isConnected(row: Pick<RoomPlayerRow, 'lastSeen'>, now: number): boolean {
  return now - row.lastSeen <= CONNECTED_MS;
}

/** Not seen for more than GONE_MS. Exactly GONE_MS is not gone yet. */
export function isGone(row: Pick<RoomPlayerRow, 'lastSeen'>, now: number): boolean {
  return now - row.lastSeen > GONE_MS;
}

/** The new host when `leaving` is the host and somebody else can take over, else undefined (no change). */
function hostAfter(m: Membership, leaving: string, now: number): string | undefined {
  if (m.room.hostId !== leaving) return undefined;
  return passHost(m.players, leaving, now) ?? undefined;
}

/** Marks a row left outside a game commit, and passes the host if that row held it. */
async function markLeft(d: Deps, m: Membership, leaving: string): Promise<void> {
  await d.store.updatePlayer(m.room.id, leaving, { left: true });
  const host = hostAfter(m, leaving, d.now);
  if (host !== undefined) await d.store.updateRoom(m.room.id, { hostId: host });
}

/**
 * Removes `leaving` from the room's current game and marks their row left in one commit, passing the host
 * when needed. When the engine has nothing to change (already removed, or the game is over) the row is
 * marked left without a game write. Returns the game version afterwards, or 'stale-version' when the commit
 * lost the race; the caller re-reads and tries again.
 */
async function removeFromGame(
  d: Deps, m: Membership, game: GameRow, leaving: string,
): Promise<number | 'stale-version'> {
  const next = removePlayer(game.state, leaving, d.now);
  if (next.version === game.state.version) {
    await markLeft(d, m, leaving);
    return game.version;
  }
  const c = buildCommit(game.id, game.state, next, m.players, lastSeqOf(game.state));
  const commit: GameCommit = { ...c, expectedVersion: game.version, leftUser: leaving };
  const host = hostAfter(m, leaving, d.now);
  if (host !== undefined) commit.hostId = host;
  const res = await d.store.commitGame(commit);
  return res === 'stale-version' ? 'stale-version' : next.version;
}

export async function leaveRoom(
  d: Deps, user: string, body: { roomId: unknown },
): Promise<HandlerResult<{ left: true }>> {
  const b = asRecord(body);
  if (!b || typeof b.roomId !== 'string') return fail('bad-request');
  const roomId = b.roomId;

  for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt++) {
    const m = await access(d, roomId, user);
    if (typeof m === 'string') return fail(m);
    if (m.room.status === 'lobby') {
      const r = await leaveLobby(d, user, roomId);
      // wrong-status means a start-game committed first: read again and leave the new game instead.
      if (!r.ok && r.error === 'wrong-status') continue;
      return r;
    }
    if (m.room.status === 'finished') {
      await markLeft(d, m, user);
      return { ok: true, data: { left: true } };
    }
    const game = await currentGame(d, m.room);
    const res = await removeFromGame(d, m, game, user);
    if (res !== 'stale-version') return { ok: true, data: { left: true } };
  }
  return fail('stale-version');
}

export async function removeGonePlayer(
  d: Deps, user: string, body: { roomId: unknown; target: unknown },
): Promise<HandlerResult<{ version: number }>> {
  const b = asRecord(body);
  if (!b || typeof b.roomId !== 'string' || typeof b.target !== 'string') return fail('bad-request');
  const roomId = b.roomId;
  const target = b.target;

  for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt++) {
    const m = await access(d, roomId, user);
    if (typeof m === 'string') return fail(m);
    if (!isConnected(m.me, d.now)) return fail('bad-request');
    if (m.room.status !== 'playing') return fail('wrong-status');
    if (target === user) return fail('bad-request');
    const row = m.players.find(p => p.userId === target);
    const game = await currentGame(d, m.room);
    if (!row || row.left) {
      // A row that is left or missing while the engine still lists the player as active (a leave that raced a
      // rematch or a start) would stall the game, so it can be removed at once, without the gone wait.
      const active = game.state.players.some(p => p.id === target && !p.removed);
      if (!active) {
        // On a retry this means a concurrent removal of the same target won the race: the work is done.
        if (attempt > 0) return { ok: true, data: { version: game.version } };
        return fail('bad-request');
      }
    } else if (!isGone(row, d.now)) {
      return fail('not-gone');
    }

    const res = await removeFromGame(d, m, game, target);
    if (res === 'stale-version') continue;
    try {
      await d.store.updatePlayer(roomId, user, { lastSeen: d.now });
    } catch {
      // The removal is committed; a missed lastSeen update only delays presence.
    }
    return { ok: true, data: { version: res } };
  }
  return fail('stale-version');
}

export async function rematch(
  d: Deps, user: string, body: { roomId: unknown },
): Promise<HandlerResult<{ gameId: string; version: number }>> {
  const b = asRecord(body);
  if (!b || typeof b.roomId !== 'string') return fail('bad-request');
  const m = await access(d, b.roomId, user);
  if (typeof m === 'string') return fail(m);
  const { room } = m;
  // When the host's row is left, missing or not connected, the player passHost picks may rematch and takes
  // over as host in the same write.
  if (!actsAsHost(room, m.players, user, d.now)) return fail('not-host');
  if (room.status !== 'finished') return fail('wrong-status');
  const seated = m.players.filter(p => !p.left).sort((x, y) => x.seat - y.seat);
  if (seated.length < MIN_PLAYERS || seated.length > MAX_PLAYERS) return fail('not-enough-players');

  const state = createGame(seated.map(p => ({ id: p.userId, name: p.name })), {
    seed: d.random.seed(), turnTimerMs: room.settings.turnTimerMs, now: d.now, creepers: room.settings.creepers !== false,
  });
  const gameId = d.random.uuid();
  const c = buildCommit(gameId, null, state, seated, 0);
  const row: GameRow = { id: gameId, roomId: room.id, state, version: state.version };
  const patch: RoomPatch = { status: 'playing', currentGameId: gameId };
  if (room.hostId !== user) patch.hostId = user;
  const res = await d.store.createGame(row, c.views, c.log, patch, 'finished');
  if (res === 'wrong-status') return fail('wrong-status');
  return { ok: true, data: { gameId, version: state.version } };
}
