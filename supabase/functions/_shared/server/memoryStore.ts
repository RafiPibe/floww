// In-memory Store for tests. Every read and write goes through a JSON round trip, so callers can never
// mutate stored rows by holding a reference.
import { sameName } from './codes.ts';
import { StoreConflict } from './types.ts';
import type {
  GameCommit, GameRow, LogRow, RoomPlayerRow, RoomRow, Store,
} from './types.ts';
import type { PlayerView } from '../rules/index.ts';

type ViewRow = { gameId: string; userId: string; view: PlayerView };
type StoredLog = LogRow & { gameId: string };

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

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
    // Prefer a live room; a finished room only matches when no live room has the code.
    const live = this.rooms.find(x => x.code === code && x.status !== 'finished');
    const r = live ?? [...this.rooms].reverse().find(x => x.code === code);
    return r ? copy(r) : null;
  }

  async insertRoom(row: RoomRow): Promise<void> {
    if (this.rooms.some(x => x.code === row.code && x.status !== 'finished' && row.status !== 'finished')) {
      throw new StoreConflict('code-taken');
    }
    this.rooms.push(copy(row));
  }

  async updateRoom(id: string, patch: Partial<RoomRow>): Promise<void> {
    const r = this.rooms.find(x => x.id === id);
    if (r) Object.assign(r, copy(patch));
  }

  async listPlayers(roomId: string): Promise<RoomPlayerRow[]> {
    return copy(this.players.filter(p => p.roomId === roomId).sort((a, b) => a.seat - b.seat));
  }

  async insertPlayer(row: RoomPlayerRow): Promise<void> {
    const mates = this.players.filter(p => p.roomId === row.roomId);
    if (mates.some(p => p.seat === row.seat)) throw new StoreConflict('seat-taken');
    if (mates.some(p => sameName(p.name, row.name))) throw new StoreConflict('name-taken');
    this.players.push(copy(row));
  }

  async updatePlayer(roomId: string, userId: string, patch: Partial<RoomPlayerRow>): Promise<void> {
    const p = this.players.find(x => x.roomId === roomId && x.userId === userId);
    if (p) Object.assign(p, copy(patch));
  }

  async deletePlayer(roomId: string, userId: string): Promise<void> {
    this.players = this.players.filter(p => !(p.roomId === roomId && p.userId === userId));
  }

  async getGame(id: string): Promise<GameRow | null> {
    const g = this.games.find(x => x.id === id);
    return g ? copy(g) : null;
  }

  async createGame(
    row: GameRow,
    views: Array<{ userId: string; view: PlayerView }>,
    log: LogRow[],
    roomPatch: Partial<RoomRow>,
  ): Promise<void> {
    // Validate and copy everything first, then apply, so a failure leaves nothing written.
    const room = this.rooms.find(x => x.id === row.roomId);
    if (!room) throw new Error(`createGame: unknown room ${row.roomId}`);
    if (this.games.some(g => g.id === row.id)) throw new Error(`createGame: duplicate game ${row.id}`);
    const game = copy(row);
    const viewRows = views.map(v => ({ gameId: row.id, ...copy(v) }));
    const logRows = log.map(l => ({ gameId: row.id, ...copy(l) }));
    const patch = copy(roomPatch);
    this.games.push(game);
    this.views.push(...viewRows);
    this.log.push(...logRows);
    Object.assign(room, patch);
  }

  async commitGame(commit: GameCommit): Promise<'ok' | 'stale-version'> {
    if (this.failCommit) {
      this.failCommit = false;
      return 'stale-version';
    }
    const game = this.games.find(g => g.id === commit.gameId);
    if (!game || game.version !== commit.expectedVersion) return 'stale-version';
    const c = copy(commit);
    game.state = c.state;
    game.version = c.state.version;
    for (const v of c.views) {
      const existing = this.views.find(x => x.gameId === c.gameId && x.userId === v.userId);
      if (existing) existing.view = v.view;
      else this.views.push({ gameId: c.gameId, userId: v.userId, view: v.view });
    }
    this.log.push(...c.log.map(l => ({ gameId: c.gameId, ...l })));
    const room = this.rooms.find(r => r.id === game.roomId);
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

  async lastLogSeq(gameId: string): Promise<number> {
    return this.log.filter(l => l.gameId === gameId).reduce((m, l) => Math.max(m, l.seq), 0);
  }
}
