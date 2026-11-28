// Membership handlers: leave a room in any state, remove a player who has been gone for 10 minutes, and
// start a rematch. Presence itself (the heartbeat) is a Postgres function; this module only reads lastSeen.
import { createGame, MAX_PLAYERS, MIN_PLAYERS, removePlayer } from '../rules/index.ts';
import { CONNECTED_MS, GONE_MS } from './codes.ts';
import { buildCommit, lastSeqOf, memberOf } from './game.ts';
import type { Membership } from './game.ts';
import { leaveLobby, passHost } from './lobby.ts';
import type { Deps, GameCommit, GameRow, HandlerResult, RoomPlayerRow, ServerError } from './types.ts';

/** How many times leaving or removal re-reads and retries after losing a commit race. */
const COMMIT_ATTEMPTS = 3;

const fail = (error: ServerError): HandlerResult<never> => ({ ok: false, error });

function asRecord(body: unknown): Record<string, unknown> | null {
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

/** Seen within the last CONNECTED_MS (inclusive). */
export function isConnected(row: Pick<RoomPlayerRow, 'lastSeen'>, now: number): boolean {
  return now - row.lastSeen <= CONNECTED_MS;
}

/** Not seen for more than GONE_MS. Exactly GONE_MS is not gone yet. */
export function isGone(row: Pick<RoomPlayerRow, 'lastSeen'>, now: number): boolean {
  return now - row.lastSeen > GONE_MS;
}

/** memberOf, with 'not-found' for an unknown room and 'not-a-member' for a stranger or a player who left. */
async function member(d: Deps, roomId: string, user: string): Promise<Membership | ServerError> {
  const m = await memberOf(d, roomId, user);
  if (m) return m;
  return (await d.store.getRoom(roomId)) ? 'not-a-member' : 'not-found';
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

async function currentGame(d: Deps, m: Membership): Promise<GameRow> {
  const gameId = m.room.currentGameId;
  const game = gameId === null ? null : await d.store.getGame(gameId);
  if (!game) throw new Error(`room ${m.room.id} is playing but has no current game`);
  return game;
}

export async function leaveRoom(
  d: Deps, user: string, body: { roomId: unknown },
): Promise<HandlerResult<{ left: true }>> {
  const b = asRecord(body);
  if (!b || typeof b.roomId !== 'string') return fail('bad-request');
  const roomId = b.roomId;

  for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt++) {
    const m = await member(d, roomId, user);
    if (typeof m === 'string') return fail(m);
    if (m.room.status === 'lobby') return leaveLobby(d, user, roomId);
    if (m.room.status === 'finished') {
      await markLeft(d, m, user);
      return { ok: true, data: { left: true } };
    }
    const game = await currentGame(d, m);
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
    const m = await member(d, roomId, user);
    if (typeof m === 'string') return fail(m);
    if (!isConnected(m.me, d.now)) return fail('bad-request');
    if (m.room.status !== 'playing') return fail('wrong-status');
    const row = m.players.find(p => p.userId === target);
    if (!row || row.left || target === user) return fail('bad-request');
    if (!isGone(row, d.now)) return fail('not-gone');

    const game = await currentGame(d, m);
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
  const m = await member(d, b.roomId, user);
  if (typeof m === 'string') return fail(m);
  const { room } = m;
  if (room.hostId !== user) return fail('not-host');
  if (room.status !== 'finished') return fail('wrong-status');
  const seated = m.players.filter(p => !p.left).sort((x, y) => x.seat - y.seat);
  if (seated.length < MIN_PLAYERS || seated.length > MAX_PLAYERS) return fail('not-enough-players');

  const state = createGame(seated.map(p => ({ id: p.userId, name: p.name })), {
    seed: d.random.seed(), turnTimerMs: room.settings.turnTimerMs, now: d.now,
  });
  const gameId = d.random.uuid();
  const c = buildCommit(gameId, null, state, seated, 0);
  const row: GameRow = { id: gameId, roomId: room.id, state, version: state.version };
  const res = await d.store.createGame(row, c.views, c.log, { status: 'playing', currentGameId: gameId }, 'finished');
  if (res === 'wrong-status') return fail('wrong-status');
  return { ok: true, data: { gameId, version: state.version } };
}
