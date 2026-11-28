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

async function seeded() {
  const store = new MemoryStore();
  await store.insertRoom(room());
  const s3 = engineState(3);
  await store.createGame({ id: 'g1', roomId: 'r1', state: s3, version: 3 }, viewsOf(s3),
    [{ seq: 1, forUser: null, text: 'hello' }], { status: 'playing', currentGameId: 'g1' });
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
  expect(await store.lastLogSeq('g1')).toBe(1);
  expect(await store.lastLogSeq('nope')).toBe(0);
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
  await store.insertPlayer(player());
  await store.insertPlayer(player({ userId: 'u2', name: 'Bo', seat: 1 }));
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
  expect(await store.lastLogSeq('g1')).toBe(2);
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

test('MemoryStore.insertRoom rejects a duplicate live code', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await expect(store.insertRoom(room({ id: 'r2' }))).rejects.toMatchObject({ kind: 'code-taken' });
  await expect(store.insertRoom(room({ id: 'r2' }))).rejects.toBeInstanceOf(StoreConflict);
  await store.updateRoom('r1', { status: 'finished' });
  await store.insertRoom(room({ id: 'r3' }));
  expect((await store.getRoomByCode('ABCDE'))?.id).toBe('r3');
});

test('MemoryStore.insertPlayer rejects a duplicate seat or a name differing only by case', async () => {
  const store = new MemoryStore();
  await store.insertRoom(room());
  await store.insertPlayer(player());
  await expect(store.insertPlayer(player({ userId: 'u2', name: 'Bo' }))).rejects.toMatchObject({ kind: 'seat-taken' });
  await expect(store.insertPlayer(player({ userId: 'u2', name: 'ANA', seat: 1 }))).rejects.toMatchObject({ kind: 'name-taken' });
  await store.insertPlayer(player({ userId: 'u2', name: 'Bo', seat: 1 }));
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
