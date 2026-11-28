// Realtime subscriptions for the lobby (room, players, presence) and the game (my view, the log), plus the
// current-room lookup after a reload. Every (re)subscribe re-selects the tables it listens to, because
// events missed while disconnected are not replayed.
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
 * Runs setup after sign-in and the realtime token are in place, and returns an unsubscribe function that
 * works at any time, including before setup has finished.
 */
function managed(setup: (me: string) => RealtimeChannel[]): () => void {
  let closed = false;
  let channels: RealtimeChannel[] = [];
  void (async () => {
    const me = await ensureSignedIn();
    await setRealtimeAuth();
    if (closed) return;
    sessionStore.getState().setUser(me);
    channels = setup(me);
  })().catch((e: unknown) => {
    console.error('realtime subscribe failed', e);
  });
  return () => {
    closed = true;
    for (const ch of channels) void supabase.removeChannel(ch);
    channels = [];
  };
}

async function reselectLobby(roomId: string): Promise<void> {
  const [room, players] = await Promise.all([
    supabase
      .from('rooms')
      .select('id, code, host_id, status, settings, current_game_id, created_at')
      .eq('id', roomId)
      .maybeSingle(),
    supabase.from('room_players').select('room_id, user_id, name, seat, last_seen, left_at').eq('room_id', roomId),
  ]);
  const s = sessionStore.getState();
  if (!room.error) s.applyRoom((room.data as RoomDbRow | null) ?? null);
  if (!players.error && players.data) s.applyPlayers(players.data as RoomPlayerDbRow[]);
}

async function reselectGame(gameId: string, me: string): Promise<void> {
  const [view, log] = await Promise.all([
    supabase
      .from('player_views')
      .select('game_id, user_id, view, version')
      .eq('game_id', gameId)
      .eq('user_id', me)
      .maybeSingle(),
    supabase
      .from('game_log')
      .select('game_id, seq, for_user, text')
      .eq('game_id', gameId)
      .order('seq', { ascending: false })
      .limit(LOG_FETCH),
  ]);
  const s = sessionStore.getState();
  if (!view.error && view.data) s.applyView(view.data as PlayerViewDbRow);
  if (!log.error && log.data) s.applyLog(log.data as LogDbRow[]);
}

/** Listens to the room row, its players and Presence on `room:<roomId>`. */
export function subscribeLobby(roomId: string): () => void {
  return managed((me) => {
    const channel = supabase.channel(`room:${roomId}`, { config: { presence: { key: me } } });
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, (p) => {
        const change = p as unknown as Change<RoomDbRow>;
        const s = sessionStore.getState();
        if (change.eventType === 'DELETE') {
          if (change.old.id === roomId) s.applyRoom(null);
          return;
        }
        if (change.new.id === roomId) s.applyRoom(change.new as RoomDbRow);
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'room_players', filter: `room_id=eq.${roomId}` },
        (p) => {
          const change = p as unknown as Change<RoomPlayerDbRow>;
          const s = sessionStore.getState();
          if (change.eventType === 'DELETE') {
            // DELETE events skip the filter, so other rooms' deletes arrive too.
            if (change.old.room_id !== roomId || !change.old.user_id) return;
            s.removePlayer(change.old.user_id);
            return;
          }
          if (change.new.room_id === roomId) s.upsertPlayer(change.new as RoomPlayerDbRow);
        },
      )
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState() as Record<string, Array<{ user_id?: unknown }>>;
        const ids = new Set<string>();
        for (const metas of Object.values(state)) {
          for (const m of metas) if (typeof m.user_id === 'string') ids.add(m.user_id);
        }
        sessionStore.getState().setOnline(ids);
      })
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return;
        void channel.track({ user_id: me });
        void reselectLobby(roomId);
      });
    return [channel];
  });
}

/** Listens to my view and the log of one game. */
export function subscribeGame(gameId: string): () => void {
  sessionStore.getState().setGame(gameId);
  return managed((me) => {
    const channel = supabase.channel(`game:${gameId}`);
    channel
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'player_views', filter: `game_id=eq.${gameId}` },
        (p) => {
          const change = p as unknown as Change<PlayerViewDbRow>;
          if (change.eventType === 'DELETE') return;
          if (change.new.game_id === gameId) sessionStore.getState().applyView(change.new as PlayerViewDbRow);
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'game_log', filter: `game_id=eq.${gameId}` },
        (p) => {
          const change = p as unknown as Change<LogDbRow>;
          if (change.new.game_id === gameId) sessionStore.getState().applyLog([change.new as LogDbRow]);
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void reselectGame(gameId, me);
      });
    return [channel];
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
  if (!room) return null;
  return { roomId: room.id, code: room.code, status: room.status, hostId: room.host_id, currentGameId: room.current_game_id };
}
