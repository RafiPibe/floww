-- Lobby fixes from the final backend review.
--
-- 1. leave_lobby: Store.leaveLobby in one transaction. It locks the room row, so it serialises with
--    create_game (which locks the same row): a leave either runs before the start and its row is gone
--    from the new game, or after it and returns 'wrong-status' with nothing written. Concurrent last
--    leaves also serialise, so the last one always finishes the room.
-- 2. room_players_require_lobby: a BEFORE INSERT trigger that refuses a new row unless the room is in the
--    lobby, so a join that raced a start cannot add a member who is not in the game. It raises SQLSTATE
--    P0001 with the message 'room-not-lobby', which PostgresStore maps to StoreConflict('not-lobby').
-- 3. count_live_rooms and an index on room_players (user_id) for the per-user room limit.
-- 4. rooms and room_players join the supabase_realtime publication so lobby screens can stream. Realtime
--    applies the existing member-only select policies.

-- 1 leave_lobby ----------------------------------------------------------------------------------------
-- Returns 'wrong-status' when the room is not in the lobby and 'not-a-member' when the user has no row or
-- the room does not exist; both write nothing. Otherwise deletes the user's row, then finishes the room
-- when no rows remain, or, when the user was host, passes the host with the passHost rule from lobby.ts:
-- among the remaining rows that are not left, the first connected one (last_seen within 45 seconds of
-- p_now) in seat order after the leaver, wrapping; failing that, the first one in that order.
create function public.leave_lobby(p_room uuid, p_user uuid, p_now timestamptz)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status text;
  v_host uuid;
  v_seat smallint;
  v_next uuid;
begin
  select r.status, r.host_id into v_status, v_host from public.rooms r where r.id = p_room for update;
  if not found then
    return 'not-a-member';
  end if;
  if v_status <> 'lobby' then
    return 'wrong-status';
  end if;

  delete from public.room_players rp
  where rp.room_id = p_room and rp.user_id = p_user
  returning rp.seat into v_seat;
  if not found then
    return 'not-a-member';
  end if;

  if not exists (select 1 from public.room_players rp where rp.room_id = p_room) then
    update public.rooms r set status = 'finished' where r.id = p_room;
  elsif v_host = p_user then
    select rp.user_id into v_next
    from public.room_players rp
    where rp.room_id = p_room and rp.left_at is null
    order by (p_now - rp.last_seen <= interval '45 seconds') desc, (rp.seat - v_seat + 6) % 6
    limit 1;
    if v_next is not null then
      update public.rooms r set host_id = v_next where r.id = p_room;
    end if;
  end if;

  return 'ok';
end;
$$;

revoke all on function public.leave_lobby(uuid, uuid, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.leave_lobby(uuid, uuid, timestamptz) to service_role;

-- 2 join only while in the lobby -----------------------------------------------------------------------
-- FOR SHARE conflicts with the FOR UPDATE lock in create_game and leave_lobby, so an insert waits for a
-- start in progress and then sees the new status. An unknown room is left to the foreign key.
create function private.room_players_require_lobby()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status text;
begin
  select r.status into v_status from public.rooms r where r.id = new.room_id for share;
  if found and v_status <> 'lobby' then
    raise exception using errcode = 'P0001', message = 'room-not-lobby';
  end if;
  return new;
end;
$$;

revoke all on function private.room_players_require_lobby() from public, anon, authenticated, service_role;

create trigger room_players_require_lobby
  before insert on public.room_players
  for each row execute function private.room_players_require_lobby();

-- 3 per-user room limit --------------------------------------------------------------------------------
-- Rooms whose status is not 'finished' in which the user has a row that is not left.
create function public.count_live_rooms(p_user uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
  from public.room_players rp
  join public.rooms r on r.id = rp.room_id
  where rp.user_id = p_user and rp.left_at is null and r.status <> 'finished';
$$;

revoke all on function public.count_live_rooms(uuid) from public, anon, authenticated, service_role;
grant execute on function public.count_live_rooms(uuid) to service_role;

create index room_players_user_id_idx on public.room_players (user_id);

-- 4 realtime for the lobby -----------------------------------------------------------------------------
-- DELETE events (a lobby leave) carry only the primary key (room_id, user_id), as the tables keep the
-- default replica identity.
alter publication supabase_realtime add table public.rooms, public.room_players;
