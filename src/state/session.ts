// The session store: who I am, my room, its players, who is online, my game view and the game log. It is a
// vanilla Zustand store so the realtime layer and tests can use it without React; useSession reads it in
// components. Rows come in as the database sends them (snake_case) and are kept in camelCase.
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

export type RoomStatus = 'lobby' | 'playing' | 'finished';

export interface RoomInfo {
  id: string;
  code: string;
  hostId: string;
  status: RoomStatus;
  turnTimerMs: number | null;
  /** True when the host chose to play with Creepers; off by default. */
  creepers: boolean;
  currentGameId: string | null;
  /** Epoch ms. */
  createdAt: number;
}

export interface PlayerInfo {
  userId: string;
  name: string;
  seat: number;
  /** Epoch ms of the last heartbeat. */
  lastSeen: number;
  left: boolean;
}

export interface LogLine {
  seq: number;
  text: string;
  /** True when the text is the private row written for me. */
  private: boolean;
}

/** Database row shapes, as selected and as realtime sends them. */
export interface RoomDbRow {
  id: string;
  code: string;
  host_id: string;
  status: RoomStatus;
  settings?: { turnTimerMs?: number | null; creepers?: boolean } | null;
  current_game_id: string | null;
  created_at: string;
}

export interface RoomPlayerDbRow {
  room_id: string;
  user_id: string;
  name: string;
  seat: number;
  last_seen: string;
  left_at: string | null;
}

export interface PlayerViewDbRow {
  game_id: string;
  user_id: string;
  view: PlayerView;
  version: number;
}

export interface LogDbRow {
  game_id?: string;
  seq: number;
  for_user: string | null;
  text: string;
}

export const LOG_CAP = 200;

export interface SessionState {
  user: string | null;
  room: RoomInfo | null;
  /** True once the room row went away (deleted, or no longer readable to me); a new row clears it. */
  roomClosed: boolean;
  /** True while my leave-room call for a game is in flight: the Table stays until it settles. */
  leavingGame: boolean;
  players: PlayerInfo[];
  online: Set<string>;
  /** The game the view and log belong to. */
  gameId: string | null;
  view: PlayerView | null;
  log: LogLine[];
  notice: string | null;

  setUser(userId: string | null): void;
  applyRoom(row: RoomDbRow | null): void;
  /** Replaces the whole player list. */
  applyPlayers(rows: RoomPlayerDbRow[]): void;
  /** Inserts or updates one player. */
  upsertPlayer(row: RoomPlayerDbRow): void;
  removePlayer(userId: string): void;
  setOnline(userIds: Iterable<string>): void;
  /** Switches to another game, clearing the view and log when it changes. */
  setGame(gameId: string | null): void;
  /** Keeps the higher version only; equal or lower versions, and rows for another game or user, are ignored. */
  applyView(row: PlayerViewDbRow): void;
  /** Merges log rows: one line per seq, my private text replaces the public one, last LOG_CAP lines kept. */
  applyLog(rows: LogDbRow[]): void;
  setNotice(text: string | null): void;
  setLeavingGame(on: boolean): void;
  reset(): void;
}

const empty = {
  user: null,
  room: null,
  roomClosed: false,
  leavingGame: false,
  players: [] as PlayerInfo[],
  online: new Set<string>(),
  gameId: null,
  view: null,
  log: [] as LogLine[],
  notice: null,
};

function toMs(ts: string | null | undefined): number {
  const n = ts ? Date.parse(ts) : NaN;
  return Number.isNaN(n) ? 0 : n;
}

function toRoom(row: RoomDbRow): RoomInfo {
  return {
    id: row.id,
    code: row.code,
    hostId: row.host_id,
    status: row.status,
    turnTimerMs: row.settings?.turnTimerMs ?? null,
    creepers: row.settings?.creepers === true,
    currentGameId: row.current_game_id,
    createdAt: toMs(row.created_at),
  };
}

function toPlayer(row: RoomPlayerDbRow): PlayerInfo {
  return {
    userId: row.user_id,
    name: row.name,
    seat: row.seat,
    lastSeen: toMs(row.last_seen),
    left: row.left_at !== null && row.left_at !== undefined,
  };
}

const bySeat = (a: PlayerInfo, b: PlayerInfo) => a.seat - b.seat;

export const sessionStore = createStore<SessionState>()((set, get) => ({
  ...empty,
  online: new Set<string>(),

  setUser: (user) => set({ user }),

  applyRoom: (row) => set(row ? { room: toRoom(row), roomClosed: false } : { room: null, roomClosed: true }),

  applyPlayers: (rows) => set({ players: rows.map(toPlayer).sort(bySeat) }),

  upsertPlayer: (row) => {
    const p = toPlayer(row);
    const others = get().players.filter((x) => x.userId !== p.userId);
    set({ players: [...others, p].sort(bySeat) });
  },

  removePlayer: (userId) => set({ players: get().players.filter((p) => p.userId !== userId) }),

  setOnline: (ids) => set({ online: new Set(ids) }),

  setGame: (gameId) => {
    if (get().gameId === gameId) return;
    set({ gameId, view: null, log: [] });
  },

  applyView: (row) => {
    const s = get();
    if (s.gameId !== null && row.game_id !== s.gameId) return;
    if (s.user !== null && row.user_id !== s.user) return;
    if (s.view !== null && row.version <= s.view.version) return;
    // The row's version column is the authority; the view carries the same number.
    set({ gameId: row.game_id, view: { ...row.view, version: row.version } });
  },

  applyLog: (rows) => {
    const s = get();
    const lines = new Map<number, LogLine>(s.log.map((l) => [l.seq, l]));
    let changed = false;
    for (const row of rows) {
      if (row.game_id !== undefined && s.gameId !== null && row.game_id !== s.gameId) continue;
      if (row.for_user === null) {
        if (lines.get(row.seq)?.private) continue;
        lines.set(row.seq, { seq: row.seq, text: row.text, private: false });
        changed = true;
      } else if (row.for_user === s.user) {
        lines.set(row.seq, { seq: row.seq, text: row.text, private: true });
        changed = true;
      }
    }
    if (!changed) return;
    const log = [...lines.values()].sort((a, b) => a.seq - b.seq).slice(-LOG_CAP);
    set({ log });
  },

  setNotice: (notice) => set({ notice }),

  setLeavingGame: (leavingGame) => set({ leavingGame }),

  reset: () => set({ ...empty, online: new Set<string>(), players: [], log: [] }),
}));

/** Reads the session store in a component. */
export function useSession<T>(selector: (s: SessionState) => T): T {
  return useStore(sessionStore, selector);
}
