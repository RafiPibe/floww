// Server-side row types, the Store interface and handler result types. Engine items come from the rules
// index only. Timestamps are epoch milliseconds.
import type { EngineError, GameState, PlayerView, RngState } from '../rules/index.ts';

export type RoomStatus = 'lobby' | 'playing' | 'finished';

export interface RoomRow {
  id: string;
  code: string;
  hostId: string;
  status: RoomStatus;
  settings: { turnTimerMs: number | null };
  currentGameId: string | null;
  createdAt: number;
}

export interface RoomPlayerRow {
  roomId: string;
  userId: string;
  name: string;
  seat: number;
  lastSeen: number;
  left: boolean;
}

export interface GameRow {
  id: string;
  roomId: string;
  state: GameState;
  version: number;
}

export interface LogRow {
  seq: number;
  forUser: string | null;
  text: string;
}

export interface GameCommit {
  gameId: string;
  expectedVersion: number;
  state: GameState;
  views: Array<{ userId: string; view: PlayerView }>;
  log: LogRow[];
  roomStatus?: RoomStatus;
  hostId?: string;
  /** Marks this player's room row as left in the same commit. */
  leftUser?: string;
}

export type ServerError =
  | 'bad-request' | 'not-found' | 'not-a-member' | 'not-host' | 'room-full' | 'name-taken' | 'bad-name'
  | 'wrong-status' | 'not-enough-players' | 'stale-version' | 'not-gone' | 'too-early' | 'server-error'
  | EngineError;

export type HandlerResult<T> = { ok: true; data: T } | { ok: false; error: ServerError };

/** Thrown by insertRoom and insertPlayer on a uniqueness conflict. Handlers map it to a ServerError. */
export class StoreConflict extends Error {
  readonly kind: 'code-taken' | 'seat-taken' | 'name-taken' | 'already-member';
  constructor(kind: 'code-taken' | 'seat-taken' | 'name-taken' | 'already-member') {
    super(`store conflict: ${kind}`);
    this.name = 'StoreConflict';
    this.kind = kind;
  }
}

export interface Store {
  getRoom(id: string): Promise<RoomRow | null>;
  /** The live (not finished) room with this code, else the newest finished one by createdAt, else null. */
  getRoomByCode(code: string): Promise<RoomRow | null>;
  /** Throws StoreConflict('code-taken') when a room that is not finished already uses the code. */
  insertRoom(row: RoomRow): Promise<void>;
  /** Throws StoreConflict('code-taken') when the patched room would share a code with another live room. */
  updateRoom(id: string, patch: Partial<RoomRow>): Promise<void>;
  /** Players in seat order. */
  listPlayers(roomId: string): Promise<RoomPlayerRow[]>;
  /** Throws StoreConflict ('already-member', 'seat-taken' or 'name-taken'), or Error('unknown-room'). */
  insertPlayer(row: RoomPlayerRow): Promise<void>;
  updatePlayer(roomId: string, userId: string, patch: Partial<Pick<RoomPlayerRow, 'lastSeen' | 'left'>>): Promise<void>;
  deletePlayer(roomId: string, userId: string): Promise<void>;
  getGame(id: string): Promise<GameRow | null>;
  /**
   * All or nothing: inserts the game, views and log rows and applies the room patch together, but only when
   * the room's current status equals expectedRoomStatus; otherwise it writes nothing and returns
   * 'wrong-status'. Throws when row.version differs from row.state.version, on an unknown room or duplicate
   * game, on a duplicate log key (game, seq, forUser), or StoreConflict('code-taken') when the patch
   * duplicates a live code.
   */
  createGame(
    row: GameRow,
    views: Array<{ userId: string; view: PlayerView }>,
    log: LogRow[],
    roomPatch: Partial<RoomRow>,
    expectedRoomStatus: RoomStatus,
  ): Promise<'ok' | 'wrong-status'>;
  /**
   * All or nothing. Returns 'stale-version' when the stored version differs from expectedVersion or the game
   * does not exist. Throws on a duplicate log key or StoreConflict('code-taken') from the room status change.
   */
  commitGame(commit: GameCommit): Promise<'ok' | 'stale-version'>;
}

export interface Deps {
  store: Store;
  now: number;
  random: { seed(): RngState; uuid(): string; letters(n: number): string };
}
