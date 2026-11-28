import { expect, test } from 'vitest';
import { createGame, toPlayerView } from '../../supabase/functions/_shared/rules/index.ts';
import type { GameState } from '../../supabase/functions/_shared/rules/index.ts';
import { MemoryStore } from '../../supabase/functions/_shared/server/memoryStore.ts';
import { StoreConflict } from '../../supabase/functions/_shared/server/types.ts';
import type { GameCommit, RoomPlayerRow, RoomRow } from '../../supabase/functions/_shared/server/types.ts';

const room = (over: Partial<RoomRow> = {}): RoomRow => ({
  id: 'r1', code: 'ABCDE', hostId: 'u1', status: 'lobby', settings: { turnTimerMs: null },
  currentGameId: null, createdAt: 1000, ...over,
});
const player = (over: Partial<RoomPlayerRow> = {}): RoomPlayerRow => ({
  roomId: 'r1', userId: 'u1', name: 'Ana', seat: 0, lastSeen: 1000, left: false, ...over,
});
const engineState = (version: number): GameState => {
  const s = createGame([{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Bo' }], { seed: [1, 2, 3, 4], turnTimerMs: null, now: 0 });
  return { ...s, version };
};
const viewsOf = (s: GameState) => s.players.map(p => ({ userId: p.id, view: toPlayerView(s, p.id) }));

/** Rows for the players of engineState: u1 and u2. */
async function seatBoth(store: MemoryStore, roomId = 'r1') {
  await store.insertPlayer(player({ roomId }));
  await store.insertPlayer(player({ roomId, userId: 'u2', name: 'Bo', seat: 1 }));
}

async function seeded() {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await seatBoth(store);
  const s3 = engineState(3);
  await store.createGame({ id: 'g1', roomId: 'r1', state: s3, version: 3 }, viewsOf(s3),
    [{ seq: 1, forUser: null, text: 'hello' }], { status: 'playing', currentGameId: 'g1' }, 'lobby');
  return { store, s3 };
}

test('createGame applies game, views, log and room patch together', async () => {
  const { store } = await seeded();
  const snap = store.snapshot();
  expect(snap.games).toHaveLength(1);
  expect(snap.views).toHaveLength(2);
  expect(snap.log).toHaveLength(1);
  expect(snap.rooms[0]?.status).toBe('playing');
  expect(snap.rooms[0]?.currentGameId).toBe('g1');
});

test('MemoryStore.commitGame is all or nothing on version mismatch', async () => {
  const { store } = await seeded();
  const before = store.snapshot();
  const s4 = engineState(4);
  const commit: GameCommit = {
    gameId: 'g1', expectedVersion: 2, state: s4, views: viewsOf(s4),
    log: [{ seq: 2, forUser: null, text: 'x' }], roomStatus: 'finished', hostId: 'u2', leftUser: 'u1',
  };
  expect(await store.commitGame(commit)).toBe('stale-version');
  expect(store.snapshot()).toEqual(before);
});

test('commitGame succeeds, appends log and applies room changes', async () => {
  const { store } = await seeded();
  const s4 = engineState(4);
  const res = await store.commitGame({
    gameId: 'g1', expectedVersion: 3, state: s4, views: viewsOf(s4),
    log: [{ seq: 2, forUser: 'u1', text: 'x' }], roomStatus: 'finished', hostId: 'u2', leftUser: 'u1',
  });
  expect(res).toBe('ok');
  const snap = store.snapshot();
  expect(snap.games[0]?.version).toBe(4);
  expect(snap.log).toHaveLength(2);
  expect(snap.rooms[0]?.status).toBe('finished');
  expect(snap.rooms[0]?.hostId).toBe('u2');
  expect(snap.players.find(p => p.userId === 'u1')?.left).toBe(true);
  expect(snap.players.find(p => p.userId === 'u2')?.left).toBe(false);
});

test('failNextCommit makes exactly the next commit stale with nothing written', async () => {
  const { store } = await seeded();
  const before = store.snapshot();
  const s4 = engineState(4);
  const commit: GameCommit = { gameId: 'g1', expectedVersion: 3, state: s4, views: viewsOf(s4), log: [] };
  store.failNextCommit();
  expect(await store.commitGame(commit)).toBe('stale-version');
  expect(store.snapshot()).toEqual(before);
  expect(await store.commitGame(commit)).toBe('ok');
});

test('MemoryStore.insertRoom rejects a duplicate code, even of a finished room', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await expect(store.insertRoom(room({ id: 'r2' }))).rejects.toMatchObject({ kind: 'code-taken' });
  await expect(store.insertRoom(room({ id: 'r2' }))).rejects.toBeInstanceOf(StoreConflict);
  await store.updateRoom('r1', { status: 'finished' });
  const before = store.snapshot();
  await expect(store.insertRoom(room({ id: 'r3' }))).rejects.toMatchObject({ kind: 'code-taken' });
  expect(store.snapshot()).toEqual(before);
  expect((await store.getRoomByCode('ABCDE'))?.id).toBe('r1');
});

test('MemoryStore.insertPlayer rejects a duplicate seat or a name differing only by case', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await store.insertPlayer(player());
  await expect(store.insertPlayer(player({ userId: 'u2', name: 'Bo' }))).rejects.toMatchObject({ kind: 'seat-taken' });
  await expect(store.insertPlayer(player({ userId: 'u2', name: 'ANA', seat: 1 }))).rejects.toMatchObject({ kind: 'name-taken' });
  await store.insertPlayer(player({ userId: 'u2', name: 'Bo', seat: 1 }));
  await store.insertRoom(room({ id: 'r9', code: 'ZZZZZ' }));
  await store.insertPlayer(player({ roomId: 'r9', userId: 'u3', name: 'Ana', seat: 0 }));
});

test('listPlayers is in seat order, update and delete work', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await store.insertPlayer(player({ userId: 'u2', name: 'Bo', seat: 1 }));
  await store.insertPlayer(player());
  expect((await store.listPlayers('r1')).map(p => p.userId)).toEqual(['u1', 'u2']);
  await store.updatePlayer('r1', 'u2', { lastSeen: 5 });
  expect((await store.listPlayers('r1'))[1]?.lastSeen).toBe(5);
  await store.deletePlayer('r1', 'u1');
  expect((await store.listPlayers('r1')).map(p => p.userId)).toEqual(['u2']);
});

test('MemoryStore returns copies, not live references', async () => {
  const { store } = await seeded();
  const r = await store.getRoom('r1');
  r!.hostId = 'evil';
  r!.settings.turnTimerMs = 5;
  expect((await store.getRoom('r1'))?.hostId).toBe('u1');
  expect((await store.getRoom('r1'))?.settings.turnTimerMs).toBeNull();
  const g = await store.getGame('g1');
  g!.state.version = 99;
  expect((await store.getGame('g1'))?.state.version).toBe(3);
  const snap = store.snapshot();
  snap.rooms[0]!.code = 'ZZZZZ';
  expect(store.snapshot().rooms[0]?.code).toBe('ABCDE');
  const input = room({ id: 'r5', code: 'FGHJK' });
  await store.insertRoom(input);
  input.hostId = 'changed';
  expect((await store.getRoom('r5'))?.hostId).toBe('u1');
});

test('insertPlayer rejects a duplicate user in a room and an unknown room', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await store.insertPlayer(player());
  await expect(store.insertPlayer(player({ name: 'Other', seat: 1 }))).rejects.toMatchObject({ kind: 'already-member' });
  await expect(store.insertPlayer(player({ roomId: 'nope', userId: 'u9', name: 'Zed' }))).rejects.toThrow('unknown-room');
  expect(await store.listPlayers('r1')).toHaveLength(1);
});

test('room codes never change: updateRoom and createGame patches cannot carry a code', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room({ status: 'finished' }));
  await store.insertRoom(room({ id: 'r2', code: 'QQQQQ' }));
  // A finished room goes back to playing without any code check (rematch).
  await store.updateRoom('r1', { status: 'playing' });
  expect((await store.getRoom('r1'))?.status).toBe('playing');
  // @ts-expect-error code is not part of a room patch
  const patch: Parameters<MemoryStore['updateRoom']>[1] = { code: 'ABCDE' };
  void patch;
});

test('game_log is unique on (game, seq, forUser) and writes nothing on a duplicate', async () => {
  const { store } = await seeded();
  const before = store.snapshot();
  const s4 = engineState(4);
  const base = { gameId: 'g1', expectedVersion: 3, state: s4, views: viewsOf(s4) };
  await expect(store.commitGame({ ...base, log: [{ seq: 1, forUser: null, text: 'dup' }] })).rejects.toThrow('log-duplicate');
  await expect(store.commitGame({ ...base, log: [{ seq: 2, forUser: 'u1', text: 'a' }, { seq: 2, forUser: 'u1', text: 'b' }] }))
    .rejects.toThrow('log-duplicate');
  expect(store.snapshot()).toEqual(before);
  // Same seq with a different forUser is allowed.
  expect(await store.commitGame({ ...base, log: [{ seq: 1, forUser: 'u1', text: 'p' }, { seq: 2, forUser: null, text: 'q' }] })).toBe('ok');
  const s = engineState(1);
  await store.insertRoom(room({ id: 'r2', code: 'LMNPQ' }));
  await seatBoth(store, 'r2');
  await expect(store.createGame({ id: 'g2', roomId: 'r2', state: s, version: 1 }, [], [
    { seq: 1, forUser: null, text: 'a' }, { seq: 1, forUser: null, text: 'b' },
  ], {}, 'lobby')).rejects.toThrow('log-duplicate');
  expect(await store.getGame('g2')).toBeNull();
});

test('createGame is atomic on failure and checks versions', async () => {
  const { store, s3 } = await seeded();
  const before = store.snapshot();
  await expect(store.createGame({ id: 'g9', roomId: 'nope', state: s3, version: 3 }, viewsOf(s3), [], {}, 'playing')).rejects.toThrow();
  await expect(store.createGame({ id: 'g1', roomId: 'r1', state: s3, version: 3 }, viewsOf(s3), [], {}, 'playing')).rejects.toThrow();
  await expect(store.createGame({ id: 'g9', roomId: 'r1', state: s3, version: 2 }, viewsOf(s3), [], {}, 'playing')).rejects.toThrow('version-mismatch');
  expect(store.snapshot()).toEqual(before);
});

test('commitGame on a missing game is stale-version', async () => {
  const store = new MemoryStore();
  const s = engineState(2);
  expect(await store.commitGame({ gameId: 'nope', expectedVersion: 1, state: s, views: [], log: [] })).toBe('stale-version');
});

test('commitGame throws and writes nothing when the new version is not greater than expectedVersion', async () => {
  const { store } = await seeded();
  const before = store.snapshot();
  for (const version of [3, 2]) {
    const s = engineState(version);
    await expect(store.commitGame({
      gameId: 'g1', expectedVersion: 3, state: s, views: viewsOf(s), log: [{ seq: 9, forUser: null, text: 'x' }],
    })).rejects.toThrow('version-not-increasing');
  }
  // The guard runs before the version lookup, as in commit_game, so a stale call with a bad version throws too.
  const s1 = engineState(1);
  await expect(store.commitGame({ gameId: 'g1', expectedVersion: 2, state: s1, views: [], log: [] }))
    .rejects.toThrow('version-not-increasing');
  expect(store.snapshot()).toEqual(before);
});

test('getRoomByCode is a plain lookup', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room({ id: 'old', status: 'finished' }));
  expect((await store.getRoomByCode('ABCDE'))?.id).toBe('old');
  expect(await store.getRoomByCode('XXXXX')).toBeNull();
});

test('commitGame upserts views without duplicating rows', async () => {
  const { store } = await seeded();
  const s4 = engineState(4);
  await store.commitGame({ gameId: 'g1', expectedVersion: 3, state: s4, views: viewsOf(s4), log: [] });
  expect(store.snapshot().views).toHaveLength(2);
});

test('createGame writes nothing and returns wrong-status when the room status differs from the expected one', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await seatBoth(store);
  const s = engineState(1);
  const before = store.snapshot();
  expect(await store.createGame({ id: 'g1', roomId: 'r1', state: s, version: 1 }, viewsOf(s),
    [{ seq: 1, forUser: null, text: 'a' }], { status: 'playing', currentGameId: 'g1' }, 'finished')).toBe('wrong-status');
  expect(store.snapshot()).toEqual(before);
  expect(await store.createGame({ id: 'g1', roomId: 'r1', state: s, version: 1 }, viewsOf(s),
    [{ seq: 1, forUser: null, text: 'a' }], { status: 'playing', currentGameId: 'g1' }, 'lobby')).toBe('ok');
  expect(store.snapshot().rooms[0]?.status).toBe('playing');
});

test('createGame returns wrong-status and writes nothing when a seated player has left or has no row', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await store.insertPlayer(player());
  const s = engineState(1);
  const args: Parameters<MemoryStore['createGame']> = [{ id: 'g1', roomId: 'r1', state: s, version: 1 }, viewsOf(s),
    [{ seq: 1, forUser: null, text: 'a' }], { status: 'playing', currentGameId: 'g1' }, 'lobby'];
  const before = store.snapshot();
  // u2 has no row.
  expect(await store.createGame(...args)).toBe('wrong-status');
  expect(store.snapshot()).toEqual(before);
  // u2 has a left row.
  await store.insertPlayer(player({ userId: 'u2', name: 'Bo', seat: 1, left: true }));
  const mid = store.snapshot();
  expect(await store.createGame(...args)).toBe('wrong-status');
  expect(store.snapshot()).toEqual(mid);
  await store.updatePlayer('r1', 'u2', { left: false });
  expect(await store.createGame(...args)).toBe('ok');
});

test('insertPlayer throws not-lobby for a playing or finished room, before the uniqueness checks', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await store.insertPlayer(player());
  await store.updateRoom('r1', { status: 'playing' });
  await expect(store.insertPlayer(player({ userId: 'u2', name: 'Bo', seat: 1 }))).rejects.toMatchObject({ kind: 'not-lobby' });
  await expect(store.insertPlayer(player({ userId: 'u2', name: 'Bo', seat: 1 }))).rejects.toBeInstanceOf(StoreConflict);
  // Same user again: not-lobby wins over already-member, as the trigger fires before the unique index.
  await expect(store.insertPlayer(player())).rejects.toMatchObject({ kind: 'not-lobby' });
  await store.updateRoom('r1', { status: 'finished' });
  await expect(store.insertPlayer(player({ userId: 'u2', name: 'Bo', seat: 1 }))).rejects.toMatchObject({ kind: 'not-lobby' });
  expect(await store.listPlayers('r1')).toHaveLength(1);
});

test('leaveLobby: wrong-status outside the lobby, not-a-member without a row, both write nothing', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await seatBoth(store);
  const before = store.snapshot();
  expect(await store.leaveLobby('r1', 'ux', 1000)).toBe('not-a-member');
  expect(await store.leaveLobby('nope', 'u1', 1000)).toBe('not-a-member');
  expect(store.snapshot()).toEqual(before);
  await store.updateRoom('r1', { status: 'playing' });
  const playing = store.snapshot();
  expect(await store.leaveLobby('r1', 'u1', 1000)).toBe('wrong-status');
  expect(await store.leaveLobby('r1', 'ux', 1000)).toBe('wrong-status');
  expect(store.snapshot()).toEqual(playing);
});

test('leaveLobby: host leaving passes to the next connected seat, wrapping; others keep the host', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room({ hostId: 'u3' }));
  const now = 100000;
  await store.insertPlayer(player({ userId: 'u1', name: 'Ana', seat: 0, lastSeen: now }));
  await store.insertPlayer(player({ userId: 'u2', name: 'Bo', seat: 1, lastSeen: now }));
  await store.insertPlayer(player({ userId: 'u3', name: 'Cy', seat: 2, lastSeen: now }));
  await store.insertPlayer(player({ userId: 'u4', name: 'Di', seat: 3, lastSeen: 0 }));
  // After seat 2 comes seat 3 (stale), then wraps to seat 0 (connected).
  expect(await store.leaveLobby('r1', 'u3', now)).toBe('ok');
  expect((await store.getRoom('r1'))?.hostId).toBe('u1');
  expect((await store.listPlayers('r1')).map(p => p.userId)).toEqual(['u1', 'u2', 'u4']);
  expect(await store.leaveLobby('r1', 'u2', now)).toBe('ok');
  expect((await store.getRoom('r1'))?.hostId).toBe('u1');
  // Nobody connected: the next seat after the leaver.
  expect(await store.leaveLobby('r1', 'u1', now + 10 * 60000)).toBe('ok');
  expect((await store.getRoom('r1'))?.hostId).toBe('u4');
  expect((await store.getRoom('r1'))?.status).toBe('lobby');
});

test('leaveLobby: the last leave finishes the room, also when two last leaves run at once', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await seatBoth(store);
  const res = await Promise.all([store.leaveLobby('r1', 'u1', 1000), store.leaveLobby('r1', 'u2', 1000)]);
  expect(res).toEqual(['ok', 'ok']);
  expect(await store.listPlayers('r1')).toHaveLength(0);
  expect((await store.getRoom('r1'))?.status).toBe('finished');
  expect(await store.leaveLobby('r1', 'u1', 1000)).toBe('wrong-status');
});

test('countLiveRooms counts rooms not finished where the user has a row that is not left', async () => {
  const store = new MemoryStore();
  expect(await store.countLiveRooms('u1')).toBe(0);
  await store.insertRoom(room({ id: 'a', code: 'AAAAA' }));
  await store.insertRoom(room({ id: 'b', code: 'BBBBB' }));
  await store.insertRoom(room({ id: 'c', code: 'CCCCC' }));
  await store.insertRoom(room({ id: 'd', code: 'DDDDD' }));
  for (const id of ['a', 'b', 'c', 'd']) await store.insertPlayer(player({ roomId: id }));
  await store.insertPlayer(player({ roomId: 'a', userId: 'u2', name: 'Bo', seat: 1 }));
  expect(await store.countLiveRooms('u1')).toBe(4);
  await store.updateRoom('b', { status: 'playing' });
  expect(await store.countLiveRooms('u1')).toBe(4);
  await store.updateRoom('c', { status: 'finished' });
  await store.updatePlayer('d', 'u1', { left: true });
  expect(await store.countLiveRooms('u1')).toBe(2);
  expect(await store.countLiveRooms('u2')).toBe(1);
});
