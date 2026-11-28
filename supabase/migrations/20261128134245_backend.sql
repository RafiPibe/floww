-- Floww backend schema: tables, row level security, realtime, and the Postgres functions behind the
-- Store contract in supabase/functions/_shared/server/types.ts.
--
-- Clients (role authenticated) only read, through RLS select policies. They never write a table. Edge
-- Functions write with the secret (service role) key: plain reads and writes go through PostgREST, and the
-- all or nothing writes go through create_game and commit_game. Clients may call heartbeat.
--
-- Constraint and index names are stable. Edge Functions map unique violations to StoreConflict kinds by
-- name: rooms_code_key (code-taken), room_players_pkey (already-member), room_players_seat_key
-- (seat-taken), room_players_name_key (name-taken). room_players_room_id_fkey means an unknown room.

-- Helper functions used by policies live in a schema that the Data API does not expose.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- Tables ---------------------------------------------------------------------------------------------

create table public.rooms (
  id uuid not null,
  code text not null,
  host_id uuid not null,
  status text not null default 'lobby',
  settings jsonb not null default '{"turnTimerMs": null}'::jsonb,
  current_game_id uuid null,
  created_at timestamptz not null default now(),
  constraint rooms_pkey primary key (id),
  -- Codes are unique across all rooms, finished ones too, so a code is never reused.
  constraint rooms_code_key unique (code),
  constraint rooms_status_check check (status in ('lobby', 'playing', 'finished'))
);

create table public.room_players (
  room_id uuid not null,
  user_id uuid not null,
  name text not null,
  seat smallint not null,
  last_seen timestamptz not null default now(),
  -- A player has left when left_at is not null. The row stays so the seat and name stay taken in a game.
  left_at timestamptz null,
  constraint room_players_pkey primary key (room_id, user_id),
  constraint room_players_seat_key unique (room_id, seat),
  constraint room_players_seat_check check (seat between 0 and 5),
  constraint room_players_room_id_fkey foreign key (room_id) references public.rooms (id) on delete cascade
);

-- Names are unique in a room ignoring case. A unique violation reports this index name as the constraint.
create unique index room_players_name_key on public.room_players (room_id, lower(name));

create table public.games (
  id uuid not null,
  room_id uuid not null,
  state jsonb not null,
  version integer not null,
  updated_at timestamptz not null default now(),
  constraint games_pkey primary key (id),
  constraint games_version_check check (version >= 0),
  constraint games_room_id_fkey foreign key (room_id) references public.rooms (id) on delete cascade
);

create index games_room_id_idx on public.games (room_id);

alter table public.rooms
  add constraint rooms_current_game_id_fkey foreign key (current_game_id)
  references public.games (id) on delete set null;

create index rooms_current_game_id_idx on public.rooms (current_game_id);

create table public.player_views (
  game_id uuid not null,
  user_id uuid not null,
  view jsonb not null,
  version integer not null,
  constraint player_views_pkey primary key (game_id, user_id),
  constraint player_views_game_id_fkey foreign key (game_id) references public.games (id) on delete cascade
);

create index player_views_user_id_idx on public.player_views (user_id);

create table public.game_log (
  id bigint generated always as identity,
  game_id uuid not null,
  seq integer not null,
  for_user uuid null,
  text text not null,
  created_at timestamptz not null default now(),
  constraint game_log_pkey primary key (id),
  constraint game_log_game_id_fkey foreign key (game_id) references public.games (id) on delete cascade
);

-- One public row and at most one private row per player for each sequence number.
create unique index game_log_entry_key on public.game_log
  (game_id, seq, coalesce(for_user, '00000000-0000-0000-0000-000000000000'::uuid));

-- Privileges -----------------------------------------------------------------------------------------
-- Supabase grants everything on new tables to anon and authenticated by default. Take it all back, then
-- give authenticated select on the four client readable tables only. TRUNCATE ignores RLS, so it must not
-- stay granted.

revoke all on table public.rooms, public.room_players, public.games, public.player_views, public.game_log
  from public, anon, authenticated;
grant select on table public.rooms, public.room_players, public.player_views, public.game_log
  to authenticated;
grant select, insert, update, delete on table
  public.rooms, public.room_players, public.games, public.player_views, public.game_log
  to service_role;

-- Row level security ---------------------------------------------------------------------------------

alter table public.rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.games enable row level security;
alter table public.player_views enable row level security;
alter table public.game_log enable row level security;

-- True when the caller has a row in the room, left or not. Left players keep read access so they can
-- still see the room and the final views and log of a game they were in. Security definer so the check
-- does not recurse into the room_players policy.
create function private.is_room_member(p_room uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.room_players rp
    where rp.room_id = p_room and rp.user_id = (select auth.uid())
  );
$$;

-- True when the caller has a row, left or not, in the room of this game. Security definer because games
-- has no client policy, so a client cannot read games.room_id itself.
create function private.is_game_member(p_game uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.games g
    join public.room_players rp on rp.room_id = g.room_id
    where g.id = p_game and rp.user_id = (select auth.uid())
  );
$$;

create policy rooms_select_member on public.rooms
  for select to authenticated
  using (private.is_room_member(id));

create policy room_players_select_member on public.room_players
  for select to authenticated
  using (private.is_room_member(room_id));

create policy player_views_select_own on public.player_views
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy game_log_select_member on public.game_log
  for select to authenticated
  using (
    (for_user is null or for_user = (select auth.uid()))
    and private.is_game_member(game_id)
  );

-- games: RLS on and no policy, so only the service role reads it.

-- Write functions ------------------------------------------------------------------------------------
-- p_views is a JSON array of {"userId": uuid, "view": object}. p_log is a JSON array of
-- {"seq": int, "forUser": uuid or null, "text": string}. These match the TypeScript shapes, so the Edge
-- Function passes them through unchanged. View rows get the version of p_state.

-- Store.createGame. All or nothing. Returns 'wrong-status' and writes nothing when the room status is not
-- p_expected_status or a player in p_state.players has no room row that is not left. Raises on an unknown
-- room, a version mismatch, a duplicate game or log key, or an unknown room patch key. Allowed patch keys:
-- status, host_id, current_game_id, settings.
create function public.create_game(
  p_game uuid,
  p_room uuid,
  p_state jsonb,
  p_version integer,
  p_views jsonb,
  p_log jsonb,
  p_room_patch jsonb,
  p_expected_status text
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status text;
  v_patch jsonb := coalesce(p_room_patch, '{}'::jsonb);
  v_bad_key text;
begin
  -- The row lock serialises createGame and commit writes to the room against each other.
  select r.status into v_status from public.rooms r where r.id = p_room for update;
  if not found then
    raise exception 'create_game: unknown room %', p_room;
  end if;

  if v_status is distinct from p_expected_status then
    return 'wrong-status';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_state -> 'players', '[]'::jsonb)) p
    where not exists (
      select 1 from public.room_players rp
      where rp.room_id = p_room
        and rp.user_id = (p ->> 'id')::uuid
        and rp.left_at is null
    )
  ) then
    return 'wrong-status';
  end if;

  if p_version is distinct from (p_state ->> 'version')::integer then
    raise exception 'create_game: version % does not match state version %', p_version, p_state ->> 'version';
  end if;

  select k into v_bad_key
  from jsonb_object_keys(v_patch) k
  where k not in ('status', 'host_id', 'current_game_id', 'settings')
  limit 1;
  if v_bad_key is not null then
    raise exception 'create_game: room patch key % is not allowed', v_bad_key;
  end if;

  insert into public.games (id, room_id, state, version)
  values (p_game, p_room, p_state, p_version);

  insert into public.player_views (game_id, user_id, view, version)
  select p_game, (v ->> 'userId')::uuid, v -> 'view', p_version
  from jsonb_array_elements(coalesce(p_views, '[]'::jsonb)) v;

  insert into public.game_log (game_id, seq, for_user, text)
  select p_game, (l ->> 'seq')::integer, (l ->> 'forUser')::uuid, l ->> 'text'
  from jsonb_array_elements(coalesce(p_log, '[]'::jsonb)) l;

  update public.rooms r set
    status = case when v_patch ? 'status' then v_patch ->> 'status' else r.status end,
    host_id = case when v_patch ? 'host_id' then (v_patch ->> 'host_id')::uuid else r.host_id end,
    current_game_id = case when v_patch ? 'current_game_id'
      then (v_patch ->> 'current_game_id')::uuid else r.current_game_id end,
    settings = case when v_patch ? 'settings' then v_patch -> 'settings' else r.settings end
  where r.id = p_room;

  return 'ok';
end;
$$;

-- Store.commitGame. All or nothing. Returns 'stale-version' and writes nothing when the game does not
-- exist or its version is not p_expected. Otherwise stores the state with version = p_state.version,
-- upserts the views, inserts the log rows, and when given sets the room status, the host, and marks
-- p_left_user as left. Raises on a duplicate log key, which rolls back the whole call.
create function public.commit_game(
  p_game uuid,
  p_expected integer,
  p_state jsonb,
  p_views jsonb,
  p_log jsonb,
  p_room_status text,
  p_host uuid,
  p_left_user uuid
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_version integer := (p_state ->> 'version')::integer;
  v_room uuid;
begin
  if v_version is null then
    raise exception 'commit_game: state has no version';
  end if;

  update public.games g
  set state = p_state, version = v_version, updated_at = now()
  where g.id = p_game and g.version = p_expected
  returning g.room_id into v_room;
  if not found then
    return 'stale-version';
  end if;

  insert into public.player_views (game_id, user_id, view, version)
  select p_game, (v ->> 'userId')::uuid, v -> 'view', v_version
  from jsonb_array_elements(coalesce(p_views, '[]'::jsonb)) v
  on conflict (game_id, user_id) do update
    set view = excluded.view, version = excluded.version;

  insert into public.game_log (game_id, seq, for_user, text)
  select p_game, (l ->> 'seq')::integer, (l ->> 'forUser')::uuid, l ->> 'text'
  from jsonb_array_elements(coalesce(p_log, '[]'::jsonb)) l;

  if p_room_status is not null or p_host is not null then
    update public.rooms r
    set status = coalesce(p_room_status, r.status), host_id = coalesce(p_host, r.host_id)
    where r.id = v_room;
  end if;

  if p_left_user is not null then
    update public.room_players rp
    set left_at = now()
    where rp.room_id = v_room and rp.user_id = p_left_user and rp.left_at is null;
  end if;

  return 'ok';
end;
$$;

-- Marks the caller as seen in a room. Touches only the caller's own row, and only while not left.
create function public.heartbeat(p_room uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.room_players
  set last_seen = now()
  where room_id = p_room and user_id = (select auth.uid()) and left_at is null;
$$;

-- Function privileges. New functions are executable by public, and Supabase also grants anon and
-- authenticated by default, so revoke from every role and grant only what each role needs.
revoke all on function private.is_room_member(uuid) from public, anon, authenticated;
revoke all on function private.is_game_member(uuid) from public, anon, authenticated;
revoke all on function public.create_game(uuid, uuid, jsonb, integer, jsonb, jsonb, jsonb, text)
  from public, anon, authenticated, service_role;
revoke all on function public.commit_game(uuid, integer, jsonb, jsonb, jsonb, text, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.heartbeat(uuid) from public, anon, authenticated, service_role;

grant execute on function private.is_room_member(uuid) to authenticated, service_role;
grant execute on function private.is_game_member(uuid) to authenticated, service_role;
grant execute on function public.create_game(uuid, uuid, jsonb, integer, jsonb, jsonb, jsonb, text)
  to service_role;
grant execute on function public.commit_game(uuid, integer, jsonb, jsonb, jsonb, text, uuid, uuid)
  to service_role;
grant execute on function public.heartbeat(uuid) to authenticated;

-- Realtime -------------------------------------------------------------------------------------------
-- Clients listen to their own view row and to new log rows. Realtime applies the select policies above.

alter publication supabase_realtime add table public.player_views, public.game_log;
