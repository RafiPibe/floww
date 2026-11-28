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
  readonly kind: 'code-taken' | 'seat-taken' | 'name-taken';
  constructor(kind: 'code-taken' | 'seat-taken' | 'name-taken') {
    super(`store conflict: ${kind}`);
    this.name = 'StoreConflict';
    this.kind = kind;
  }
}

export interface Store {
  getRoom(id: string): Promise<RoomRow | null>;
  getRoomByCode(code: string): Promise<RoomRow | null>;
  /** Throws StoreConflict('code-taken') when a room that is not finished already uses the code. */
  insertRoom(row: RoomRow): Promise<void>;
  updateRoom(id: string, patch: Partial<RoomRow>): Promise<void>;
  /** Players in seat order. */
  listPlayers(roomId: string): Promise<RoomPlayerRow[]>;
  /** Throws StoreConflict('seat-taken') or StoreConflict('name-taken'). */
  insertPlayer(row: RoomPlayerRow): Promise<void>;
  updatePlayer(roomId: string, userId: string, patch: Partial<RoomPlayerRow>): Promise<void>;
  deletePlayer(roomId: string, userId: string): Promise<void>;
  getGame(id: string): Promise<GameRow | null>;
  /** All or nothing: inserts the game, views and log rows and applies the room patch together. */
  createGame(row: GameRow, views: Array<{ userId: string; view: PlayerView }>, log: LogRow[], roomPatch: Partial<RoomRow>): Promise<void>;
  /** All or nothing. Returns 'stale-version' when the stored version differs from expectedVersion. */
  commitGame(commit: GameCommit): Promise<'ok' | 'stale-version'>;
  lastLogSeq(gameId: string): Promise<number>;
}

export interface Deps {
  store: Store;
  now: number;
  random: { seed(): RngState; uuid(): string; letters(n: number): string };
}
