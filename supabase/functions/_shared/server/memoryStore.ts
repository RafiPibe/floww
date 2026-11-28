// In-memory Store for tests. Every read and write goes through a JSON round trip, so callers can never
// mutate stored rows by holding a reference.
import { sameName } from './codes.ts';
import { passHost } from './lobby.ts';
import { StoreConflict } from './types.ts';
import type {
  GameCommit, GameRow, LogRow, RoomPatch, RoomPlayerRow, RoomRow, RoomStatus, Store,
} from './types.ts';
import type { PlayerView } from '../rules/index.ts';

type ViewRow = { gameId: string; userId: string; view: PlayerView };
type StoredLog = LogRow & { gameId: string };

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Drops id and code from a patch that slipped past the type, as the database never updates them. */
function stripKeys(patch: RoomPatch): RoomPatch {
  const p = { ...patch } as Partial<RoomRow>;
  delete p.id;
  delete p.code;
  return p;
}

export class MemoryStore implements Store {
  private rooms: RoomRow[] = [];
  private players: RoomPlayerRow[] = [];
  private games: GameRow[] = [];
  private views: ViewRow[] = [];
  private log: StoredLog[] = [];
  private failCommit = false;

  /** Test hook: the next commitGame returns 'stale-version' and writes nothing. */
  failNextCommit(): void {
    this.failCommit = true;
  }

  /** Test hook: deep copies of every table. */
  snapshot(): { rooms: RoomRow[]; players: RoomPlayerRow[]; games: GameRow[]; views: ViewRow[]; log: StoredLog[] } {
    return copy({ rooms: this.rooms, players: this.players, games: this.games, views: this.views, log: this.log });
  }

  async getRoom(id: string): Promise<RoomRow | null> {
    const r = this.rooms.find(x => x.id === id);
    return r ? copy(r) : null;
  }

  async getRoomByCode(code: string): Promise<RoomRow | null> {
    const r = this.rooms.find(x => x.code === code);
    return r ? copy(r) : null;
  }

  /** Mirrors the unique index on room codes, which covers finished rooms too. */
  async insertRoom(row: RoomRow): Promise<void> {
    if (this.rooms.some(x => x.code === row.code)) throw new StoreConflict('code-taken');
    this.rooms.push(copy(row));
  }

  async updateRoom(id: string, patch: RoomPatch): Promise<void> {
    const r = this.rooms.find(x => x.id === id);
    if (r) Object.assign(r, stripKeys(copy(patch)));
  }

  /** Mirrors the unique index on (game, seq, forUser). Checks the batch against stored rows and itself. */
  private assertLogFree(gameId: string, rows: LogRow[]): void {
    const key = (g: string, l: LogRow) => `${g}|${l.seq}|${l.forUser ?? ''}|${l.forUser === null ? 'n' : 'u'}`;
    const seen = new Set(this.log.map(l => key(l.gameId, l)));
    for (const l of rows) {
      const k = key(gameId, l);
      if (seen.has(k)) throw new Error('log-duplicate');
      seen.add(k);
    }
  }

  async listPlayers(roomId: string): Promise<RoomPlayerRow[]> {
    return copy(this.players.filter(p => p.roomId === roomId).sort((a, b) => a.seat - b.seat));
  }

  async insertPlayer(row: RoomPlayerRow): Promise<void> {
    const room = this.rooms.find(r => r.id === row.roomId);
    if (!room) throw new Error('unknown-room');
    // Mirrors the room_players_require_lobby trigger, which runs before the unique indexes.
    if (room.status !== 'lobby') throw new StoreConflict('not-lobby');
    const mates = this.players.filter(p => p.roomId === row.roomId);
    if (mates.some(p => p.userId === row.userId)) throw new StoreConflict('already-member');
    if (mates.some(p => p.seat === row.seat)) throw new StoreConflict('seat-taken');
    if (mates.some(p => sameName(p.name, row.name))) throw new StoreConflict('name-taken');
    this.players.push(copy(row));
  }

  async updatePlayer(roomId: string, userId: string, patch: Partial<Pick<RoomPlayerRow, 'lastSeen' | 'left'>>): Promise<void> {
    const p = this.players.find(x => x.roomId === roomId && x.userId === userId);
    if (p) Object.assign(p, copy(patch));
  }

  async deletePlayer(roomId: string, userId: string): Promise<void> {
    this.players = this.players.filter(p => !(p.roomId === roomId && p.userId === userId));
  }

  /** Mirrors leave_lobby. No await inside, so concurrent calls cannot interleave. */
  async leaveLobby(roomId: string, userId: string, now: number): Promise<'ok' | 'wrong-status' | 'not-a-member'> {
    const room = this.rooms.find(r => r.id === roomId);
    if (!room) return 'not-a-member';
    if (room.status !== 'lobby') return 'wrong-status';
    const players = this.players.filter(p => p.roomId === roomId);
    if (!players.some(p => p.userId === userId)) return 'not-a-member';
    this.players = this.players.filter(p => !(p.roomId === roomId && p.userId === userId));
    if (players.length === 1) {
      room.status = 'finished';
    } else if (room.hostId === userId) {
      const next = passHost(players, userId, now);
      if (next !== null) room.hostId = next;
    }
    return 'ok';
  }

  async countLiveRooms(userId: string): Promise<number> {
    const live = new Set(this.rooms.filter(r => r.status !== 'finished').map(r => r.id));
    return this.players.filter(p => p.userId === userId && !p.left && live.has(p.roomId)).length;
  }

  async getGame(id: string): Promise<GameRow | null> {
    const g = this.games.find(x => x.id === id);
    return g ? copy(g) : null;
  }

  async createGame(
    row: GameRow,
    views: Array<{ userId: string; view: PlayerView }>,
    log: LogRow[],
    roomPatch: RoomPatch,
    expectedRoomStatus: RoomStatus,
  ): Promise<'ok' | 'wrong-status'> {
    // Validate and copy everything first, then apply, so a failure leaves nothing written.
    const room = this.rooms.find(x => x.id === row.roomId);
    if (!room) throw new Error(`createGame: unknown room ${row.roomId}`);
    if (room.status !== expectedRoomStatus) return 'wrong-status';
    const seated = (id: string) => this.players.some(p => p.roomId === room.id && p.userId === id && !p.left);
    if (!row.state.players.every(p => seated(p.id))) return 'wrong-status';
    if (this.games.some(g => g.id === row.id)) throw new Error(`createGame: duplicate game ${row.id}`);
    if (row.version !== row.state.version) throw new Error('version-mismatch');
    const game = copy(row);
    const viewRows = views.map(v => ({ gameId: row.id, ...copy(v) }));
    const logRows = log.map(l => ({ gameId: row.id, ...copy(l) }));
    const patch = stripKeys(copy(roomPatch));
    this.assertLogFree(row.id, log);
    this.games.push(game);
    this.views.push(...viewRows);
    this.log.push(...logRows);
    Object.assign(room, patch);
    return 'ok';
  }

  async commitGame(commit: GameCommit): Promise<'ok' | 'stale-version'> {
    // Mirrors commit_game, which checks this before it looks at the stored version.
    if (!(commit.state.version > commit.expectedVersion)) throw new Error('version-not-increasing');
    if (this.failCommit) {
      this.failCommit = false;
      return 'stale-version';
    }
    const game = this.games.find(g => g.id === commit.gameId);
    if (!game || game.version !== commit.expectedVersion) return 'stale-version';
    const c = copy(commit);
    const room = this.rooms.find(r => r.id === game.roomId);
    this.assertLogFree(c.gameId, c.log);
    game.state = c.state;
    game.version = c.state.version;
    for (const v of c.views) {
      const existing = this.views.find(x => x.gameId === c.gameId && x.userId === v.userId);
      if (existing) existing.view = v.view;
      else this.views.push({ gameId: c.gameId, userId: v.userId, view: v.view });
    }
    this.log.push(...c.log.map(l => ({ gameId: c.gameId, ...l })));
    if (room) {
      if (c.roomStatus !== undefined) room.status = c.roomStatus;
      if (c.hostId !== undefined) room.hostId = c.hostId;
    }
    if (c.leftUser !== undefined) {
      const p = this.players.find(x => x.roomId === game.roomId && x.userId === c.leftUser);
      if (p) p.left = true;
    }
    return 'ok';
  }
}
