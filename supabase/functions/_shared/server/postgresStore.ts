// Store on supabase-js, used by the Edge Functions with the secret key client. Plain reads and writes go
// through PostgREST; the all or nothing writes call the create_game, commit_game and leave_lobby Postgres
// functions, and countLiveRooms calls count_live_rooms.
// Rows are snake_case with timestamptz columns; the Store types are camelCase with epoch milliseconds.
// Semantics follow memoryStore.ts.
import type { PostgrestError, SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type { GameState, PlayerView } from '../rules/index.ts';
import { StoreConflict } from './types.ts';
import type {
  GameCommit, GameRow, LogRow, RoomPatch, RoomPlayerRow, RoomRow, RoomStatus, Store,
} from './types.ts';

interface DbRoom {
  id: string;
  code: string;
  host_id: string;
  status: RoomStatus;
  settings: { turnTimerMs: number | null; creepers?: boolean };
  current_game_id: string | null;
  created_at: string;
}

interface DbPlayer {
  room_id: string;
  user_id: string;
  name: string;
  seat: number;
  last_seen: string;
  left_at: string | null;
}

interface DbGame {
  id: string;
  room_id: string;
  state: GameState;
  version: number;
}

const ROOM_COLUMNS = 'id, code, host_id, status, settings, current_game_id, created_at';
const PLAYER_COLUMNS = 'room_id, user_id, name, seat, last_seen, left_at';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ids come from request bodies. Postgres rejects a malformed uuid with an error, where MemoryStore simply
 * finds nothing, so reads and writes by id treat a malformed id as no match.
 */
const isUuid = (s: string): boolean => UUID.test(s);

const iso = (ms: number): string => new Date(ms).toISOString();

function epoch(ts: string): number {
  const ms = Date.parse(ts);
  if (Number.isNaN(ms)) throw new Error(`postgresStore: bad timestamp ${ts}`);
  return ms;
}

function toRoom(r: DbRoom): RoomRow {
  return {
    id: r.id,
    code: r.code,
    hostId: r.host_id,
    status: r.status,
    settings: r.settings,
    currentGameId: r.current_game_id,
    createdAt: epoch(r.created_at),
  };
}

function toPlayer(p: DbPlayer): RoomPlayerRow {
  return {
    roomId: p.room_id,
    userId: p.user_id,
    name: p.name,
    seat: p.seat,
    lastSeen: epoch(p.last_seen),
    left: p.left_at !== null,
  };
}

/** The snake_case columns for a room patch. id and code never change, so they are dropped. */
function roomColumns(patch: RoomPatch): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (patch.hostId !== undefined) out.host_id = patch.hostId;
  if (patch.status !== undefined) out.status = patch.status;
  if (patch.settings !== undefined) out.settings = patch.settings;
  if (patch.currentGameId !== undefined) out.current_game_id = patch.currentGameId;
  if (patch.createdAt !== undefined) out.created_at = iso(patch.createdAt);
  return out;
}

/** An Error that keeps the PostgREST code, message and details for the function logs. */
function dbError(where: string, e: PostgrestError): Error {
  return new Error(`${where}: ${e.code} ${e.message}${e.details ? ` (${e.details})` : ''}`);
}

/** True when the error is this SQLSTATE and its message or details name this constraint or index. */
function violates(e: PostgrestError, code: string, constraint: string): boolean {
  if (e.code !== code) return false;
  const quoted = `"${constraint}"`;
  return (e.message ?? '').includes(quoted) || (e.details ?? '').includes(quoted);
}

export class PostgresStore implements Store {
  constructor(private readonly db: SupabaseClient) {}

  async getRoom(id: string): Promise<RoomRow | null> {
    if (!isUuid(id)) return null;
    const { data, error } = await this.db.from('rooms').select(ROOM_COLUMNS).eq('id', id).maybeSingle();
    if (error) throw dbError('getRoom', error);
    return data ? toRoom(data as DbRoom) : null;
  }

  async getRoomByCode(code: string): Promise<RoomRow | null> {
    const { data, error } = await this.db.from('rooms').select(ROOM_COLUMNS).eq('code', code).maybeSingle();
    if (error) throw dbError('getRoomByCode', error);
    return data ? toRoom(data as DbRoom) : null;
  }

  async insertRoom(row: RoomRow): Promise<void> {
    const { error } = await this.db.from('rooms').insert({
      id: row.id,
      code: row.code,
      host_id: row.hostId,
      status: row.status,
      settings: row.settings,
      current_game_id: row.currentGameId,
      created_at: iso(row.createdAt),
    });
    if (!error) return;
    if (violates(error, '23505', 'rooms_code_key')) throw new StoreConflict('code-taken');
    throw dbError('insertRoom', error);
  }

  async updateRoom(id: string, patch: RoomPatch): Promise<void> {
    const cols = roomColumns(patch);
    if (!isUuid(id) || Object.keys(cols).length === 0) return;
    const { error } = await this.db.from('rooms').update(cols).eq('id', id);
    if (error) throw dbError('updateRoom', error);
  }

  async listPlayers(roomId: string): Promise<RoomPlayerRow[]> {
    if (!isUuid(roomId)) return [];
    const { data, error } = await this.db
      .from('room_players').select(PLAYER_COLUMNS).eq('room_id', roomId).order('seat', { ascending: true });
    if (error) throw dbError('listPlayers', error);
    return (data as DbPlayer[]).map(toPlayer);
  }

  async insertPlayer(row: RoomPlayerRow): Promise<void> {
    if (!isUuid(row.roomId)) throw new Error('unknown-room');
    const { error } = await this.db.from('room_players').insert({
      room_id: row.roomId,
      user_id: row.userId,
      name: row.name,
      seat: row.seat,
      last_seen: iso(row.lastSeen),
      left_at: row.left ? iso(row.lastSeen) : null,
    });
    if (!error) return;
    // Raised by the room_players_require_lobby trigger, before any unique index is checked.
    if (error.code === 'P0001' && error.message === 'room-not-lobby') throw new StoreConflict('not-lobby');
    if (violates(error, '23505', 'room_players_pkey')) throw new StoreConflict('already-member');
    if (violates(error, '23505', 'room_players_seat_key')) throw new StoreConflict('seat-taken');
    if (violates(error, '23505', 'room_players_name_key')) throw new StoreConflict('name-taken');
    if (violates(error, '23503', 'room_players_room_id_fkey')) throw new Error('unknown-room');
    throw dbError('insertPlayer', error);
  }

  /**
   * left: true sets left_at to the given lastSeen, or to the current time when the patch has none.
   * left: false clears it.
   */
  async updatePlayer(
    roomId: string, userId: string, patch: Partial<Pick<RoomPlayerRow, 'lastSeen' | 'left'>>,
  ): Promise<void> {
    if (!isUuid(roomId) || !isUuid(userId)) return;
    const cols: Record<string, unknown> = {};
    if (patch.lastSeen !== undefined) cols.last_seen = iso(patch.lastSeen);
    if (patch.left !== undefined) {
      cols.left_at = patch.left ? (patch.lastSeen !== undefined ? iso(patch.lastSeen) : new Date().toISOString()) : null;
    }
    if (Object.keys(cols).length === 0) return;
    const { error } = await this.db.from('room_players').update(cols).eq('room_id', roomId).eq('user_id', userId);
    if (error) throw dbError('updatePlayer', error);
  }

  async deletePlayer(roomId: string, userId: string): Promise<void> {
    if (!isUuid(roomId) || !isUuid(userId)) return;
    const { error } = await this.db.from('room_players').delete().eq('room_id', roomId).eq('user_id', userId);
    if (error) throw dbError('deletePlayer', error);
  }

  async leaveLobby(roomId: string, userId: string, now: number): Promise<'ok' | 'wrong-status' | 'not-a-member'> {
    if (!isUuid(roomId) || !isUuid(userId)) return 'not-a-member';
    const { data, error } = await this.db.rpc('leave_lobby', { p_room: roomId, p_user: userId, p_now: iso(now) });
    if (error) throw dbError('leaveLobby', error);
    if (data === 'ok' || data === 'wrong-status' || data === 'not-a-member') return data;
    throw new Error(`leaveLobby: unexpected result ${JSON.stringify(data)}`);
  }

  async countLiveRooms(userId: string): Promise<number> {
    if (!isUuid(userId)) return 0;
    const { data, error } = await this.db.rpc('count_live_rooms', { p_user: userId });
    if (error) throw dbError('countLiveRooms', error);
    if (typeof data === 'number' && Number.isInteger(data)) return data;
    throw new Error(`countLiveRooms: unexpected result ${JSON.stringify(data)}`);
  }

  async getGame(id: string): Promise<GameRow | null> {
    if (!isUuid(id)) return null;
    const { data, error } = await this.db.from('games').select('id, room_id, state, version').eq('id', id).maybeSingle();
    if (error) throw dbError('getGame', error);
    if (!data) return null;
    const g = data as DbGame;
    return { id: g.id, roomId: g.room_id, state: g.state, version: g.version };
  }

  async createGame(
    row: GameRow,
    views: Array<{ userId: string; view: PlayerView }>,
    log: LogRow[],
    roomPatch: RoomPatch,
    expectedRoomStatus: RoomStatus,
  ): Promise<'ok' | 'wrong-status'> {
    // create_game accepts only these patch keys; createdAt never changes after insert.
    if (roomPatch.createdAt !== undefined) throw new Error('createGame: createdAt cannot be patched');
    const { data, error } = await this.db.rpc('create_game', {
      p_game: row.id,
      p_room: row.roomId,
      p_state: row.state,
      p_version: row.version,
      p_views: views,
      p_log: log,
      p_room_patch: roomColumns(roomPatch),
      p_expected_status: expectedRoomStatus,
    });
    if (error) throw dbError('createGame', error);
    if (data === 'ok' || data === 'wrong-status') return data;
    throw new Error(`createGame: unexpected result ${JSON.stringify(data)}`);
  }

  async commitGame(commit: GameCommit): Promise<'ok' | 'stale-version'> {
    const { data, error } = await this.db.rpc('commit_game', {
      p_game: commit.gameId,
      p_expected: commit.expectedVersion,
      p_state: commit.state,
      p_views: commit.views,
      p_log: commit.log,
      p_room_status: commit.roomStatus ?? null,
      p_host: commit.hostId ?? null,
      p_left_user: commit.leftUser ?? null,
    });
    if (error) throw dbError('commitGame', error);
    if (data === 'ok' || data === 'stale-version') return data;
    throw new Error(`commitGame: unexpected result ${JSON.stringify(data)}`);
  }
}
