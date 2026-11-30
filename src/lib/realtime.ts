// Realtime subscriptions for the lobby (room, players, presence) and the game (my view, the log), plus the
// current-room lookup after a reload. Every (re)subscribe re-selects the tables it listens to, because
// events missed while disconnected are not replayed. The server only starts sending postgres_changes a
// moment after SUBSCRIBED, when it sends a 'system' message with status 'ok' for postgres_changes, so the
// tables are re-selected again on that message: a change made in between would otherwise be lost.
import type { RealtimeChannel } from '@supabase/supabase-js';
import { ensureSignedIn, supabase } from './supabase.ts';
import {
  sessionStore,
  type LogDbRow,
  type PlayerViewDbRow,
  type RoomDbRow,
  type RoomPlayerDbRow,
  type RoomStatus,
} from '../state/session.ts';

/** How many log rows a re-select fetches (newest first); public and private rows can share a seq. */
const LOG_FETCH = 400;

type Change<T> = { eventType: 'INSERT' | 'UPDATE' | 'DELETE'; new: Partial<T>; old: Partial<T> };

async function setRealtimeAuth(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) await supabase.realtime.setAuth(token);
}

/**
 * One realtime channel per topic, shared by every live subscriber of that topic. realtime-js returns any
 * channel the socket still holds for a topic, even one that is leaving, and subscribe() does nothing on a
 * channel that is not closed. So two subscribers must share one channel, and a new channel for a topic is
 * only created once the previous one for that topic has been removed.
 */
interface Topic {
  channel: RealtimeChannel | null;
  users: number;
  subscribed: boolean;
  /** Runs on every SUBSCRIBED status and when another subscriber joins a subscribed channel. */
  onSubscribed: () => void;
}

/**
 * True for the system message that says the channel's postgres_changes are ready, for example
 * `{ extension: 'postgres_changes', status: 'ok', message: 'Subscribed to PostgreSQL' }`. Without an
 * extension field, the message text decides.
 */
export function isChangesReady(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const m = payload as { extension?: unknown; status?: unknown; message?: unknown };
  if (m.status !== 'ok') return false;
  if (typeof m.extension === 'string') return m.extension === 'postgres_changes';
  return typeof m.message === 'string' && /postgres/i.test(m.message);
}

const topics = new Map<string, Topic>();
/** Removals of a topic's last channel that the server has not confirmed yet. */
const removing = new Map<string, Promise<unknown>>();

/**
 * What a subscription builds on a new channel: its listeners, what to do on SUBSCRIBED, and the re-select
 * to run when the server says postgres_changes are ready. `live` is true while the channel still has a
 * subscriber; listeners and re-selects check it before writing the store, so a late event, a late system
 * message or a re-select still in flight after the last stop changes nothing.
 */
type Build = (
  me: string,
  live: () => boolean,
) => { channel: RealtimeChannel; onSubscribed: () => void; onChangesReady: () => void };

function acquire(topic: string, me: string, build: Build): Topic {
  const existing = topics.get(topic);
  if (existing) {
    existing.users += 1;
    // The channel is already joined, so this subscriber gets no SUBSCRIBED of its own: re-select for it.
    if (existing.subscribed) existing.onSubscribed();
    return existing;
  }
  const entry: Topic = { channel: null, users: 1, subscribed: false, onSubscribed: () => {} };
  const live = () => topics.get(topic) === entry;
  topics.set(topic, entry);
  const { channel, onSubscribed, onChangesReady } = build(me, live);
  entry.channel = channel;
  entry.onSubscribed = onSubscribed;
  channel.on('system', {}, (payload: unknown) => {
    if (live() && isChangesReady(payload)) onChangesReady();
  });
  channel.subscribe((status) => {
    entry.subscribed = status === 'SUBSCRIBED';
    if (entry.subscribed && live()) onSubscribed();
  });
  return entry;
}

function release(topic: string, entry: Topic): void {
  entry.users -= 1;
  if (entry.users > 0) return;
  topics.delete(topic);
  const channel = entry.channel;
  entry.channel = null;
  if (!channel) return;
  const done: Promise<unknown> = supabase
    .removeChannel(channel)
    .catch((e: unknown) => {
      console.error('realtime unsubscribe failed', e);
    })
    .finally(() => {
      if (removing.get(topic) === done) removing.delete(topic);
    });
  removing.set(topic, done);
}

/**
 * Joins `topic` after sign-in, the realtime token and any pending removal of the same topic are done, and
 * returns an unsubscribe function that works at any time, including before setup has finished.
 */
function managed(topic: string, build: Build): () => void {
  let closed = false;
  let held: Topic | null = null;
  void (async () => {
    const me = await ensureSignedIn();
    await setRealtimeAuth();
    for (let pending = removing.get(topic); pending; pending = removing.get(topic)) await pending;
    if (closed) return;
    sessionStore.getState().setUser(me);
    held = acquire(topic, me, build);
  })().catch((e: unknown) => {
    console.error('realtime subscribe failed', e);
  });
  return () => {
    if (closed) return;
    closed = true;
    if (held) release(topic, held);
    held = null;
  };
}

/**
 * Lobby changes that arrive while a re-select is in flight. The re-select's snapshot can be older than
 * such a change, so the change is applied again on top of the snapshot. Changes arrive in commit order, so
 * replaying them in order ends in the same state they left.
 */
type Replays = Set<Array<() => void>>;

/** Applies a lobby change now and records it for every re-select in flight. */
function applyLobby(replays: Replays, fn: () => void): void {
  fn();
  for (const list of replays) list.push(fn);
}

async function reselectLobby(roomId: string, live: () => boolean, replays: Replays): Promise<void> {
  const replay: Array<() => void> = [];
  replays.add(replay);
  const [room, players] = await Promise.all([
    supabase
      .from('rooms')
      .select('id, code, host_id, status, settings, current_game_id, created_at')
      .eq('id', roomId)
      .maybeSingle(),
    supabase.from('room_players').select('room_id, user_id, name, seat, last_seen, left_at').eq('room_id', roomId),
  ]).finally(() => replays.delete(replay));
  if (!live()) return;
  const s = sessionStore.getState();
  if (!room.error) s.applyRoom((room.data as RoomDbRow | null) ?? null);
  if (!players.error && players.data) s.applyPlayers(players.data as RoomPlayerDbRow[]);
  for (const fn of replay) fn();
}

function selectView(gameId: string, me: string) {
  return supabase
    .from('player_views')
    .select('game_id, user_id, view, version')
    .eq('game_id', gameId)
    .eq('user_id', me)
    .maybeSingle();
}

async function reselectGame(gameId: string, me: string, live: () => boolean): Promise<void> {
  const [view, log] = await Promise.all([
    selectView(gameId, me),
    supabase
      .from('game_log')
      .select('game_id, seq, for_user, text')
      .eq('game_id', gameId)
      .order('seq', { ascending: false })
      .limit(LOG_FETCH),
  ]);
  if (!live()) return;
  const s = sessionStore.getState();
  if (!view.error && view.data) s.applyView(view.data as PlayerViewDbRow);
  if (!log.error && log.data) s.applyLog(log.data as LogDbRow[]);
}

/**
 * Reloads my view of a game from player_views, for example after a 409 stale-version. The store keeps it
 * only when it is newer than the view it has.
 */
export async function reloadGame(gameId: string): Promise<void> {
  const me = await ensureSignedIn();
  const { data, error } = await selectView(gameId, me);
  if (!error && data) sessionStore.getState().applyView(data as PlayerViewDbRow);
}

/** Listens to the room row, its players and Presence on `room:<roomId>`. */
export function subscribeLobby(roomId: string): () => void {
  return managed(`room:${roomId}`, (me, live) => {
    const channel = supabase.channel(`room:${roomId}`, { config: { presence: { key: me } } });
    const replays: Replays = new Set();
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, (p) => {
        if (!live()) return;
        const change = p as unknown as Change<RoomDbRow>;
        if (change.eventType === 'DELETE') {
          if (change.old.id === roomId) applyLobby(replays, () => sessionStore.getState().applyRoom(null));
          return;
        }
        if (change.new.id === roomId) {
          const row = change.new as RoomDbRow;
          applyLobby(replays, () => sessionStore.getState().applyRoom(row));
        }
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'room_players', filter: `room_id=eq.${roomId}` },
        (p) => {
          if (!live()) return;
          const change = p as unknown as Change<RoomPlayerDbRow>;
          if (change.eventType === 'DELETE') {
            // DELETE events skip the filter, so other rooms' deletes arrive too.
            const userId = change.old.user_id;
            if (change.old.room_id !== roomId || !userId) return;
            applyLobby(replays, () => sessionStore.getState().removePlayer(userId));
            return;
          }
          if (change.new.room_id === roomId) {
            const row = change.new as RoomPlayerDbRow;
            applyLobby(replays, () => sessionStore.getState().upsertPlayer(row));
          }
        },
      )
      .on('presence', { event: 'sync' }, () => {
        if (!live()) return;
        const state = channel.presenceState() as Record<string, Array<{ user_id?: unknown }>>;
        const ids = new Set<string>();
        for (const metas of Object.values(state)) {
          for (const m of metas) if (typeof m.user_id === 'string') ids.add(m.user_id);
        }
        sessionStore.getState().setOnline(ids);
      });
    return {
      channel,
      onSubscribed: () => {
        void channel.track({ user_id: me });
        void reselectLobby(roomId, live, replays);
      },
      onChangesReady: () => void reselectLobby(roomId, live, replays),
    };
  });
}

/** Listens to my view and the log of one game. */
export function subscribeGame(gameId: string): () => void {
  sessionStore.getState().setGame(gameId);
  return managed(`game:${gameId}`, (me, live) => {
    const channel = supabase.channel(`game:${gameId}`);
    channel
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'player_views', filter: `game_id=eq.${gameId}` },
        (p) => {
          if (!live()) return;
          const change = p as unknown as Change<PlayerViewDbRow>;
          if (change.eventType === 'DELETE') return;
          if (change.new.game_id === gameId) sessionStore.getState().applyView(change.new as PlayerViewDbRow);
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'game_log', filter: `game_id=eq.${gameId}` },
        (p) => {
          if (!live()) return;
          const change = p as unknown as Change<LogDbRow>;
          if (change.new.game_id === gameId) sessionStore.getState().applyLog([change.new as LogDbRow]);
        },
      );
    const reselect = () => void reselectGame(gameId, me, live);
    return { channel, onSubscribed: reselect, onChangesReady: reselect };
  });
}

export interface CurrentRoom {
  roomId: string;
  code: string;
  status: RoomStatus;
  hostId: string;
  currentGameId: string | null;
}

interface CurrentRoomDbRow {
  room_id: string;
  seat: number;
  rooms: {
    id: string;
    code: string;
    status: RoomStatus;
    host_id: string;
    current_game_id: string | null;
    created_at: string;
  } | null;
}

function toCurrent(room: NonNullable<CurrentRoomDbRow['rooms']>): CurrentRoom {
  return { roomId: room.id, code: room.code, status: room.status, hostId: room.host_id, currentGameId: room.current_game_id };
}

/** The newest room I am still in that is not finished, or null. */
export async function findCurrentRoom(): Promise<CurrentRoom | null> {
  const me = await ensureSignedIn();
  const { data, error } = await supabase
    .from('room_players')
    .select('room_id, seat, rooms!inner(id, code, status, host_id, current_game_id, created_at)')
    .eq('user_id', me)
    .is('left_at', null)
    .neq('rooms.status', 'finished');
  if (error || !data) return null;
  const rows = (data as unknown as CurrentRoomDbRow[]).filter((r) => r.rooms && r.rooms.status !== 'finished');
  rows.sort((a, b) => Date.parse(b.rooms!.created_at) - Date.parse(a.rooms!.created_at));
  const room = rows[0]?.rooms;
  return room ? toCurrent(room) : null;
}

/**
 * The room with this join code if I have a row in it, else null. A finished room counts, so its members
 * reach the End screen after a reload. A row that has left counts too, with `left` set, so a player who was
 * removed from the game is told so instead of being offered a Join that fails. A failed query throws, so the
 * caller can tell "not a member" from "could not ask".
 */
export async function findRoomByCode(code: string): Promise<(CurrentRoom & { left: boolean }) | null> {
  const me = await ensureSignedIn();
  const { data, error } = await supabase
    .from('room_players')
    .select('room_id, seat, left_at, rooms!inner(id, code, status, host_id, current_game_id, created_at)')
    .eq('user_id', me)
    .eq('rooms.code', code);
  if (error) throw new Error('room lookup failed');
  if (!data) return null;
  const rows = (data as unknown as Array<CurrentRoomDbRow & { left_at?: string | null }>).filter((r) => r.rooms && r.rooms.code === code);
  // A row still in the room wins over one that has left.
  const row = rows.find((r) => !r.left_at) ?? rows[0];
  return row?.rooms ? { ...toCurrent(row.rooms), left: Boolean(row.left_at) } : null;
}
