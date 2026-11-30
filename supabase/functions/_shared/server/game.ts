// Game handlers: start a game, play a move, claim a timeout. Every game write goes through buildCommit, which
// turns a new engine state into player views and log rows for one all-or-nothing store write.
import {
  applyMove, createGame, isMove, MAX_PLAYERS, MIN_PLAYERS, publicLog, resolveTimeout, toPlayerView,
  TURN_TIMER_OPTIONS,
} from '../rules/index.ts';
import type { GameState } from '../rules/index.ts';
import type {
  Deps, GameCommit, GameRow, HandlerResult, LogRow, RoomPatch, RoomPlayerRow, RoomRow, ServerError,
} from './types.ts';
import { actsAsHost } from './lobby.ts';
import { asRecord, fail } from './util.ts';

export interface Membership {
  room: RoomRow;
  players: RoomPlayerRow[];
  me: RoomPlayerRow;
}

/** The room, its players and the caller's row, or an error: 'not-found' for an unknown room, 'not-a-member' otherwise. */
export async function access(d: Deps, roomId: string, user: string): Promise<Membership | ServerError> {
  const room = await d.store.getRoom(roomId);
  if (!room) return 'not-found';
  const players = await d.store.listPlayers(roomId);
  const me = players.find(p => p.userId === user);
  if (!me || me.left) return 'not-a-member';
  return { room, players, me };
}

/** The room, its players and the caller's row when the caller is a member who has not left, else null. */
export async function memberOf(d: Deps, roomId: string, user: string): Promise<Membership | null> {
  const m = await access(d, roomId, user);
  return typeof m === 'string' ? null : m;
}

/**
 * Everything one game write needs except the expected version. Views go to every room player who is in the
 * engine's player list (removed players included, so they see the end; a left room row still gets one).
 * Log rows cover entries with seq above lastSeq: a public row for each, plus a row for the owner of any
 * private text. An ended game finishes the room. `prev` is the state before the change, or null for a new game.
 */
export function buildCommit(
  gameId: string,
  prev: GameState | null,
  next: GameState,
  players: RoomPlayerRow[],
  lastSeq: number,
): Omit<GameCommit, 'expectedVersion'> {
  void prev;
  const inGame = new Set(next.players.map(p => p.id));
  const views = players
    .filter(p => inGame.has(p.userId))
    .map(p => ({ userId: p.userId, view: toPlayerView(next, p.userId) }));

  const publicText = new Map(publicLog(next).map(e => [e.seq, e.text]));
  const log: LogRow[] = [];
  for (const e of next.log) {
    if (e.seq <= lastSeq) continue;
    log.push({ seq: e.seq, forUser: null, text: publicText.get(e.seq) ?? e.text });
    if (e.private) log.push({ seq: e.seq, forUser: e.private.player, text: e.private.text });
  }

  const commit: Omit<GameCommit, 'expectedVersion'> = { gameId, state: next, views, log };
  if (next.ended !== null) commit.roomStatus = 'finished';
  return commit;
}

export async function startGame(
  d: Deps, user: string, body: { roomId: unknown; turnTimerMs?: unknown; creepers?: unknown },
): Promise<HandlerResult<{ gameId: string; version: number }>> {
  const b = asRecord(body);
  if (!b || typeof b.roomId !== 'string') return fail('bad-request');
  const rawTimer = b.turnTimerMs;
  if (rawTimer !== undefined && rawTimer !== null && (typeof rawTimer !== 'number' || !TURN_TIMER_OPTIONS.includes(rawTimer))) {
    return fail('bad-request');
  }
  if (b.creepers !== undefined && typeof b.creepers !== 'boolean') return fail('bad-request');

  const m = await access(d, b.roomId, user);
  if (typeof m === 'string') return fail(m);
  const { room } = m;
  if (!actsAsHost(room, m.players, user, d.now)) return fail('not-host');
  if (room.status !== 'lobby') return fail('wrong-status');
  const seated = m.players.filter(p => !p.left).sort((x, y) => x.seat - y.seat);
  if (seated.length < MIN_PLAYERS || seated.length > MAX_PLAYERS) return fail('not-enough-players');

  const turnTimerMs = rawTimer === undefined ? room.settings.turnTimerMs : (rawTimer as number | null);
  const creepers = typeof b.creepers === 'boolean' ? b.creepers : room.settings.creepers !== false;
  const state = createGame(seated.map(p => ({ id: p.userId, name: p.name })), {
    seed: d.random.seed(), turnTimerMs, now: d.now, creepers,
  });
  const gameId = d.random.uuid();
  const c = buildCommit(gameId, null, state, seated, 0);
  const row: GameRow = { id: gameId, roomId: room.id, state, version: state.version };
  const patch: RoomPatch = { status: 'playing', currentGameId: gameId, settings: { ...room.settings, turnTimerMs, creepers } };
  if (room.hostId !== user) patch.hostId = user;
  const res = await d.store.createGame(row, c.views, c.log, patch, 'lobby');
  if (res === 'wrong-status') return fail('wrong-status');
  return { ok: true, data: { gameId, version: state.version } };
}

/** The room's current game. Throws when a playing room has none, which only a broken store can cause. */
export async function currentGame(d: Deps, room: RoomRow): Promise<GameRow> {
  const gameId = room.currentGameId;
  const game = gameId === null ? null : await d.store.getGame(gameId);
  if (!game) throw new Error(`room ${room.id} is playing but has no current game`);
  return game;
}

/** Membership, a playing room, and its current game. */
async function loadPlaying(d: Deps, roomId: string, user: string): Promise<{ m: Membership; game: GameRow } | ServerError> {
  const m = await access(d, roomId, user);
  if (typeof m === 'string') return m;
  if (m.room.status !== 'playing') return 'wrong-status';
  return { m, game: await currentGame(d, m.room) };
}

/** The seq of the last log entry in a state read from the store, or 0 for an empty log. */
export function lastSeqOf(s: GameState): number {
  return s.log.at(-1)?.seq ?? 0;
}

/** Commits `next` over the stored game, then marks the caller as seen (best effort). */
async function commit(
  d: Deps, user: string, m: Membership, game: GameRow, next: GameState,
): Promise<HandlerResult<{ version: number }>> {
  const c = buildCommit(game.id, game.state, next, m.players, lastSeqOf(game.state));
  const res = await d.store.commitGame({ ...c, expectedVersion: game.version });
  if (res === 'stale-version') return fail('stale-version');
  try {
    await d.store.updatePlayer(m.room.id, user, { lastSeen: d.now });
  } catch {
    // The move is committed; a missed lastSeen update only delays presence.
  }
  return { ok: true, data: { version: next.version } };
}

export async function playMove(
  d: Deps, user: string, body: { roomId: unknown; expectedVersion: unknown; move: unknown },
): Promise<HandlerResult<{ version: number }>> {
  const b = asRecord(body);
  if (!b || typeof b.roomId !== 'string' || !Number.isInteger(b.expectedVersion) || (b.expectedVersion as number) < 0
    || !isMove(b.move)) {
    return fail('bad-request');
  }
  const loaded = await loadPlaying(d, b.roomId, user);
  if (typeof loaded === 'string') return fail(loaded);
  const { m, game } = loaded;
  if (game.version !== b.expectedVersion) return fail('stale-version');

  const r = applyMove(game.state, user, b.move, d.now);
  if (!r.ok) return fail(r.error);
  return commit(d, user, m, game, r.state);
}

export async function claimTimeout(
  d: Deps, user: string, body: { roomId: unknown },
): Promise<HandlerResult<{ version: number }>> {
  const b = asRecord(body);
  if (!b || typeof b.roomId !== 'string') return fail('bad-request');
  const loaded = await loadPlaying(d, b.roomId, user);
  if (typeof loaded === 'string') return fail(loaded);
  const { m, game } = loaded;

  const next = resolveTimeout(game.state, d.now);
  if (next === null) return fail('too-early');
  return commit(d, user, m, game, next);
}
