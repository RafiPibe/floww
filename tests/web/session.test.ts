import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';
import serverTypesSource from '../../supabase/functions/_shared/server/types.ts?raw';
import rulesTypesSource from '../../supabase/functions/_shared/rules/types.ts?raw';
import { fake, flush } from './fakeSupabase.ts';

vi.mock('../../src/lib/supabase.ts', async () => (await import('./fakeSupabase.ts')).fakeModule);

import { sessionStore } from '../../src/state/session.ts';
import { callFunction, errorMessage, serverNow, serverOffsetMs } from '../../src/lib/api.ts';
import {
  findCurrentRoom,
  findRoomByCode,
  reloadGame,
  subscribeGame as subscribeGameRaw,
  subscribeLobby as subscribeLobbyRaw,
} from '../../src/lib/realtime.ts';
import { startHeartbeat } from '../../src/lib/heartbeat.ts';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

const ROOM = 'room-1';
const GAME = 'game-1';

function view(version: number): PlayerView {
  return { version, me: 'user-me', hand: [] } as unknown as PlayerView;
}

function viewRow(version: number) {
  return { game_id: GAME, user_id: 'user-me', view: view(version), version };
}

function roomRow(extra: Record<string, unknown> = {}) {
  return {
    id: ROOM,
    code: 'ABCDE',
    host_id: 'user-me',
    status: 'lobby',
    settings: { turnTimerMs: null },
    current_game_id: null,
    created_at: '2026-11-29T10:00:00Z',
    ...extra,
  };
}

function playerRow(userId: string, seat: number, extra: Record<string, unknown> = {}) {
  return {
    room_id: ROOM,
    user_id: userId,
    name: `P${seat}`,
    seat,
    last_seen: '2026-11-29T10:00:00Z',
    left_at: null,
    ...extra,
  };
}

// Channels are shared per topic across the module, so every test stops what it subscribed.
const stops: Array<() => void> = [];
function subscribeLobby(roomId: string): () => void {
  const stop = subscribeLobbyRaw(roomId);
  stops.push(stop);
  return stop;
}
function subscribeGame(gameId: string): () => void {
  const stop = subscribeGameRaw(gameId);
  stops.push(stop);
  return stop;
}

beforeEach(() => {
  fake.reset();
  sessionStore.getState().reset();
  sessionStore.getState().setUser('user-me');
});

afterEach(async () => {
  vi.useRealTimers();
  for (const stop of stops.splice(0)) stop();
  fake.confirmRemovals();
  await flush();
});

describe('session store', () => {
  test('applyView ignores a lower or equal version', () => {
    const s = sessionStore.getState();
    s.setGame(GAME);
    s.applyView(viewRow(5));
    expect(sessionStore.getState().view?.version).toBe(5);
    s.applyView({ ...viewRow(5), view: { ...view(5), hand: ['x'] } as unknown as PlayerView });
    expect(sessionStore.getState().view?.hand).toEqual([]);
    s.applyView(viewRow(4));
    expect(sessionStore.getState().view?.version).toBe(5);
    s.applyView(viewRow(6));
    expect(sessionStore.getState().view?.version).toBe(6);
  });

  test('applyView ignores rows for another game or another user', () => {
    const s = sessionStore.getState();
    s.setGame(GAME);
    s.applyView({ ...viewRow(3), game_id: 'other' });
    s.applyView({ ...viewRow(3), user_id: 'someone' });
    expect(sessionStore.getState().view).toBeNull();
  });

  test('log merge: one line per seq; the owner sees the private text', () => {
    const s = sessionStore.getState();
    s.setGame(GAME);
    s.applyLog([
      { game_id: GAME, seq: 2, for_user: null, text: 'Ann drew 2 cards.' },
      { game_id: GAME, seq: 1, for_user: null, text: 'Game started.' },
    ]);
    s.applyLog([{ game_id: GAME, seq: 2, for_user: 'user-me', text: 'You drew Cookies and Milk.' }]);
    // A later public row for the same seq does not replace the private one.
    s.applyLog([{ game_id: GAME, seq: 2, for_user: null, text: 'Ann drew 2 cards.' }]);
    // Another user's private row is never shown.
    s.applyLog([{ game_id: GAME, seq: 3, for_user: 'someone', text: 'secret' }]);
    const log = sessionStore.getState().log;
    expect(log.map((l) => [l.seq, l.text])).toEqual([
      [1, 'Game started.'],
      [2, 'You drew Cookies and Milk.'],
    ]);
  });

  test('log keeps only the last 200 lines', () => {
    const s = sessionStore.getState();
    s.setGame(GAME);
    const rows = Array.from({ length: 250 }, (_, i) => ({ game_id: GAME, seq: 250 - i, for_user: null, text: `l${250 - i}` }));
    s.applyLog(rows);
    const log = sessionStore.getState().log;
    expect(log).toHaveLength(200);
    expect(log[0]?.seq).toBe(51);
    expect(log[199]?.seq).toBe(250);
  });

  test('players carry lastSeen as epoch ms and are sorted by seat', () => {
    sessionStore.getState().applyPlayers([playerRow('b', 1), playerRow('a', 0, { left_at: '2026-11-29T10:01:00Z' })]);
    const players = sessionStore.getState().players;
    expect(players.map((p) => p.userId)).toEqual(['a', 'b']);
    expect(players[0]?.lastSeen).toBe(Date.parse('2026-11-29T10:00:00Z'));
    expect(players[0]?.left).toBe(true);
  });
});

describe('api', () => {
  test('callFunction returns the envelope error and status for 400 and 409', async () => {
    for (const [status, code] of [
      [400, 'bad-name'],
      [409, 'stale-version'],
    ] as const) {
      fake.invoke = async () => {
        const response = new Response(JSON.stringify({ ok: false, error: code }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
        return { data: null, error: new FunctionsHttpError(response), response };
      };
      const r = await callFunction('create-room', { name: 'Ann' });
      expect(r).toEqual({ ok: false, error: code, status });
    }
  });

  test('callFunction returns data on success and sends the body', async () => {
    let seen: unknown = null;
    fake.invoke = async (name, opts) => {
      seen = { name, body: opts.body };
      return { data: { ok: true, data: { roomId: 'r', code: 'ABCDE', seat: 0 } }, error: null };
    };
    const r = await callFunction<{ roomId: string }>('create-room', { name: 'Ann' });
    expect(r).toEqual({ ok: true, data: { roomId: 'r', code: 'ABCDE', seat: 0 } });
    expect(seen).toEqual({ name: 'create-room', body: { name: 'Ann' } });
  });

  test('callFunction maps network failures to offline', async () => {
    fake.invoke = async () => ({ data: null, error: new FunctionsFetchError(new TypeError('Failed to fetch')) });
    expect(await callFunction('leave-room', { roomId: ROOM })).toEqual({ ok: false, error: 'offline', status: 0 });
    fake.invoke = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await callFunction('leave-room', { roomId: ROOM })).toEqual({ ok: false, error: 'offline', status: 0 });
  });

  test('callFunction falls back to a code from the status when the body is not an envelope', async () => {
    fake.invoke = async () => {
      const response = new Response('nope', { status: 401 });
      return { data: null, error: new FunctionsHttpError(response), response };
    };
    expect(await callFunction('start-game', { roomId: ROOM })).toEqual({ ok: false, error: 'unauthorized', status: 401 });
  });

  test('server offset comes from the Date header when readable', async () => {
    const serverTime = Date.parse('2030-01-01T00:00:00Z');
    fake.invoke = async () => {
      const response = new Response('{}', { status: 200, headers: { Date: new Date(serverTime).toUTCString() } });
      return { data: { ok: true, data: {} }, error: null, response };
    };
    await callFunction('claim-timeout', { roomId: ROOM });
    expect(Math.abs(serverNow() - serverTime)).toBeLessThan(5000);
    expect(serverOffsetMs()).toBeGreaterThan(0);
  });

  test('errorMessage covers every ServerError, EngineError and HTTP code', () => {
    const union = (src: string, name: string): string[] => {
      const m = new RegExp(`export type ${name} =([\\s\\S]*?);`).exec(src);
      if (!m?.[1]) throw new Error(`no ${name} in source`);
      return [...m[1].matchAll(/'([a-z-]+)'/g)].map((x) => x[1] as string);
    };
    const codes = [
      ...union(serverTypesSource, 'ServerError'),
      ...union(rulesTypesSource, 'EngineError'),
      'unauthorized',
      'method-not-allowed',
      'offline',
    ];
    expect(codes.length).toBeGreaterThan(27);
    const generic = errorMessage('no-such-code');
    for (const code of codes) {
      const msg = errorMessage(code);
      expect(msg, code).not.toBe(generic);
      expect(msg.includes(String.fromCharCode(0x2014)), code).toBe(false);
      expect(msg.length, code).toBeGreaterThan(5);
    }
    expect(generic).toMatch(/\w/);
  });
});

describe('realtime', () => {
  test('room_players DELETE for another room is ignored', async () => {
    fake.results.room_players = [playerRow('user-me', 0), playerRow('b', 1)];
    fake.results.rooms = roomRow();
    const stop = subscribeLobby(ROOM);
    await flush();
    const ch = fake.channels[0]!;
    ch.setStatus('SUBSCRIBED');
    await flush();
    expect(sessionStore.getState().players).toHaveLength(2);

    ch.emitChange('room_players', { eventType: 'DELETE', old: { room_id: 'other-room', user_id: 'b' } });
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me', 'b']);

    ch.emitChange('room_players', { eventType: 'DELETE', old: { room_id: ROOM, user_id: 'b' } });
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me']);

    ch.emitChange('room_players', { eventType: 'INSERT', new: playerRow('c', 2) });
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me', 'c']);
    stop();
    expect(ch.removed).toBe(true);
  });

  test('lobby sets the realtime token, tracks presence and fills online', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [];
    subscribeLobby(ROOM);
    await flush();
    const ch = fake.channels[0]!;
    expect(fake.setAuthCalls).toEqual(['token-1']);
    expect(ch.name).toBe(`room:${ROOM}`);
    ch.setStatus('SUBSCRIBED');
    await flush();
    expect(ch.tracked).toEqual([{ user_id: 'user-me' }]);
    ch.emitPresenceSync({ 'user-me': [{ user_id: 'user-me' }], b: [{ user_id: 'b' }] });
    expect([...sessionStore.getState().online].sort()).toEqual(['b', 'user-me']);
    ch.emitChange('rooms', { eventType: 'UPDATE', new: roomRow({ status: 'playing', current_game_id: GAME }) });
    expect(sessionStore.getState().room).toMatchObject({ status: 'playing', currentGameId: GAME, hostId: 'user-me' });
  });

  test('reconnect re-selects rooms, players, view and log', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [playerRow('user-me', 0)];
    fake.results.player_views = [viewRow(3)];
    fake.results.game_log = [{ game_id: GAME, seq: 1, for_user: null, text: 'Game started.' }];
    const stopLobby = subscribeLobby(ROOM);
    const stopGame = subscribeGame(GAME);
    await flush();
    const [lobby, game] = fake.channels;
    lobby!.setStatus('SUBSCRIBED');
    game!.setStatus('SUBSCRIBED');
    await flush();
    expect(sessionStore.getState().view?.version).toBe(3);

    // Drop and come back with newer data.
    fake.queries = [];
    fake.results.room_players = [playerRow('user-me', 0), playerRow('b', 1)];
    fake.results.player_views = [viewRow(7)];
    fake.results.game_log = [{ game_id: GAME, seq: 2, for_user: null, text: 'Ann played a card.' }];
    lobby!.setStatus('CHANNEL_ERROR');
    game!.setStatus('CLOSED');
    lobby!.setStatus('SUBSCRIBED');
    game!.setStatus('SUBSCRIBED');
    await flush();

    for (const t of ['rooms', 'room_players', 'player_views', 'game_log']) {
      expect(fake.queriesFor(t), t).toHaveLength(1);
    }
    expect(fake.queriesFor('player_views')[0]!.ops).toContainEqual(['eq', 'game_id', GAME]);
    const st = sessionStore.getState();
    expect(st.players).toHaveLength(2);
    expect(st.view?.version).toBe(7);
    expect(st.log.map((l) => l.seq)).toEqual([1, 2]);

    // Realtime events after that are applied too, and older versions dropped.
    game!.emitChange('player_views', { eventType: 'UPDATE', new: viewRow(6) });
    expect(sessionStore.getState().view?.version).toBe(7);
    game!.emitChange('player_views', { eventType: 'UPDATE', new: viewRow(8) });
    expect(sessionStore.getState().view?.version).toBe(8);
    game!.emitChange('game_log', { eventType: 'INSERT', new: { game_id: GAME, seq: 3, for_user: null, text: 'x' } });
    expect(sessionStore.getState().log.map((l) => l.seq)).toEqual([1, 2, 3]);
    stopLobby();
    stopGame();
  });

  test('unsubscribing before setup finishes opens no channel', async () => {
    const stop = subscribeGame(GAME);
    stop();
    await flush();
    expect(fake.channels.every((c) => c.removed)).toBe(true);
  });

  test('subscribing to the same room right after stop gets a fresh channel, SUBSCRIBED and events', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [playerRow('user-me', 0)];
    const stop1 = subscribeLobby(ROOM);
    await flush();
    const first = fake.channels[0]!;
    first.setStatus('SUBSCRIBED');
    await flush();
    stop1();
    expect(first.state).toBe('leaving');

    // A remount within one round trip: the old channel is still leaving on the socket.
    const stop2 = subscribeLobby(ROOM);
    await flush();
    fake.confirmRemovals();
    await flush();
    expect(first.tornDown).toBe(true);
    expect(fake.channels).toHaveLength(2);
    const second = fake.channels[1]!;
    expect(second).not.toBe(first);
    expect(second.state).toBe('joined');

    fake.queries = [];
    fake.results.room_players = [playerRow('user-me', 0), playerRow('b', 1)];
    second.setStatus('SUBSCRIBED');
    await flush();
    expect(fake.queriesFor('rooms')).toHaveLength(1);
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me', 'b']);
    second.emitChange('room_players', { eventType: 'INSERT', new: playerRow('c', 2) });
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me', 'b', 'c']);
    stop2();
    expect(second.removed).toBe(true);
  });

  test('subscribing to the same game right after stop gets a fresh channel', async () => {
    fake.results.player_views = [viewRow(2)];
    fake.results.game_log = [];
    const stop1 = subscribeGame(GAME);
    await flush();
    fake.channels[0]!.setStatus('SUBSCRIBED');
    await flush();
    stop1();
    const stop2 = subscribeGame(GAME);
    await flush();
    fake.confirmRemovals();
    await flush();
    expect(fake.channels).toHaveLength(2);
    const second = fake.channels[1]!;
    second.setStatus('SUBSCRIBED');
    await flush();
    second.emitChange('player_views', { eventType: 'UPDATE', new: viewRow(5) });
    expect(sessionStore.getState().view?.version).toBe(5);
    stop2();
  });

  test('two live subscribers of one room share a channel; stopping one keeps the other', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [playerRow('user-me', 0)];
    const stopA = subscribeLobby(ROOM);
    const stopB = subscribeLobby(ROOM);
    await flush();
    expect(fake.channels).toHaveLength(1);
    const ch = fake.channels[0]!;
    ch.setStatus('SUBSCRIBED');
    await flush();

    stopA();
    expect(ch.removed).toBe(false);
    ch.emitChange('room_players', { eventType: 'INSERT', new: playerRow('b', 1) });
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me', 'b']);

    stopB();
    expect(ch.removed).toBe(true);
    // Events that still arrive while the channel is leaving are not applied.
    ch.emitChange('room_players', { eventType: 'INSERT', new: playerRow('c', 2) });
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me', 'b']);
  });

  test('a lobby re-select still in flight after stop does not write the store', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [playerRow('user-me', 0)];
    const stop = subscribeLobby(ROOM);
    await flush();
    const ch = fake.channels[0]!;
    const release = fake.holdQueries();
    ch.setStatus('SUBSCRIBED');
    await flush();
    stop();
    // Leaving the room clears it from the store.
    sessionStore.getState().reset();
    release();
    await flush();
    expect(sessionStore.getState().room).toBeNull();
    expect(sessionStore.getState().players).toEqual([]);
  });

  test('a game re-select still in flight after stop does not write the store', async () => {
    fake.results.player_views = [viewRow(4)];
    fake.results.game_log = [{ game_id: GAME, seq: 1, for_user: null, text: 'Game started.' }];
    const stop = subscribeGame(GAME);
    await flush();
    const release = fake.holdQueries();
    fake.channels[0]!.setStatus('SUBSCRIBED');
    await flush();
    stop();
    release();
    await flush();
    expect(sessionStore.getState().view).toBeNull();
    expect(sessionStore.getState().log).toEqual([]);
  });

  test('lobby: a player who joined after SUBSCRIBED but before changes were ready shows on the system message', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [playerRow('user-me', 0)];
    subscribeLobby(ROOM);
    await flush();
    const ch = fake.channels[0]!;
    ch.setStatus('SUBSCRIBED');
    await flush();
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me']);

    // Ben joins while the server is still setting up postgres_changes: no event reaches us.
    fake.results.room_players = [playerRow('user-me', 0), playerRow('ben', 1)];
    fake.queries = [];
    // Other system messages do not re-select.
    ch.emitSystem({ status: 'error', message: 'Unable to subscribe to changes' });
    ch.emitSystem({ extension: 'system', message: 'Replication connection established' });
    await flush();
    expect(fake.queries).toHaveLength(0);

    ch.emitSystem();
    await flush();
    expect(fake.queriesFor('rooms')).toHaveLength(1);
    expect(fake.queriesFor('room_players')).toHaveLength(1);
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me', 'ben']);
    // A presence track happens only on SUBSCRIBED.
    expect(ch.tracked).toHaveLength(1);
  });

  test('a system message without an extension field matches on its text', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [];
    subscribeLobby(ROOM);
    await flush();
    const ch = fake.channels[0]!;
    ch.setStatus('SUBSCRIBED');
    await flush();
    fake.queries = [];
    ch.emitSystem({ extension: undefined, message: 'Subscribed to PostgreSQL' });
    await flush();
    expect(fake.queriesFor('room_players')).toHaveLength(1);
  });

  test('game: a view written after SUBSCRIBED but before changes were ready is picked up on the system message', async () => {
    fake.results.player_views = [viewRow(2)];
    fake.results.game_log = [{ game_id: GAME, seq: 1, for_user: null, text: 'Game started.' }];
    subscribeGame(GAME);
    await flush();
    const ch = fake.channels[0]!;
    ch.setStatus('SUBSCRIBED');
    await flush();
    expect(sessionStore.getState().view?.version).toBe(2);

    fake.results.player_views = [viewRow(3)];
    fake.results.game_log = [{ game_id: GAME, seq: 2, for_user: null, text: 'Ann played a card.' }];
    ch.emitSystem();
    await flush();
    expect(sessionStore.getState().view?.version).toBe(3);
    expect(sessionStore.getState().log.map((l) => l.seq)).toEqual([1, 2]);
  });

  test('a system message after stop re-selects nothing', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [playerRow('user-me', 0)];
    fake.results.player_views = [viewRow(2)];
    fake.results.game_log = [];
    const stopLobby = subscribeLobby(ROOM);
    const stopGame = subscribeGame(GAME);
    await flush();
    const [lobby, game] = fake.channels;
    lobby!.setStatus('SUBSCRIBED');
    game!.setStatus('SUBSCRIBED');
    await flush();
    stopLobby();
    stopGame();
    sessionStore.getState().reset();
    fake.queries = [];
    lobby!.emitSystem();
    game!.emitSystem();
    await flush();
    expect(fake.queries).toHaveLength(0);
    expect(sessionStore.getState().players).toEqual([]);
    expect(sessionStore.getState().view).toBeNull();
  });

  test('a second subscriber of a subscribed room still re-selects, and the system message re-selects once', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [playerRow('user-me', 0)];
    subscribeLobby(ROOM);
    await flush();
    const ch = fake.channels[0]!;
    ch.setStatus('SUBSCRIBED');
    await flush();
    fake.queries = [];
    subscribeLobby(ROOM);
    await flush();
    expect(fake.queriesFor('room_players')).toHaveLength(1);
    fake.queries = [];
    ch.emitSystem();
    await flush();
    expect(fake.queriesFor('room_players')).toHaveLength(1);
  });

  test('a lobby change that arrives while a re-select is in flight survives the older snapshot', async () => {
    fake.results.rooms = roomRow();
    fake.results.room_players = [playerRow('user-me', 0)];
    subscribeLobby(ROOM);
    await flush();
    const ch = fake.channels[0]!;
    const release = fake.holdQueries();
    ch.setStatus('SUBSCRIBED');
    await flush();
    // The snapshot was read before these changes.
    ch.emitChange('room_players', { eventType: 'INSERT', new: playerRow('ben', 1) });
    ch.emitChange('rooms', { eventType: 'UPDATE', new: roomRow({ status: 'playing', current_game_id: GAME }) });
    release();
    await flush();
    const st = sessionStore.getState();
    expect(st.players.map((p) => p.userId)).toEqual(['user-me', 'ben']);
    expect(st.room).toMatchObject({ status: 'playing', currentGameId: GAME });

    // A later re-select without changes in flight is applied as is.
    fake.results.room_players = [playerRow('user-me', 0)];
    ch.emitSystem();
    await flush();
    expect(sessionStore.getState().players.map((p) => p.userId)).toEqual(['user-me']);
  });

  test('reloadGame selects my player_views row and applies it through the version guard', async () => {
    const s = sessionStore.getState();
    s.setGame(GAME);
    s.applyView(viewRow(4));
    fake.results.player_views = [viewRow(9)];
    await reloadGame(GAME);
    expect(sessionStore.getState().view?.version).toBe(9);
    const q = fake.queriesFor('player_views')[0]!;
    expect(q.ops).toContainEqual(['eq', 'game_id', GAME]);
    expect(q.ops).toContainEqual(['eq', 'user_id', 'user-me']);

    // An older row (for example a slow replica) never replaces a newer view.
    fake.results.player_views = [viewRow(7)];
    await reloadGame(GAME);
    expect(sessionStore.getState().view?.version).toBe(9);
  });

  test('findCurrentRoom picks the newest non-finished room', async () => {
    fake.results.room_players = [
      { room_id: 'old', seat: 0, rooms: { id: 'old', code: 'AAAAA', status: 'lobby', host_id: 'x', current_game_id: null, created_at: '2026-11-28T10:00:00Z' } },
      { room_id: 'new', seat: 1, rooms: { id: 'new', code: 'BBBBB', status: 'playing', host_id: 'y', current_game_id: 'g', created_at: '2026-11-29T10:00:00Z' } },
      { room_id: 'mid', seat: 2, rooms: { id: 'mid', code: 'CCCCC', status: 'lobby', host_id: 'z', current_game_id: null, created_at: '2026-11-28T20:00:00Z' } },
    ];
    expect(await findCurrentRoom()).toEqual({ roomId: 'new', code: 'BBBBB', status: 'playing', hostId: 'y', currentGameId: 'g' });
    const q = fake.queriesFor('room_players')[0]!;
    expect(q.ops).toContainEqual(['eq', 'user_id', 'user-me']);
    expect(q.ops).toContainEqual(['is', 'left_at', null]);
    expect(q.ops).toContainEqual(['neq', 'rooms.status', 'finished']);

    fake.results.room_players = [];
    expect(await findCurrentRoom()).toBeNull();
  });

  test('findRoomByCode finds an older room by its code and filters on it', async () => {
    fake.results.room_players = [
      { room_id: 'old', seat: 0, rooms: { id: 'old', code: 'AAAAA', status: 'lobby', host_id: 'x', current_game_id: null, created_at: '2026-11-28T10:00:00Z' } },
    ];
    expect(await findRoomByCode('AAAAA')).toEqual({ roomId: 'old', code: 'AAAAA', status: 'lobby', hostId: 'x', currentGameId: null, left: false });
    const q = fake.queriesFor('room_players')[0]!;
    expect(q.ops).toContainEqual(['eq', 'user_id', 'user-me']);
    expect(q.ops).toContainEqual(['eq', 'rooms.code', 'AAAAA']);
    expect(await findRoomByCode('ZZZZZ')).toBeNull();
    fake.results.room_players = [];
    expect(await findRoomByCode('AAAAA')).toBeNull();
  });

  test('findRoomByCode finds a finished room, so its members reach the End screen after a reload', async () => {
    fake.results.room_players = [
      { room_id: 'done', seat: 0, rooms: { id: 'done', code: 'DDDDD', status: 'finished', host_id: 'x', current_game_id: 'g', created_at: '2026-11-28T10:00:00Z' } },
    ];
    expect(await findRoomByCode('DDDDD')).toEqual({ roomId: 'done', code: 'DDDDD', status: 'finished', hostId: 'x', currentGameId: 'g', left: false });
    expect(fake.queriesFor('room_players')[0]!.ops).not.toContainEqual(['neq', 'rooms.status', 'finished']);
  });

  test('findRoomByCode returns a row that has left, marked left, so a removed player is told so', async () => {
    fake.results.room_players = [
      { room_id: 'r', seat: 1, left_at: '2026-11-29T10:00:00Z', rooms: { id: 'r', code: 'EEEEE', status: 'playing', host_id: 'x', current_game_id: 'g', created_at: '2026-11-28T10:00:00Z' } },
    ];
    expect(await findRoomByCode('EEEEE')).toEqual({ roomId: 'r', code: 'EEEEE', status: 'playing', hostId: 'x', currentGameId: 'g', left: true });
    expect(fake.queriesFor('room_players')[0]!.ops).not.toContainEqual(['is', 'left_at', null]);
  });

  test('findRoomByCode throws when the query fails, so offline is not taken for "not a member"', async () => {
    fake.errors.room_players = { message: 'TypeError: Failed to fetch' };
    await expect(findRoomByCode('AAAAA')).rejects.toThrow();
  });
});

describe('heartbeat', () => {
  test('calls the RPC now and every 20 seconds until stopped', () => {
    vi.useFakeTimers();
    const stop = startHeartbeat(ROOM);
    expect(fake.rpcCalls).toEqual([['heartbeat', { p_room: ROOM }]]);
    vi.advanceTimersByTime(40_000);
    expect(fake.rpcCalls).toHaveLength(3);
    stop();
    vi.advanceTimersByTime(60_000);
    expect(fake.rpcCalls).toHaveLength(3);
  });

  test('beats once when a hidden tab becomes visible again, and not after stop', () => {
    vi.useFakeTimers();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' as DocumentVisibilityState });
    vi.stubGlobal('document', doc);
    try {
      const stop = startHeartbeat(ROOM);
      expect(fake.rpcCalls).toHaveLength(1);
      // Going hidden sends nothing.
      doc.dispatchEvent(new Event('visibilitychange'));
      expect(fake.rpcCalls).toHaveLength(1);
      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
      expect(fake.rpcCalls).toEqual([
        ['heartbeat', { p_room: ROOM }],
        ['heartbeat', { p_room: ROOM }],
      ]);
      stop();
      doc.dispatchEvent(new Event('visibilitychange'));
      expect(fake.rpcCalls).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
