import { expect, test } from 'vitest';
import { MemoryStore } from '../../supabase/functions/_shared/server/memoryStore.ts';
import { CONNECTED_MS } from '../../supabase/functions/_shared/server/codes.ts';
import { createRoom, joinRoom, leaveLobby, passHost } from '../../supabase/functions/_shared/server/lobby.ts';
import type { Deps, RoomPlayerRow } from '../../supabase/functions/_shared/server/types.ts';

function mk(now = 1000, codes: string[] = []) {
  const store = new MemoryStore();
  let n = 0;
  const queue = [...codes];
  const d: Deps = {
    store, now,
    random: {
      seed: () => [1, 2, 3, 4],
      uuid: () => `id-${++n}`,
      letters: () => queue.shift() ?? 'ZZZZZ',
    },
  };
  return { store, d };
}

const row = (over: Partial<RoomPlayerRow>): RoomPlayerRow => ({
  roomId: 'r', userId: 'u', name: 'N', seat: 0, lastSeen: 0, left: false, ...over,
});

async function created(codes: string[] = ['ABCDE']) {
  const { store, d } = mk(1000, codes);
  const res = await createRoom(d, 'u1', { name: 'Ana' });
  if (!res.ok) throw new Error('create failed');
  return { store, d, roomId: res.data.roomId, code: res.data.code };
}

test('create then join: seats 0 and 1, host is creator', async () => {
  const { store, d, roomId, code } = await created();
  expect(code).toBe('ABCDE');
  const j = await joinRoom(d, 'u2', { code, name: 'Bo' });
  expect(j).toEqual({ ok: true, data: { roomId, seat: 1 } });
  const room = await store.getRoom(roomId);
  expect(room?.hostId).toBe('u1');
  expect(room?.status).toBe('lobby');
  expect(room?.settings.turnTimerMs).toBeNull();
  const players = await store.listPlayers(roomId);
  expect(players.map(p => [p.userId, p.seat, p.lastSeen])).toEqual([['u1', 0, 1000], ['u2', 1, 1000]]);
});

test('join is case-insensitive on code and rejects a clashing name', async () => {
  const { d, code } = await created();
  const clash = await joinRoom(d, 'u2', { code: code.toLowerCase(), name: ' ana ' });
  expect(clash).toEqual({ ok: false, error: 'name-taken' });
  const ok = await joinRoom(d, 'u2', { code: code.toLowerCase(), name: 'Bo' });
  expect(ok.ok).toBe(true);
});

test('rejoin by the same user returns the same seat and adds no row (lobby and playing)', async () => {
  const { store, d, roomId, code } = await created();
  await joinRoom(d, 'u2', { code, name: 'Bo' });
  const again = await joinRoom({ ...d, now: 5000 }, 'u2', { code, name: 'Other' });
  expect(again).toEqual({ ok: true, data: { roomId, seat: 1 } });
  expect(await store.listPlayers(roomId)).toHaveLength(2);
  expect((await store.listPlayers(roomId))[1]?.lastSeen).toBe(5000);
  await store.updateRoom(roomId, { status: 'playing' });
  const inGame = await joinRoom(d, 'u2', { code, name: 'Bo' });
  expect(inGame).toEqual({ ok: true, data: { roomId, seat: 1 } });
  expect(await store.listPlayers(roomId)).toHaveLength(2);
});

test('a member who left a game gets wrong-status; a finished room still returns seats to non-left members', async () => {
  const { store, d, roomId, code } = await created();
  await joinRoom(d, 'u2', { code, name: 'Bo' });
  await store.updateRoom(roomId, { status: 'playing' });
  await store.updatePlayer(roomId, 'u2', { left: true });
  expect(await joinRoom(d, 'u2', { code, name: 'Bo' })).toEqual({ ok: false, error: 'wrong-status' });
  await store.updateRoom(roomId, { status: 'finished' });
  expect(await joinRoom(d, 'u2', { code, name: 'Bo' })).toEqual({ ok: false, error: 'wrong-status' });
  expect(await joinRoom(d, 'u1', { code, name: 'Ana' })).toEqual({ ok: true, data: { roomId, seat: 0 } });
  expect(await joinRoom(d, 'u3', { code, name: 'Cy' })).toEqual({ ok: false, error: 'not-found' });
});

test('seventh player gets room-full', async () => {
  const { d, code } = await created();
  for (let i = 2; i <= 6; i++) {
    expect((await joinRoom(d, `u${i}`, { code, name: `P${i}` })).ok).toBe(true);
  }
  expect(await joinRoom(d, 'u7', { code, name: 'P7' })).toEqual({ ok: false, error: 'room-full' });
});

test('new user cannot join a playing room; unknown code is not-found', async () => {
  const { store, d, roomId, code } = await created();
  await store.updateRoom(roomId, { status: 'playing' });
  expect(await joinRoom(d, 'u2', { code, name: 'Bo' })).toEqual({ ok: false, error: 'wrong-status' });
  expect(await joinRoom(d, 'u2', { code: 'QQQQQ', name: 'Bo' })).toEqual({ ok: false, error: 'not-found' });
});

test('bad name and bad timer are rejected with bad-name / bad-request', async () => {
  const { d } = mk();
  expect(await createRoom(d, 'u1', { name: '   ' })).toEqual({ ok: false, error: 'bad-name' });
  expect(await createRoom(d, 'u1', { name: 7 })).toEqual({ ok: false, error: 'bad-name' });
  expect(await createRoom(d, 'u1', { name: 'Ana', turnTimerMs: 5000 })).toEqual({ ok: false, error: 'bad-request' });
  expect(await createRoom(d, 'u1', { name: 'Ana', turnTimerMs: '60000' })).toEqual({ ok: false, error: 'bad-request' });
  expect(await createRoom(d, 'u1', null as never)).toEqual({ ok: false, error: 'bad-request' });
  const ok = await createRoom(d, 'u1', { name: 'Ana', turnTimerMs: 60000 });
  expect(ok.ok).toBe(true);
  const { d: d2 } = await created();
  expect(await joinRoom(d2, 'u2', { code: 42, name: 'Bo' })).toEqual({ ok: false, error: 'bad-request' });
  expect(await joinRoom(d2, 'u2', { code: 'ABCDE', name: '' })).toEqual({ ok: false, error: 'bad-name' });
});

test('host leaves lobby: host passes to next connected player in seat order', async () => {
  const { store, d, roomId, code } = await created();
  await joinRoom(d, 'u2', { code, name: 'Bo' });
  await joinRoom(d, 'u3', { code, name: 'Cy' });
  // u2 is stale, u3 is connected.
  await store.updatePlayer(roomId, 'u2', { lastSeen: 1000 - CONNECTED_MS - 1 });
  expect(await leaveLobby(d, 'u1', roomId)).toEqual({ ok: true, data: { left: true } });
  expect((await store.getRoom(roomId))?.hostId).toBe('u3');
  expect((await store.listPlayers(roomId)).map(p => p.userId)).toEqual(['u2', 'u3']);
});

test('leaveLobby errors: non-member and non-lobby room', async () => {
  const { store, d, roomId } = await created();
  expect(await leaveLobby(d, 'ux', roomId)).toEqual({ ok: false, error: 'not-a-member' });
  await store.updateRoom(roomId, { status: 'playing' });
  expect(await leaveLobby(d, 'u1', roomId)).toEqual({ ok: false, error: 'wrong-status' });
  expect(await leaveLobby(d, 'u1', 'nope')).toEqual({ ok: false, error: 'not-found' });
});

test('passHost prefers connected players, falls back to any remaining, wraps around', () => {
  const now = 100000;
  const fresh = now - 1000;
  const stale = now - CONNECTED_MS - 1;
  const ps = [
    row({ userId: 'a', seat: 0, lastSeen: fresh }),
    row({ userId: 'b', seat: 1, lastSeen: stale }),
    row({ userId: 'c', seat: 2, lastSeen: fresh, left: true }),
    row({ userId: 'd', seat: 3, lastSeen: fresh }),
  ];
  expect(passHost(ps, 'a', now)).toBe('d');
  expect(passHost(ps, 'd', now)).toBe('a');
  expect(passHost(ps, 'b', now)).toBe('d');
  const allStale = ps.map(p => ({ ...p, lastSeen: stale }));
  expect(passHost(allStale, 'a', now)).toBe('b');
  expect(passHost(allStale, 'd', now)).toBe('a');
  expect(passHost([row({ userId: 'a' })], 'a', now)).toBeNull();
  expect(passHost([row({ userId: 'a' }), row({ userId: 'b', seat: 1, left: true })], 'a', now)).toBeNull();
});

test('last player leaves: room finished', async () => {
  const { store, d, roomId } = await created();
  expect(await leaveLobby(d, 'u1', roomId)).toEqual({ ok: true, data: { left: true } });
  expect((await store.getRoom(roomId))?.status).toBe('finished');
  expect(await store.listPlayers(roomId)).toHaveLength(0);
});

test('code collision retries with a new code', async () => {
  const { store, d } = mk(1000, ['AAAAA', 'AAAAA', 'BBBBB']);
  const first = await createRoom(d, 'u1', { name: 'Ana' });
  const second = await createRoom(d, 'u2', { name: 'Bo' });
  expect(first.ok && first.data.code).toBe('AAAAA');
  expect(second.ok && second.data.code).toBe('BBBBB');
  expect(store.snapshot().rooms).toHaveLength(2);
});

test('code collision gives up after 5 attempts by throwing', async () => {
  const { d } = mk(1000, ['AAAAA', 'AAAAA', 'AAAAA', 'AAAAA', 'AAAAA', 'AAAAA']);
  await createRoom(d, 'u1', { name: 'Ana' });
  await expect(createRoom(d, 'u2', { name: 'Bo' })).rejects.toThrow();
});

test('join retries the seat when another join takes it first', async () => {
  const { store, d, roomId, code } = await created();
  const real = store.insertPlayer.bind(store);
  let raced = false;
  store.insertPlayer = async r => {
    if (!raced && r.userId === 'u3') {
      raced = true;
      await real({ ...r, userId: 'u2', name: 'Bo' });
    }
    return real(r);
  };
  const res = await joinRoom(d, 'u3', { code, name: 'Cy' });
  expect(res).toEqual({ ok: true, data: { roomId, seat: 2 } });
});

test('join with control characters in the code is not-found, even around a real code', async () => {
  const { d, code } = await created();
  for (const bad of [`${code}\n`, `\t${code}`, `${code}\u0000`, `AB\u007fCDE`]) {
    expect(await joinRoom(d, 'u2', { code: bad, name: 'Bo' })).toEqual({ ok: false, error: 'not-found' });
  }
  expect(await joinRoom(d, 'u2', { code: ` ${code} `, name: 'Bo' })).toMatchObject({ ok: true });
});

test('create and join reject names with control characters as bad-name', async () => {
  const { d } = mk();
  expect(await createRoom(d, 'u1', { name: 'An\u0000a' })).toEqual({ ok: false, error: 'bad-name' });
  const { d: d2, code } = await created();
  expect(await joinRoom(d2, 'u2', { code, name: 'Bo\n' })).toEqual({ ok: false, error: 'bad-name' });
});

test('leaveLobby uses one atomic store call: two last leaves at once finish the room', async () => {
  const { store, d, roomId, code } = await created();
  await joinRoom(d, 'u2', { code, name: 'Bo' });
  const res = await Promise.all([leaveLobby(d, 'u1', roomId), leaveLobby(d, 'u2', roomId)]);
  expect(res).toEqual([{ ok: true, data: { left: true } }, { ok: true, data: { left: true } }]);
  expect(await store.listPlayers(roomId)).toHaveLength(0);
  expect((await store.getRoom(roomId))?.status).toBe('finished');
});

test('leaveLobby gives wrong-status and keeps the row when the room starts before the delete', async () => {
  const { store, d, roomId, code } = await created();
  await joinRoom(d, 'u2', { code, name: 'Bo' });
  const real = store.leaveLobby.bind(store);
  store.leaveLobby = async (...args) => {
    await store.updateRoom(roomId, { status: 'playing' });
    return real(...args);
  };
  expect(await leaveLobby(d, 'u2', roomId)).toEqual({ ok: false, error: 'wrong-status' });
  expect((await store.listPlayers(roomId)).map(p => p.userId)).toEqual(['u1', 'u2']);
});

test('join gives wrong-status and adds no row when the room starts between the read and the insert', async () => {
  const { store, d, roomId, code } = await created();
  const real = store.insertPlayer.bind(store);
  store.insertPlayer = async r => {
    await store.updateRoom(roomId, { status: 'playing' });
    return real(r);
  };
  expect(await joinRoom(d, 'u2', { code, name: 'Bo' })).toEqual({ ok: false, error: 'wrong-status' });
  expect((await store.listPlayers(roomId)).map(p => p.userId)).toEqual(['u1']);
});

test('too-many-rooms: a user may be in at most 3 rooms that are not finished', async () => {
  const { store, d } = mk(1000, ['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD', 'EEEEE', 'FFFFF']);
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await createRoom(d, 'u1', { name: 'Ana' });
    if (!r.ok) throw new Error(r.error);
    ids.push(r.data.roomId);
  }
  expect(await createRoom(d, 'u1', { name: 'Ana' })).toEqual({ ok: false, error: 'too-many-rooms' });
  expect(store.snapshot().rooms).toHaveLength(3);

  // Joining a fourth room is refused too; rejoining a room the user is already in is not.
  const other = await createRoom(d, 'u2', { name: 'Bo' });
  if (!other.ok) throw new Error(other.error);
  expect(await joinRoom(d, 'u1', { code: other.data.code, name: 'Ana' })).toEqual({ ok: false, error: 'too-many-rooms' });
  expect(await joinRoom(d, 'u1', { code: 'AAAAA', name: 'Ana' })).toMatchObject({ ok: true });

  // A finished room and a left row do not count.
  await store.updateRoom(ids[0]!, { status: 'finished' });
  expect(await joinRoom(d, 'u1', { code: other.data.code, name: 'Ana' })).toMatchObject({ ok: true });
  expect(await createRoom(d, 'u1', { name: 'Ana' })).toEqual({ ok: false, error: 'too-many-rooms' });
  await store.updateRoom(ids[1]!, { status: 'playing' });
  await store.updatePlayer(ids[1]!, 'u1', { left: true });
  expect(await createRoom(d, 'u1', { name: 'Ana' })).toMatchObject({ ok: true });
});
