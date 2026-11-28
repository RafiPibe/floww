// Lobby handlers: create a room, join, leave while in the lobby, and pass the host.
import { MAX_PLAYERS, TURN_TIMER_OPTIONS } from '../rules/index.ts';
import { CODE_LENGTH, CONNECTED_MS, hasControlChar, normaliseName, sameName } from './codes.ts';
import { StoreConflict } from './types.ts';
import type { Deps, HandlerResult, RoomPlayerRow, RoomRow } from './types.ts';
import { asRecord, fail } from './util.ts';

const CODE_ATTEMPTS = 5;
const SEAT_ATTEMPTS = 6;
/** A user may be a member (not left) of at most this many rooms that are not finished. */
export const MAX_LIVE_ROOMS = 3;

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
  // A minimal spam guard. Two creates at once can both pass it; that is accepted.
  if (await d.store.countLiveRooms(user) >= MAX_LIVE_ROOMS) return fail('too-many-rooms');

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
  // No room code holds a control character, so such input cannot name a room.
  if (hasControlChar(b.code)) return fail('not-found');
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
    if (await d.store.countLiveRooms(user) >= MAX_LIVE_ROOMS) return fail('too-many-rooms');

    const taken = new Set(players.map(p => p.seat));
    let seat = 0;
    while (taken.has(seat)) seat++;
    try {
      await d.store.insertPlayer({ roomId: room.id, userId: user, name, seat, lastSeen: d.now, left: false });
      return { ok: true, data: { roomId: room.id, seat } };
    } catch (e) {
      if (!(e instanceof StoreConflict)) throw e;
      if (e.kind === 'name-taken') return fail('name-taken');
      // The room started (or finished) between the read and the insert.
      if (e.kind === 'not-lobby') return fail('wrong-status');
      // 'seat-taken' retries with a fresh read. 'already-member' also loops: the next read finds the row.
    }
  }
  throw new Error('joinRoom: could not take a seat after retries');
}

/**
 * Leaves a lobby room: deletes the caller's row, finishes the room when it was the last row, and passes the
 * host when the caller held it. One atomic store call, so a start-game that commits first gives
 * 'wrong-status' and leaves the row in place.
 */
export async function leaveLobby(d: Deps, user: string, roomId: string): Promise<HandlerResult<{ left: true }>> {
  const room = await d.store.getRoom(roomId);
  if (!room) return fail('not-found');
  const res = await d.store.leaveLobby(roomId, user, d.now);
  if (res !== 'ok') return fail(res);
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

/**
 * True when `user` may act as host: they are the host, or the host's row is left, missing or not connected
 * and `user` is the player passHost would hand the role to. A caller who is not the host must take the role
 * over in the same write.
 */
export function actsAsHost(room: RoomRow, players: RoomPlayerRow[], user: string, now: number): boolean {
  if (room.hostId === user) return true;
  const host = players.find(p => p.userId === room.hostId);
  const absent = !host || host.left || now - host.lastSeen > CONNECTED_MS;
  return absent && passHost(players, room.hostId, now) === user;
}
