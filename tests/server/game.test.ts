import { expect, test } from 'vitest';
import { MemoryStore } from '../../supabase/functions/_shared/server/memoryStore.ts';
import { CONNECTED_MS } from '../../supabase/functions/_shared/server/codes.ts';
import { createRoom, joinRoom } from '../../supabase/functions/_shared/server/lobby.ts';
import { buildCommit, claimTimeout, memberOf, playMove, startGame } from '../../supabase/functions/_shared/server/game.ts';
import type { Deps, RoomPlayerRow } from '../../supabase/functions/_shared/server/types.ts';
import { legalMoves } from '../../supabase/functions/_shared/rules/index.ts';
import type { GameState, Move } from '../../supabase/functions/_shared/rules/index.ts';

const NAMES = ['Ana', 'Bo', 'Cy', 'Di', 'Ed', 'Flo'];

function mk(now = 1000) {
  const store = new MemoryStore();
  let n = 0;
  const d: Deps = {
    store, now,
    random: { seed: () => [1, 2, 3, 4], uuid: () => `id-${++n}`, letters: () => 'ABCDE' },
  };
  return { store, d };
}

/** A lobby with `count` players u1..uN, u1 hosting. */
async function lobby(count: number, turnTimerMs: number | null = null) {
  const { store, d } = mk();
  const c = await createRoom(d, 'u1', { name: NAMES[0], turnTimerMs });
  if (!c.ok) throw new Error('create failed');
  for (let i = 2; i <= count; i++) {
    const j = await joinRoom(d, `u${i}`, { code: c.data.code, name: NAMES[i - 1] });
    if (!j.ok) throw new Error('join failed');
  }
  return { store, d, roomId: c.data.roomId };
}

async function started(count = 2, turnTimerMs: number | null = null) {
  const l = await lobby(count, turnTimerMs);
  const s = await startGame(l.d, 'u1', { roomId: l.roomId });
  if (!s.ok) throw new Error(`start failed: ${s.error}`);
  return { ...l, gameId: s.data.gameId };
}

function stateOf(store: MemoryStore, gameId: string): GameState {
  const g = store.snapshot().games.find(x => x.id === gameId);
  if (!g) throw new Error('no game');
  return g.state;
}

/** The player who must act now: the owner of the first open prompt, else the turn player. */
function actorOf(s: GameState): string {
  return s.pending[0]?.player ?? s.turn.player;
}

/** Plays the first legal move for whoever must act, through the handler. */
async function step(store: MemoryStore, d: Deps, roomId: string, gameId: string) {
  const s = stateOf(store, gameId);
  const actor = actorOf(s);
  const move = legalMoves(s, actor)[0];
  if (!move) throw new Error('no legal move');
  return playMove(d, actor, { roomId, expectedVersion: s.version, move });
}

test('startGame: host only, needs 2 players, writes state, one view per player, room playing', async () => {
  const solo = await lobby(1);
  expect(await startGame(solo.d, 'u1', { roomId: solo.roomId })).toEqual({ ok: false, error: 'not-enough-players' });

  const { store, d, roomId } = await lobby(3);
  expect(await startGame(d, 'u2', { roomId })).toEqual({ ok: false, error: 'not-host' });
  expect(await startGame(d, 'ux', { roomId })).toEqual({ ok: false, error: 'not-a-member' });
  expect(await startGame(d, 'u1', { roomId: 'nope' })).toEqual({ ok: false, error: 'not-found' });
  expect(await startGame(d, 'u1', { roomId: 7 })).toEqual({ ok: false, error: 'bad-request' });
  expect(await startGame(d, 'u1', { roomId, turnTimerMs: 5000 })).toEqual({ ok: false, error: 'bad-request' });
  expect(store.snapshot().games).toHaveLength(0);

  const res = await startGame(d, 'u1', { roomId, turnTimerMs: 60000 });
  if (!res.ok) throw new Error(res.error);
  const snap = store.snapshot();
  expect(snap.games).toHaveLength(1);
  const game = snap.games[0]!;
  expect(game.id).toBe(res.data.gameId);
  expect(game.roomId).toBe(roomId);
  expect(game.version).toBe(game.state.version);
  expect(res.data.version).toBe(game.state.version);
  expect(game.state.players.map(p => [p.id, p.name])).toEqual([['u1', 'Ana'], ['u2', 'Bo'], ['u3', 'Cy']]);
  expect(game.state.settings.turnTimerMs).toBe(60000);
  expect(snap.views.map(v => v.userId).sort()).toEqual(['u1', 'u2', 'u3']);
  for (const v of snap.views) expect(v.view.me).toBe(v.userId);
  const room = snap.rooms[0]!;
  expect(room.status).toBe('playing');
  expect(room.currentGameId).toBe(res.data.gameId);
  expect(room.settings.turnTimerMs).toBe(60000);
  expect(snap.log.filter(l => l.forUser === null).map(l => l.seq)).toEqual(game.state.log.map(e => e.seq));

  expect(await startGame(d, 'u1', { roomId })).toEqual({ ok: false, error: 'wrong-status' });
});

test('startGame can leave out Creepers, and the room keeps the choice', async () => {
  const { store, d, roomId } = await lobby(2);
  expect(await startGame(d, 'u1', { roomId, creepers: 'no' })).toEqual({ ok: false, error: 'bad-request' });
  const res = await startGame(d, 'u1', { roomId, creepers: false });
  if (!res.ok) throw new Error(res.error);
  const snap = store.snapshot();
  const s = snap.games[0]!.state;
  const cards = [...s.deck, ...s.discard, ...s.players.flatMap(p => [...p.hand, ...p.inPlay])];
  expect(cards.some(id => id.startsWith('c-'))).toBe(false);
  expect(snap.rooms[0]!.settings.creepers).toBe(false);
});

test('startGame keeps the room timer when none is given', async () => {
  const { store, d, roomId } = await lobby(2, 120000);
  const res = await startGame(d, 'u1', { roomId });
  expect(res.ok).toBe(true);
  expect(store.snapshot().games[0]!.state.settings.turnTimerMs).toBe(120000);
});

test('views written never contain another player hand card ids or deck order', async () => {
  const { store, d, roomId, gameId } = await started(3);
  for (let i = 0; i < 10; i++) expect((await step(store, d, roomId, gameId)).ok).toBe(true);
  const snap = store.snapshot();
  const s = stateOf(store, gameId);
  expect(snap.views).toHaveLength(3);
  for (const v of snap.views) {
    const json = JSON.stringify(v.view);
    const hidden = [...s.deck, ...s.players.filter(p => p.id !== v.userId).flatMap(p => p.hand)];
    expect(hidden.length).toBeGreaterThan(0);
    for (const id of hidden) expect(json).not.toContain(`"${id}"`);
    expect(v.view.version).toBe(s.version);
  }
});

test('playMove applies a legal move and bumps version; engine errors pass through', async () => {
  const { store, d, roomId, gameId } = await started(2);
  const s0 = stateOf(store, gameId);
  const other = s0.players.find(p => p.id !== s0.turn.player)!.id;
  const wrong = await playMove(d, other, { roomId, expectedVersion: s0.version, move: { type: 'end-turn' } });
  expect(wrong).toEqual({ ok: false, error: 'not-your-turn' });
  expect(stateOf(store, gameId).version).toBe(s0.version);

  const later = { ...d, now: 7000 };
  const move = legalMoves(s0, s0.turn.player)[0]!;
  const res = await playMove(later, s0.turn.player, { roomId, expectedVersion: s0.version, move });
  expect(res).toEqual({ ok: true, data: { version: s0.version + 1 } });
  const snap = store.snapshot();
  expect(snap.games[0]!.version).toBe(s0.version + 1);
  expect(snap.games[0]!.state.version).toBe(s0.version + 1);
  for (const v of snap.views) expect(v.view.version).toBe(s0.version + 1);
  expect(snap.players.find(p => p.userId === s0.turn.player)!.lastSeen).toBe(7000);
  expect(snap.players.find(p => p.userId === other)!.lastSeen).toBe(1000);
});

test('playMove with an old expectedVersion gives stale-version and writes nothing', async () => {
  const { store, d, roomId, gameId } = await started(2);
  expect((await step(store, d, roomId, gameId)).ok).toBe(true);
  const before = store.snapshot();
  const s = stateOf(store, gameId);
  const actor = actorOf(s);
  const move = legalMoves(s, actor)[0]!;
  const res = await playMove({ ...d, now: 9000 }, actor, { roomId, expectedVersion: s.version - 1, move });
  expect(res).toEqual({ ok: false, error: 'stale-version' });
  expect(store.snapshot()).toEqual(before);
});

test('two moves at the same version: one ok, the other stale-version, no partial rows', async () => {
  const { store, d, roomId, gameId } = await started(2);
  const s = stateOf(store, gameId);
  const actor = actorOf(s);
  const moves = legalMoves(s, actor);
  const a = moves[0]!;
  const b = moves[1] ?? a;
  const results = await Promise.all([
    playMove(d, actor, { roomId, expectedVersion: s.version, move: a }),
    playMove(d, actor, { roomId, expectedVersion: s.version, move: b }),
  ]);
  expect(results.filter(r => r.ok)).toHaveLength(1);
  expect(results.filter(r => !r.ok)).toEqual([{ ok: false, error: 'stale-version' }]);
  const snap = store.snapshot();
  const after = snap.games[0]!.state;
  expect(after.version).toBe(s.version + 1);
  // Log rows match the stored state exactly: no rows from the losing move.
  expect(snap.log.filter(l => l.forUser === null).map(l => [l.seq, l.text])).toEqual(after.log.map(e => [e.seq, e.text]));
  for (const v of snap.views) expect(v.view.version).toBe(after.version);
});

test('a commit that loses the race returns stale-version, writes nothing, and leaves lastSeen alone', async () => {
  const { store, d, roomId, gameId } = await started(2);
  const before = store.snapshot();
  const s = stateOf(store, gameId);
  const move = legalMoves(s, s.turn.player)[0]!;
  store.failNextCommit();
  const res = await playMove({ ...d, now: 9000 }, s.turn.player, { roomId, expectedVersion: s.version, move });
  expect(res).toEqual({ ok: false, error: 'stale-version' });
  expect(store.snapshot()).toEqual(before);
});

test('non-member calling playMove or claimTimeout gets not-a-member', async () => {
  const { store, d, roomId, gameId } = await started(3);
  const s = stateOf(store, gameId);
  const move: Move = { type: 'end-turn' };
  expect(await playMove(d, 'ux', { roomId, expectedVersion: s.version, move })).toEqual({ ok: false, error: 'not-a-member' });
  expect(await claimTimeout(d, 'ux', { roomId })).toEqual({ ok: false, error: 'not-a-member' });
  await store.updatePlayer(roomId, 'u3', { left: true });
  expect(await playMove(d, 'u3', { roomId, expectedVersion: s.version, move })).toEqual({ ok: false, error: 'not-a-member' });
  expect(await claimTimeout(d, 'u3', { roomId })).toEqual({ ok: false, error: 'not-a-member' });
  expect(await memberOf(d, roomId, 'u3')).toBeNull();
  expect((await memberOf(d, roomId, 'u1'))?.me.userId).toBe('u1');
  expect(await playMove(d, 'u1', { roomId: 'nope', expectedVersion: s.version, move })).toEqual({ ok: false, error: 'not-found' });
  expect(await claimTimeout(d, 'u1', { roomId: 'nope' })).toEqual({ ok: false, error: 'not-found' });
});

test('playMove and claimTimeout need a playing room', async () => {
  const { d, roomId } = await lobby(2);
  expect(await playMove(d, 'u1', { roomId, expectedVersion: 0, move: { type: 'end-turn' } })).toEqual({ ok: false, error: 'wrong-status' });
  expect(await claimTimeout(d, 'u1', { roomId })).toEqual({ ok: false, error: 'wrong-status' });
});

test('malformed move gives bad-request', async () => {
  const { store, d, roomId, gameId } = await started(2);
  const before = store.snapshot();
  const v = stateOf(store, gameId).version;
  const me = stateOf(store, gameId).turn.player;
  expect(await playMove(d, me, { roomId, expectedVersion: v, move: { type: 'fly' } })).toEqual({ ok: false, error: 'bad-request' });
  expect(await playMove(d, me, { roomId, expectedVersion: v, move: null })).toEqual({ ok: false, error: 'bad-request' });
  expect(await playMove(d, me, { roomId, expectedVersion: '0', move: { type: 'end-turn' } })).toEqual({ ok: false, error: 'bad-request' });
  expect(await playMove(d, me, { roomId, expectedVersion: 0.5, move: { type: 'end-turn' } })).toEqual({ ok: false, error: 'bad-request' });
  expect(await playMove(d, me, { roomId: 3, expectedVersion: v, move: { type: 'end-turn' } })).toEqual({ ok: false, error: 'bad-request' });
  expect(await playMove(d, me, null as never)).toEqual({ ok: false, error: 'bad-request' });
  expect(await claimTimeout(d, me, { roomId: 3 })).toEqual({ ok: false, error: 'bad-request' });
  expect(store.snapshot()).toEqual(before);
});

test('log rows: only new seqs; private entry gives public row and owner row', async () => {
  const { store, d, roomId, gameId } = await started(2);
  for (let i = 0; i < 8; i++) expect((await step(store, d, roomId, gameId)).ok).toBe(true);
  const snap = store.snapshot();
  const s = stateOf(store, gameId);
  // Every entry once as a public row, and once more for its owner when private. No duplicates.
  const expected = s.log.flatMap(e => [
    { seq: e.seq, forUser: null, text: e.text },
    ...(e.private ? [{ seq: e.seq, forUser: e.private.player, text: e.private.text }] : []),
  ]);
  expect(snap.log.map(l => ({ seq: l.seq, forUser: l.forUser, text: l.text }))).toEqual(expected);
  expect(s.log.some(e => e.private)).toBe(true);
  // Public rows never carry the private text.
  for (const e of s.log.filter(x => x.private)) {
    expect(snap.log.find(l => l.seq === e.seq && l.forUser === null)!.text).toBe(e.text);
  }

  // buildCommit directly: lastSeq cuts older entries.
  const players: RoomPlayerRow[] = snap.players;
  const cut = s.log[2]!.seq;
  const c = buildCommit(gameId, null, s, players, cut);
  expect(c.log.every(l => l.seq > cut)).toBe(true);
  expect(c.log.filter(l => l.forUser === null).map(l => l.seq)).toEqual(s.log.filter(e => e.seq > cut).map(e => e.seq));
  expect(c.roomStatus).toBeUndefined();
  expect(c.gameId).toBe(gameId);
  expect(c.state).toBe(s);
});

test('buildCommit gives views only to room players in the game, including removed and left ones', async () => {
  const { store, gameId } = await started(3);
  const s = stateOf(store, gameId);
  const rows: RoomPlayerRow[] = [
    ...store.snapshot().players.map(p => (p.userId === 'u3' ? { ...p, left: true } : p)),
    { roomId: 'r', userId: 'late', name: 'Late', seat: 5, lastSeen: 0, left: false },
  ];
  const c = buildCommit(gameId, null, s, rows, 0);
  expect(c.views.map(v => v.userId)).toEqual(['u1', 'u2', 'u3']);
});

test('claimTimeout before any deadline gives too-early; after an off-turn deadline it commits', async () => {
  const noTimer = await started(2);
  expect(await claimTimeout({ ...noTimer.d, now: 10_000_000 }, 'u1', { roomId: noTimer.roomId })).toEqual({ ok: false, error: 'too-early' });

  const { store, d, roomId, gameId } = await started(2, 60000);
  expect(await claimTimeout(d, 'u1', { roomId })).toEqual({ ok: false, error: 'too-early' });
  // Play until a prompt is open for someone other than the turn player.
  let s = stateOf(store, gameId);
  for (let i = 0; i < 200 && !s.pending.some(p => p.player !== s.turn.player && p.deadline !== null); i++) {
    expect((await step(store, d, roomId, gameId)).ok).toBe(true);
    s = stateOf(store, gameId);
  }
  const late = s.pending.find(p => p.player !== s.turn.player && p.deadline !== null);
  if (!late) throw new Error('no off-turn prompt found');
  const deadline = late.deadline!;
  const before = store.snapshot();
  expect(await claimTimeout({ ...d, now: deadline - 1 }, s.turn.player, { roomId })).toEqual({ ok: false, error: 'too-early' });
  expect(store.snapshot()).toEqual(before);

  const res = await claimTimeout({ ...d, now: deadline }, s.turn.player, { roomId });
  expect(res).toEqual({ ok: true, data: { version: s.version + 1 } });
  const after = stateOf(store, gameId);
  expect(after.version).toBe(s.version + 1);
  expect(after.pending.some(p => p.id === late.id)).toBe(false);
  expect(store.snapshot().games[0]!.version).toBe(after.version);
});

test('a winning move sets room finished', async () => {
  const { store, d, roomId, gameId } = await started(2);
  for (let i = 0; i < 500 && store.snapshot().rooms[0]!.status === 'playing'; i++) {
    expect((await step(store, d, roomId, gameId)).ok).toBe(true);
  }
  const s = stateOf(store, gameId);
  expect(s.ended).toBe('win');
  expect(s.winner).not.toBeNull();
  const snap = store.snapshot();
  expect(snap.rooms[0]!.status).toBe('finished');
  for (const v of snap.views) {
    expect(v.view.ended).toBe('win');
    expect(v.view.winner).toBe(s.winner);
  }
  // Moves after the end are refused by the room status check.
  expect(await playMove(d, 'u1', { roomId, expectedVersion: s.version, move: { type: 'end-turn' } })).toEqual({ ok: false, error: 'wrong-status' });
});

test('playMove rejects a negative expectedVersion as bad-request', async () => {
  const { store, d, roomId, gameId } = await started(2);
  const s = stateOf(store, gameId);
  const move = legalMoves(s, s.turn.player)[0]!;
  expect(await playMove(d, s.turn.player, { roomId, expectedVersion: -1, move })).toEqual({ ok: false, error: 'bad-request' });
});

test('startGame gives wrong-status and writes nothing when the room leaves the lobby before the write', async () => {
  const { store, d, roomId } = await lobby(2);
  const real = store.createGame.bind(store);
  store.createGame = async (...args) => {
    await store.updateRoom(roomId, { status: 'finished' });
    return real(...args);
  };
  expect(await startGame(d, 'u1', { roomId })).toEqual({ ok: false, error: 'wrong-status' });
  const snap = store.snapshot();
  expect(snap.games).toHaveLength(0);
  expect(snap.views).toHaveLength(0);
  expect(snap.log).toHaveLength(0);
});

test('startGame: when the host is disconnected, the passHost pick may start and becomes host', async () => {
  const { store, d, roomId } = await lobby(4);
  d.now = 1000 + CONNECTED_MS + 1;
  // u1 (host) is stale, u2 is stale, u3 and u4 are connected: the pick after u1 is u3.
  await store.updatePlayer(roomId, 'u3', { lastSeen: d.now });
  await store.updatePlayer(roomId, 'u4', { lastSeen: d.now });
  expect(await startGame(d, 'u2', { roomId })).toEqual({ ok: false, error: 'not-host' });
  expect(await startGame(d, 'u4', { roomId })).toEqual({ ok: false, error: 'not-host' });
  expect(store.snapshot().games).toHaveLength(0);
  const res = await startGame(d, 'u3', { roomId });
  if (!res.ok) throw new Error(res.error);
  const room = store.snapshot().rooms[0]!;
  expect(room.hostId).toBe('u3');
  expect(room.status).toBe('playing');
  expect(stateOf(store, res.data.gameId).players.map(p => p.id)).toEqual(['u1', 'u2', 'u3', 'u4']);
});

test('startGame: a connected host keeps the role; a host with no row passes it to the pick', async () => {
  const { store, d, roomId } = await lobby(3);
  // Everyone was seen at 1000, so the host is connected and nobody else may start.
  expect(await startGame(d, 'u2', { roomId })).toEqual({ ok: false, error: 'not-host' });
  await store.deletePlayer(roomId, 'u1');
  expect(await startGame(d, 'u3', { roomId })).toEqual({ ok: false, error: 'not-host' });
  const res = await startGame(d, 'u2', { roomId });
  if (!res.ok) throw new Error(res.error);
  expect(store.snapshot().rooms[0]!.hostId).toBe('u2');
});
