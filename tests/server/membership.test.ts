import { expect, test } from 'vitest';
import { MemoryStore } from '../../supabase/functions/_shared/server/memoryStore.ts';
import { CONNECTED_MS, GONE_MS } from '../../supabase/functions/_shared/server/codes.ts';
import { createRoom, joinRoom } from '../../supabase/functions/_shared/server/lobby.ts';
import { playMove, startGame } from '../../supabase/functions/_shared/server/game.ts';
import {
  isConnected, isGone, leaveRoom, rematch, removeGonePlayer,
} from '../../supabase/functions/_shared/server/membership.ts';
import type { Deps, RoomPlayerRow } from '../../supabase/functions/_shared/server/types.ts';
import { legalMoves } from '../../supabase/functions/_shared/rules/index.ts';
import type { GameState } from '../../supabase/functions/_shared/rules/index.ts';
import { countAllCards, seed4 } from '../rules/helpers.ts';
import { CREEPER_CARDS } from '../../supabase/functions/_shared/rules/setup.ts';

const NAMES = ['Ana', 'Bo', 'Cy', 'Di', 'Ed', 'Flo'];
const START = 1000;

function mk(seed = 1) {
  const store = new MemoryStore();
  let n = 0;
  let s = seed;
  const d: Deps = {
    store, now: START,
    random: { seed: () => seed4(s++), uuid: () => `id-${++n}`, letters: () => 'ABCDE' },
  };
  return { store, d };
}

async function lobby(count: number, turnTimerMs: number | null = null, seed = 1) {
  const { store, d } = mk(seed);
  const c = await createRoom(d, 'u1', { name: NAMES[0], turnTimerMs });
  if (!c.ok) throw new Error('create failed');
  for (let i = 2; i <= count; i++) {
    const j = await joinRoom(d, `u${i}`, { code: c.data.code, name: NAMES[i - 1] });
    if (!j.ok) throw new Error('join failed');
  }
  return { store, d, roomId: c.data.roomId };
}

async function started(count: number, turnTimerMs: number | null = null, seed = 1) {
  const l = await lobby(count, turnTimerMs, seed);
  const s = await startGame(l.d, 'u1', { roomId: l.roomId });
  if (!s.ok) throw new Error(`start failed: ${s.error}`);
  return { ...l, gameId: s.data.gameId };
}

function stateOf(store: MemoryStore, gameId: string): GameState {
  const g = store.snapshot().games.find(x => x.id === gameId);
  if (!g) throw new Error('no game');
  return g.state;
}

function rowOf(store: MemoryStore, userId: string): RoomPlayerRow {
  const p = store.snapshot().players.find(x => x.userId === userId);
  if (!p) throw new Error(`no row for ${userId}`);
  return p;
}

// Games here start with the room default, Creepers off, so the Creeper cards are not in them.
const TOTAL_CARDS = 101 - CREEPER_CARDS.size;

/** Plays first legal moves until the room is finished. */
async function playToEnd(store: MemoryStore, d: Deps, roomId: string, gameId: string) {
  for (let i = 0; i < 2000 && store.snapshot().rooms[0]!.status === 'playing'; i++) {
    const s = stateOf(store, gameId);
    const actor = s.pending[0]?.player ?? s.turn.player;
    const move = legalMoves(s, actor)[0]!;
    const r = await playMove(d, actor, { roomId, expectedVersion: s.version, move });
    if (!r.ok) throw new Error(`move failed: ${r.error}`);
  }
  if (store.snapshot().rooms[0]!.status !== 'finished') throw new Error('game did not finish');
}

test('isConnected and isGone use CONNECTED_MS and GONE_MS with strict gone boundary', () => {
  const r = { lastSeen: 0 } as RoomPlayerRow;
  expect(isConnected(r, CONNECTED_MS)).toBe(true);
  expect(isConnected(r, CONNECTED_MS + 1)).toBe(false);
  expect(isGone(r, GONE_MS)).toBe(false);
  expect(isGone(r, GONE_MS + 1)).toBe(true);
});

test('leave during game: player removed, cards to discard, version bumped, row left', async () => {
  const { store, d, roomId, gameId } = await started(3);
  const s0 = stateOf(store, gameId);
  const leaver = s0.players.find(p => p.id !== s0.turn.player)!;
  const theirCards = [...leaver.hand, ...leaver.inPlay];
  expect(theirCards.length).toBeGreaterThan(0);

  expect(await leaveRoom(d, leaver.id, { roomId })).toEqual({ ok: true, data: { left: true } });
  const s1 = stateOf(store, gameId);
  expect(s1.version).toBe(s0.version + 1);
  expect(store.snapshot().games[0]!.version).toBe(s1.version);
  const gone = s1.players.find(p => p.id === leaver.id)!;
  expect(gone.removed).toBe(true);
  expect(gone.hand).toEqual([]);
  expect(gone.inPlay).toEqual([]);
  for (const c of theirCards) expect(s1.discard).toContain(c);
  expect(countAllCards(s1)).toBe(TOTAL_CARDS);
  expect(rowOf(store, leaver.id).left).toBe(true);
  expect(s1.ended).toBeNull();
  expect(store.snapshot().rooms[0]!.status).toBe('playing');
  for (const v of store.snapshot().views) expect(v.view.version).toBe(s1.version);

  // Already left: no longer a member.
  expect(await leaveRoom(d, leaver.id, { roomId })).toEqual({ ok: false, error: 'not-a-member' });
  expect(await leaveRoom(d, 'u1', { roomId: 5 })).toEqual({ ok: false, error: 'bad-request' });
  expect(await leaveRoom(d, 'u1', { roomId: 'nope' })).toEqual({ ok: false, error: 'not-found' });
});

test('current player leaves: turn passes', async () => {
  const { store, d, roomId, gameId } = await started(3);
  const s0 = stateOf(store, gameId);
  const cur = s0.turn.player;
  const seat = s0.players.findIndex(p => p.id === cur);
  const nextId = s0.players[(seat + 1) % 3]!.id;

  expect((await leaveRoom(d, cur, { roomId })).ok).toBe(true);
  const s1 = stateOf(store, gameId);
  expect(s1.turn.player).toBe(nextId);
  expect(s1.players.find(p => p.id === cur)!.removed).toBe(true);
  expect(s1.ended).toBeNull();
  expect(countAllCards(s1)).toBe(TOTAL_CARDS);
  expect(rowOf(store, cur).left).toBe(true);
});

test('leave leaves 1 player: game ends not-enough-players, room finished', async () => {
  const { store, d, roomId, gameId } = await started(2);
  expect((await leaveRoom(d, 'u2', { roomId })).ok).toBe(true);
  const s1 = stateOf(store, gameId);
  expect(s1.ended).toBe('not-enough-players');
  expect(s1.winner).toBeNull();
  expect(countAllCards(s1)).toBe(TOTAL_CARDS);
  const snap = store.snapshot();
  expect(snap.rooms[0]!.status).toBe('finished');
  expect(rowOf(store, 'u2').left).toBe(true);
  // The left player still gets the final view.
  expect(snap.views.find(v => v.userId === 'u2')!.view.ended).toBe('not-enough-players');

  // Leaving a finished room marks the row left; the host passes only when someone remains.
  expect(await leaveRoom(d, 'u1', { roomId })).toEqual({ ok: true, data: { left: true } });
  expect(rowOf(store, 'u1').left).toBe(true);
  expect(stateOf(store, gameId).version).toBe(s1.version);
});

test('host leaves mid-game: host passes to next connected seat', async () => {
  const { store, d, roomId, gameId } = await started(4);
  d.now = START + CONNECTED_MS + 5000;
  // u2 is stale, u3 is connected, so u3 becomes host.
  await store.updatePlayer(roomId, 'u3', { lastSeen: d.now });
  await store.updatePlayer(roomId, 'u4', { lastSeen: d.now });
  const v0 = stateOf(store, gameId).version;
  expect((await leaveRoom(d, 'u1', { roomId })).ok).toBe(true);
  const snap = store.snapshot();
  expect(snap.rooms[0]!.hostId).toBe('u3');
  expect(rowOf(store, 'u1').left).toBe(true);
  expect(stateOf(store, gameId).version).toBe(v0 + 1);

  // A non-host leaving keeps the host.
  expect((await leaveRoom(d, 'u4', { roomId })).ok).toBe(true);
  expect(store.snapshot().rooms[0]!.hostId).toBe('u3');
});

test('host leaves a finished room: host passes, game untouched', async () => {
  const { store, d, roomId, gameId } = await started(3);
  await playToEnd(store, d, roomId, gameId);
  const before = stateOf(store, gameId);
  expect((await leaveRoom(d, 'u1', { roomId })).ok).toBe(true);
  expect(store.snapshot().rooms[0]!.hostId).toBe('u2');
  expect(rowOf(store, 'u1').left).toBe(true);
  expect(stateOf(store, gameId)).toEqual(before);
});

test('leaveRoom in the lobby deletes the row', async () => {
  const { store, d, roomId } = await lobby(2);
  expect(await leaveRoom(d, 'u2', { roomId })).toEqual({ ok: true, data: { left: true } });
  expect(store.snapshot().players.map(p => p.userId)).toEqual(['u1']);
});

test('leaveRoom during a game survives one lost commit race', async () => {
  const { store, d, roomId, gameId } = await started(3);
  const v0 = stateOf(store, gameId).version;
  store.failNextCommit();
  expect((await leaveRoom(d, 'u2', { roomId })).ok).toBe(true);
  expect(stateOf(store, gameId).version).toBe(v0 + 1);
  expect(rowOf(store, 'u2').left).toBe(true);
});

test('removeGonePlayer: rejected when target seen 9 minutes ago, ok at 10 minutes and 1 ms', async () => {
  const { store, d, roomId, gameId } = await started(3);
  const v0 = stateOf(store, gameId).version;

  for (const at of [START + 9 * 60000, START + GONE_MS]) {
    d.now = at;
    await store.updatePlayer(roomId, 'u1', { lastSeen: at });
    expect(await removeGonePlayer(d, 'u1', { roomId, target: 'u2' })).toEqual({ ok: false, error: 'not-gone' });
  }
  expect(stateOf(store, gameId).version).toBe(v0);
  expect(rowOf(store, 'u2').left).toBe(false);

  d.now = START + GONE_MS + 1;
  await store.updatePlayer(roomId, 'u1', { lastSeen: d.now - 1000 });
  const res = await removeGonePlayer(d, 'u1', { roomId, target: 'u2' });
  expect(res).toEqual({ ok: true, data: { version: v0 + 1 } });
  const s1 = stateOf(store, gameId);
  expect(s1.version).toBe(v0 + 1);
  expect(s1.players.find(p => p.id === 'u2')!.removed).toBe(true);
  expect(countAllCards(s1)).toBe(TOTAL_CARDS);
  expect(rowOf(store, 'u2').left).toBe(true);
  expect(rowOf(store, 'u1').lastSeen).toBe(d.now);

  // Removed target is no longer a valid target.
  expect(await removeGonePlayer(d, 'u1', { roomId, target: 'u2' })).toEqual({ ok: false, error: 'bad-request' });
});

test('removeGonePlayer: removing the gone host passes the host to a connected player', async () => {
  const { store, d, roomId, gameId } = await started(3);
  d.now = START + GONE_MS + 1;
  await store.updatePlayer(roomId, 'u3', { lastSeen: d.now });
  const res = await removeGonePlayer(d, 'u3', { roomId, target: 'u1' });
  expect(res.ok).toBe(true);
  expect(store.snapshot().rooms[0]!.hostId).toBe('u3');
  expect(rowOf(store, 'u1').left).toBe(true);
  expect(countAllCards(stateOf(store, gameId))).toBe(TOTAL_CARDS);
});

test('removeGonePlayer: caller must be connected and must not target self', async () => {
  const { store, d, roomId, gameId } = await started(3);
  const v0 = stateOf(store, gameId).version;
  d.now = START + GONE_MS + 1;

  // Caller u1 was last seen at START: not connected.
  expect(await removeGonePlayer(d, 'u1', { roomId, target: 'u2' })).toEqual({ ok: false, error: 'bad-request' });
  await store.updatePlayer(roomId, 'u1', { lastSeen: d.now });
  expect(await removeGonePlayer(d, 'u1', { roomId, target: 'u1' })).toEqual({ ok: false, error: 'bad-request' });
  expect(await removeGonePlayer(d, 'u1', { roomId, target: 7 })).toEqual({ ok: false, error: 'bad-request' });
  expect(await removeGonePlayer(d, 'u1', { roomId, target: 'ux' })).toEqual({ ok: false, error: 'bad-request' });
  expect(await removeGonePlayer(d, 'u1', { roomId: 3, target: 'u2' })).toEqual({ ok: false, error: 'bad-request' });
  expect(await removeGonePlayer(d, 'ux', { roomId, target: 'u2' })).toEqual({ ok: false, error: 'not-a-member' });
  expect(await removeGonePlayer(d, 'u1', { roomId: 'nope', target: 'u2' })).toEqual({ ok: false, error: 'not-found' });
  expect(stateOf(store, gameId).version).toBe(v0);

  // A target that already left is not a valid target.
  await store.updatePlayer(roomId, 'u3', { lastSeen: d.now });
  expect((await leaveRoom(d, 'u3', { roomId })).ok).toBe(true);
  expect(await removeGonePlayer(d, 'u1', { roomId, target: 'u3' })).toEqual({ ok: false, error: 'bad-request' });

  // Lobby rooms are not playing.
  const l = await lobby(2);
  expect(await removeGonePlayer(l.d, 'u1', { roomId: l.roomId, target: 'u2' })).toEqual({ ok: false, error: 'wrong-status' });
});

test('rematch: host only, finished only, same seat order, new game, playing', async () => {
  const { store, d, roomId, gameId } = await started(3, 60000);
  expect(await rematch(d, 'u1', { roomId })).toEqual({ ok: false, error: 'wrong-status' });
  await playToEnd(store, d, roomId, gameId);
  const old = stateOf(store, gameId);

  expect(await rematch(d, 'u2', { roomId })).toEqual({ ok: false, error: 'not-host' });
  expect(await rematch(d, 'ux', { roomId })).toEqual({ ok: false, error: 'not-a-member' });
  expect(await rematch(d, 'u1', { roomId: 1 })).toEqual({ ok: false, error: 'bad-request' });

  const res = await rematch(d, 'u1', { roomId });
  if (!res.ok) throw new Error(res.error);
  expect(res.data.gameId).not.toBe(gameId);
  const snap = store.snapshot();
  const room = snap.rooms[0]!;
  expect(room.status).toBe('playing');
  expect(room.currentGameId).toBe(res.data.gameId);
  const g = stateOf(store, res.data.gameId);
  expect(res.data.version).toBe(g.version);
  expect(g.players.map(p => p.id)).toEqual(['u1', 'u2', 'u3']);
  expect(g.settings.turnTimerMs).toBe(60000);
  expect(g.rng).not.toEqual(old.rng);
  expect(g.ended).toBeNull();
  expect(countAllCards(g)).toBe(TOTAL_CARDS);
  expect(snap.views.filter(v => v.gameId === res.data.gameId).map(v => v.userId).sort()).toEqual(['u1', 'u2', 'u3']);
  // The old game is untouched.
  expect(stateOf(store, gameId)).toEqual(old);

  expect(await rematch(d, 'u1', { roomId })).toEqual({ ok: false, error: 'wrong-status' });
});

test('rematch skips players who left; fewer than 2 gives not-enough-players', async () => {
  const { store, d, roomId, gameId } = await started(4);
  expect((await leaveRoom(d, 'u2', { roomId })).ok).toBe(true);
  await playToEnd(store, d, roomId, gameId);

  const res = await rematch(d, 'u1', { roomId });
  if (!res.ok) throw new Error(res.error);
  const g = stateOf(store, res.data.gameId);
  expect(g.players.map(p => p.id)).toEqual(['u1', 'u3', 'u4']);
  const snap = store.snapshot();
  expect(snap.views.filter(v => v.gameId === res.data.gameId).map(v => v.userId).sort()).toEqual(['u1', 'u3', 'u4']);
  expect(rowOf(store, 'u2').left).toBe(true);

  // Down to one player: the game ends, then rematch is refused.
  const two = await started(3);
  expect((await leaveRoom(two.d, 'u2', { roomId: two.roomId })).ok).toBe(true);
  expect((await leaveRoom(two.d, 'u3', { roomId: two.roomId })).ok).toBe(true);
  expect(two.store.snapshot().rooms[0]!.status).toBe('finished');
  expect(await rematch(two.d, 'u1', { roomId: two.roomId })).toEqual({ ok: false, error: 'not-enough-players' });
});

test('rematch gives wrong-status and writes nothing when the room status changes before the write', async () => {
  const { store, d, roomId, gameId } = await started(2);
  await playToEnd(store, d, roomId, gameId);
  const real = store.createGame.bind(store);
  store.createGame = async (...args) => {
    await store.updateRoom(roomId, { status: 'playing' });
    return real(...args);
  };
  const before = store.snapshot().games.length;
  expect(await rematch(d, 'u1', { roomId })).toEqual({ ok: false, error: 'wrong-status' });
  expect(store.snapshot().games).toHaveLength(before);
});

test('removeGonePlayer removes a left row that the engine still lists as active, without the gone wait', async () => {
  const { store, d, roomId, gameId } = await started(3);
  await playToEnd(store, d, roomId, gameId);
  const r = await rematch(d, 'u1', { roomId });
  if (!r.ok) throw new Error(r.error);
  // A finished-room leave that raced the rematch: the row is left but u2 is active in the new game.
  await store.updatePlayer(roomId, 'u2', { left: true });
  const s0 = stateOf(store, r.data.gameId);
  expect(s0.players.find(p => p.id === 'u2')!.removed).toBe(false);
  expect(await leaveRoom(d, 'u2', { roomId })).toEqual({ ok: false, error: 'not-a-member' });

  await store.updatePlayer(roomId, 'u3', { lastSeen: d.now });
  const res = await removeGonePlayer(d, 'u3', { roomId, target: 'u2' });
  expect(res).toEqual({ ok: true, data: { version: s0.version + 1 } });
  const s1 = stateOf(store, r.data.gameId);
  expect(s1.players.find(p => p.id === 'u2')!.removed).toBe(true);
  expect(countAllCards(s1)).toBe(TOTAL_CARDS);
  expect(rowOf(store, 'u2').left).toBe(true);

  // The caller must still be connected.
  const t = await started(3);
  await playToEnd(t.store, t.d, t.roomId, t.gameId);
  const r2 = await rematch(t.d, 'u1', { roomId: t.roomId });
  if (!r2.ok) throw new Error(r2.error);
  await t.store.updatePlayer(t.roomId, 'u2', { left: true });
  t.d.now += CONNECTED_MS + 1;
  expect(await removeGonePlayer(t.d, 'u3', { roomId: t.roomId, target: 'u2' })).toEqual({ ok: false, error: 'bad-request' });
});

test('rematch: when the host row has left, the passHost pick may start it and becomes host', async () => {
  const { store, d, roomId, gameId } = await started(3);
  await playToEnd(store, d, roomId, gameId);
  // Concurrent leaves left the host on a left row.
  await store.updatePlayer(roomId, 'u1', { left: true });
  expect(store.snapshot().rooms[0]!.hostId).toBe('u1');
  // Everyone is connected, so the pick is the next seat after u1: u2. u3 is not the pick.
  expect(await rematch(d, 'u3', { roomId })).toEqual({ ok: false, error: 'not-host' });
  const res = await rematch(d, 'u2', { roomId });
  if (!res.ok) throw new Error(res.error);
  const room = store.snapshot().rooms[0]!;
  expect(room.hostId).toBe('u2');
  expect(room.status).toBe('playing');
  expect(stateOf(store, res.data.gameId).players.map(p => p.id)).toEqual(['u2', 'u3']);
});

test('leaving a finished room twice gives not-a-member; removeGonePlayer in a finished room gives wrong-status', async () => {
  const { store, d, roomId, gameId } = await started(3);
  await playToEnd(store, d, roomId, gameId);
  expect((await leaveRoom(d, 'u3', { roomId })).ok).toBe(true);
  expect(await leaveRoom(d, 'u3', { roomId })).toEqual({ ok: false, error: 'not-a-member' });
  d.now = START + GONE_MS + 1;
  await store.updatePlayer(roomId, 'u1', { lastSeen: d.now });
  expect(await removeGonePlayer(d, 'u1', { roomId, target: 'u2' })).toEqual({ ok: false, error: 'wrong-status' });
});

test('rematch: when the host is disconnected, the passHost pick may start it and becomes host', async () => {
  const { store, d, roomId, gameId } = await started(3);
  await playToEnd(store, d, roomId, gameId);
  d.now += CONNECTED_MS + 1;
  // u1 (host) and u2 are stale, u3 is connected: the pick is u3.
  await store.updatePlayer(roomId, 'u3', { lastSeen: d.now });
  expect(await rematch(d, 'u2', { roomId })).toEqual({ ok: false, error: 'not-host' });
  const before = store.snapshot().games.length;
  const res = await rematch(d, 'u3', { roomId });
  if (!res.ok) throw new Error(res.error);
  const room = store.snapshot().rooms[0]!;
  expect(room.hostId).toBe('u3');
  expect(room.status).toBe('playing');
  expect(store.snapshot().games).toHaveLength(before + 1);
  expect(stateOf(store, res.data.gameId).players.map(p => p.id)).toEqual(['u1', 'u2', 'u3']);
});

test('leaveRoom in the lobby that loses the race with start-game leaves the new game instead', async () => {
  const { store, d, roomId } = await lobby(3);
  const real = store.leaveLobby.bind(store);
  let raced = false;
  store.leaveLobby = async (...args) => {
    if (!raced) {
      raced = true;
      const s = await startGame(d, 'u1', { roomId });
      if (!s.ok) throw new Error(s.error);
    }
    return real(...args);
  };
  expect(await leaveRoom(d, 'u2', { roomId })).toEqual({ ok: true, data: { left: true } });
  const room = store.snapshot().rooms[0]!;
  expect(room.status).toBe('playing');
  const s1 = stateOf(store, room.currentGameId!);
  expect(s1.players.find(p => p.id === 'u2')!.removed).toBe(true);
  expect(rowOf(store, 'u2').left).toBe(true);
  expect(countAllCards(s1)).toBe(TOTAL_CARDS);
});

test('removeGonePlayer heals a player active in the engine with no room row, without the gone wait', async () => {
  const { store, d, roomId, gameId } = await started(3);
  const v0 = stateOf(store, gameId).version;
  // A lobby leave that raced the start before leave_lobby existed: the row is gone, the player is active.
  await store.deletePlayer(roomId, 'u2');
  const res = await removeGonePlayer(d, 'u3', { roomId, target: 'u2' });
  expect(res).toEqual({ ok: true, data: { version: v0 + 1 } });
  const s1 = stateOf(store, gameId);
  expect(s1.players.find(p => p.id === 'u2')!.removed).toBe(true);
  expect(countAllCards(s1)).toBe(TOTAL_CARDS);
  // Now removed with no row: not a valid target.
  expect(await removeGonePlayer(d, 'u3', { roomId, target: 'u2' })).toEqual({ ok: false, error: 'bad-request' });

  // The caller must still be connected.
  const t = await started(3);
  await t.store.deletePlayer(t.roomId, 'u2');
  t.d.now += CONNECTED_MS + 1;
  expect(await removeGonePlayer(t.d, 'u3', { roomId: t.roomId, target: 'u2' })).toEqual({ ok: false, error: 'bad-request' });
});

test('removeGonePlayer: a retry that finds the target already removed by someone else returns ok', async () => {
  const { store, d, roomId, gameId } = await started(3);
  const v0 = stateOf(store, gameId).version;
  d.now = START + GONE_MS + 1;
  await store.updatePlayer(roomId, 'u1', { lastSeen: d.now });
  await store.updatePlayer(roomId, 'u3', { lastSeen: d.now });
  // Another caller commits the same removal first, so this caller's commit loses the race.
  const real = store.commitGame.bind(store);
  let raced = false;
  store.commitGame = async c => {
    if (!raced) {
      raced = true;
      await real(c);
      return 'stale-version';
    }
    return real(c);
  };
  const res = await removeGonePlayer(d, 'u1', { roomId, target: 'u2' });
  expect(res).toEqual({ ok: true, data: { version: v0 + 1 } });
  expect(stateOf(store, gameId).version).toBe(v0 + 1);
  expect(rowOf(store, 'u2').left).toBe(true);
});
