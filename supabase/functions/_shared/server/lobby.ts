// Lobby handlers: create a room, join, leave while in the lobby, and pass the host.
import { MAX_PLAYERS, TURN_TIMER_OPTIONS } from '../rules/index.ts';
import { CODE_LENGTH, CONNECTED_MS, normaliseName, sameName } from './codes.ts';
import { StoreConflict } from './types.ts';
import type { Deps, HandlerResult, RoomPlayerRow } from './types.ts';

const CODE_ATTEMPTS = 5;
const SEAT_ATTEMPTS = 6;

const fail = (error: Extract<HandlerResult<never>, { ok: false }>['error']): HandlerResult<never> => ({ ok: false, error });

function asRecord(body: unknown): Record<string, unknown> | null {
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

export async function createRoom(
  d: Deps, user: string, body: { name: unknown; turnTimerMs?: unknown },
): Promise<HandlerResult<{ roomId: string; code: string; seat: 0 }>> {
  const b = asRecord(body);
  if (!b) return fail('bad-request');
  const name = normaliseName(b.name);
  if (name === null) return fail('bad-name');
  const rawTimer = b.turnTimerMs;
  const timer = rawTimer === undefined ? null : rawTimer;
  if (timer !== null && (typeof timer !== 'number' || !TURN_TIMER_OPTIONS.includes(timer))) return fail('bad-request');

  const roomId = d.random.uuid();
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const code = d.random.letters(CODE_LENGTH);
    try {
      await d.store.insertRoom({
        id: roomId, code, hostId: user, status: 'lobby', settings: { turnTimerMs: timer },
        currentGameId: null, createdAt: d.now,
      });
    } catch (e) {
      if (e instanceof StoreConflict && e.kind === 'code-taken') continue;
      throw e;
    }
    await d.store.insertPlayer({ roomId, userId: user, name, seat: 0, lastSeen: d.now, left: false });
    return { ok: true, data: { roomId, code, seat: 0 } };
  }
  throw new Error('createRoom: no free room code after retries');
}

export async function joinRoom(
  d: Deps, user: string, body: { code: unknown; name: unknown },
): Promise<HandlerResult<{ roomId: string; seat: number }>> {
  const b = asRecord(body);
  if (!b || typeof b.code !== 'string') return fail('bad-request');
  const name = normaliseName(b.name);
  if (name === null) return fail('bad-name');
  const room = await d.store.getRoomByCode(b.code.trim().toUpperCase());
  if (!room) return fail('not-found');

  for (let attempt = 0; attempt < SEAT_ATTEMPTS; attempt++) {
    const players = await d.store.listPlayers(room.id);
    const existing = players.find(p => p.userId === user);
    if (existing) {
      if (existing.left) return fail('wrong-status');
      await d.store.updatePlayer(room.id, user, { lastSeen: d.now });
      return { ok: true, data: { roomId: room.id, seat: existing.seat } };
    }
    if (room.status === 'finished') return fail('not-found');
    if (room.status !== 'lobby') return fail('wrong-status');
    if (players.length >= MAX_PLAYERS) return fail('room-full');
    if (players.some(p => sameName(p.name, name))) return fail('name-taken');

    const taken = new Set(players.map(p => p.seat));
    let seat = 0;
    while (taken.has(seat)) seat++;
    try {
      await d.store.insertPlayer({ roomId: room.id, userId: user, name, seat, lastSeen: d.now, left: false });
      return { ok: true, data: { roomId: room.id, seat } };
    } catch (e) {
      if (!(e instanceof StoreConflict)) throw e;
      if (e.kind === 'name-taken') return fail('name-taken');
      // 'seat-taken' retries with a fresh read. 'already-member' also loops: the next read finds the row.
    }
  }
  throw new Error('joinRoom: could not take a seat after retries');
}

export async function leaveLobby(d: Deps, user: string, roomId: string): Promise<HandlerResult<{ left: true }>> {
  const room = await d.store.getRoom(roomId);
  if (!room) return fail('not-found');
  const players = await d.store.listPlayers(roomId);
  if (!players.some(p => p.userId === user)) return fail('not-a-member');
  if (room.status !== 'lobby') return fail('wrong-status');

  await d.store.deletePlayer(roomId, user);
  if (players.length === 1) {
    await d.store.updateRoom(roomId, { status: 'finished' });
  } else if (room.hostId === user) {
    const next = passHost(players, user, d.now);
    if (next !== null) await d.store.updateRoom(roomId, { hostId: next });
  }
  return { ok: true, data: { left: true } };
}

/**
 * The next player after the leaving player in seat order (wrapping) who has not left and is connected.
 * Failing that, the next one who has not left. Null when nobody qualifies.
 */
export function passHost(players: RoomPlayerRow[], leavingId: string, now: number): string | null {
  const sorted = [...players].sort((a, b) => a.seat - b.seat);
  const at = sorted.findIndex(p => p.userId === leavingId);
  const ordered = [...sorted.slice(at + 1), ...sorted.slice(0, Math.max(at, 0))];
  const rest = ordered.filter(p => p.userId !== leavingId && !p.left);
  const connected = rest.find(p => now - p.lastSeen <= CONNECTED_MS);
  return (connected ?? rest[0])?.userId ?? null;
}
