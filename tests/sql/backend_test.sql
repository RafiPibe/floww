-- SQL checks for supabase/migrations/*.sql. Run the whole script as the postgres role (for example
-- with the Supabase execute_sql tool or psql). Everything happens in one transaction that rolls back, so it
-- leaves no data. Each check is one do block that raises on failure, so a clean run means all checks pass.
-- The last statement before the rollback returns one row saying so.
--
-- Users: A and B play in room R1 and R2, D has left both, C is in no room.

begin;

-- Fixtures, written as postgres ----------------------------------------------------------------------

insert into public.rooms (id, code, host_id, status) values
  ('11111111-0000-0000-0000-000000000001', 'ABCDE', 'aaaaaaaa-0000-0000-0000-000000000001', 'lobby'),
  ('11111111-0000-0000-0000-000000000002', 'FGHJK', 'aaaaaaaa-0000-0000-0000-000000000001', 'lobby'),
  ('11111111-0000-0000-0000-000000000003', 'ZZZZZ', 'aaaaaaaa-0000-0000-0000-000000000001', 'finished');

insert into public.room_players (room_id, user_id, name, seat, last_seen, left_at) values
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Ana', 0, '2000-01-01', null),
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000002', 'Ben', 1, '2000-01-01', null),
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000004', 'Dee', 2, '2000-01-01', now()),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Ana', 0, '2000-01-01', null),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000002', 'Ben', 1, '2000-01-01', null),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000004', 'Dee', 2, '2000-01-01', now());

-- R1 starts after its players joined: the room_players_require_lobby trigger refuses rows in a room that is
-- not in the lobby.
update public.rooms set status = 'playing' where id = '11111111-0000-0000-0000-000000000001';

insert into public.games (id, room_id, state, version) values (
  '22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001',
  '{"version": 3, "players": [{"id": "aaaaaaaa-0000-0000-0000-000000000001"}, {"id": "aaaaaaaa-0000-0000-0000-000000000002"}]}',
  3
);
update public.rooms set current_game_id = '22222222-0000-0000-0000-000000000001'
  where id = '11111111-0000-0000-0000-000000000001';

insert into public.player_views (game_id, user_id, view, version) values
  ('22222222-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '{"me": "A"}', 3),
  ('22222222-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000002', '{"me": "B"}', 3);

insert into public.game_log (game_id, seq, for_user, text) values
  ('22222222-0000-0000-0000-000000000001', 1, null, 'public 1'),
  ('22222222-0000-0000-0000-000000000001', 2, 'aaaaaaaa-0000-0000-0000-000000000001', 'private A'),
  ('22222222-0000-0000-0000-000000000001', 2, 'aaaaaaaa-0000-0000-0000-000000000002', 'private B');

-- 1 member reads own room and players; a left member still reads them; non-member reads 0 rows -------

set local role authenticated;
set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-0000-0000-000000000001", "role": "authenticated"}';
do $$
declare n int;
begin
  select count(*) into n from public.rooms;
  if n <> 2 then raise exception 'check 1: A should see 2 rooms, saw %', n; end if;
  select count(*) into n from public.room_players where room_id = '11111111-0000-0000-0000-000000000001';
  if n <> 3 then raise exception 'check 1: A should see 3 players in R1, saw %', n; end if;
  select count(*) into n from public.rooms where id = '11111111-0000-0000-0000-000000000003';
  if n <> 0 then raise exception 'check 1: A should not see R3'; end if;
end $$;

set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-0000-0000-000000000004", "role": "authenticated"}';
do $$
declare n int;
begin
  select count(*) into n from public.rooms where id = '11111111-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'check 1: left player D should still see R1, saw %', n; end if;
end $$;

set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-0000-0000-000000000003", "role": "authenticated"}';
do $$
declare n int;
begin
  select count(*) into n from public.rooms;
  if n <> 0 then raise exception 'check 1: non-member C should see 0 rooms, saw %', n; end if;
  select count(*) into n from public.room_players;
  if n <> 0 then raise exception 'check 1: non-member C should see 0 players, saw %', n; end if;
end $$;

-- 2 player_views: user A reads only A's row; B's row invisible ---------------------------------------

set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-0000-0000-000000000001", "role": "authenticated"}';
do $$
declare n int;
begin
  select count(*) into n from public.player_views;
  if n <> 1 then raise exception 'check 2: A should see 1 view, saw %', n; end if;
  select count(*) into n from public.player_views where user_id = 'aaaaaaaa-0000-0000-0000-000000000002';
  if n <> 0 then raise exception 'check 2: A should not see B''s view'; end if;
  select count(*) into n from public.player_views where view ->> 'me' = 'A';
  if n <> 1 then raise exception 'check 2: A should see its own view'; end if;
end $$;

-- 3 games: authenticated reads 0 rows (no grant, so the read is refused) ----------------------------

do $$
declare n int;
begin
  begin
    select count(*) into n from public.games;
    if n <> 0 then raise exception 'check 3: authenticated should read 0 games, read %', n; end if;
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- 4 game_log: public rows visible to members; private rows visible to their owner only ----------------

do $$
declare n int;
begin
  select count(*) into n from public.game_log;
  if n <> 2 then raise exception 'check 4: A should see 2 log rows, saw %', n; end if;
  select count(*) into n from public.game_log where text = 'private B';
  if n <> 0 then raise exception 'check 4: A should not see B''s private row'; end if;
  select count(*) into n from public.game_log where text = 'private A';
  if n <> 1 then raise exception 'check 4: A should see its private row'; end if;
end $$;

set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-0000-0000-000000000002", "role": "authenticated"}';
do $$
declare n int;
begin
  select count(*) into n from public.game_log;
  if n <> 2 then raise exception 'check 4: B should see 2 log rows, saw %', n; end if;
  select count(*) into n from public.game_log where text = 'private A';
  if n <> 0 then raise exception 'check 4: B should not see A''s private row'; end if;
end $$;

set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-0000-0000-000000000003", "role": "authenticated"}';
do $$
declare n int;
begin
  select count(*) into n from public.game_log;
  if n <> 0 then raise exception 'check 4: non-member C should see 0 log rows, saw %', n; end if;
end $$;

-- 5 authenticated cannot insert, update, delete or truncate any table --------------------------------

set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-0000-0000-000000000001", "role": "authenticated"}';
do $$
declare
  stmt text;
  n int;
  stmts text[] := array[
    $s$insert into public.rooms (id, code, host_id) values (gen_random_uuid(), 'QQQQQ', gen_random_uuid())$s$,
    $s$update public.rooms set status = 'finished'$s$,
    $s$delete from public.rooms$s$,
    $s$truncate public.rooms cascade$s$,
    $s$insert into public.room_players (room_id, user_id, name, seat) values ('11111111-0000-0000-0000-000000000001', gen_random_uuid(), 'Eve', 4)$s$,
    $s$update public.room_players set last_seen = now()$s$,
    $s$delete from public.room_players$s$,
    $s$truncate public.room_players$s$,
    $s$insert into public.games (id, room_id, state, version) values (gen_random_uuid(), '11111111-0000-0000-0000-000000000001', '{}', 0)$s$,
    $s$update public.games set version = 99$s$,
    $s$delete from public.games$s$,
    $s$truncate public.games cascade$s$,
    $s$insert into public.player_views (game_id, user_id, view, version) values ('22222222-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '{}', 0)$s$,
    $s$update public.player_views set version = 99$s$,
    $s$delete from public.player_views$s$,
    $s$truncate public.player_views$s$,
    $s$insert into public.game_log (game_id, seq, text) values ('22222222-0000-0000-0000-000000000001', 50, 'x')$s$,
    $s$update public.game_log set text = 'x'$s$,
    $s$delete from public.game_log$s$,
    $s$truncate public.game_log$s$
  ];
begin
  foreach stmt in array stmts loop
    begin
      execute stmt;
      get diagnostics n = row_count;
      if n <> 0 then raise exception 'check 5: statement changed % rows: %', n, stmt; end if;
      if stmt like 'insert%' or stmt like 'truncate%' then
        raise exception 'check 5: statement was allowed: %', stmt;
      end if;
    exception when insufficient_privilege then
      null;
    end;
  end loop;
end $$;

-- 9 authenticated cannot execute commit_game or create_game -----------------------------------------

do $$
begin
  begin
    perform public.commit_game('22222222-0000-0000-0000-000000000001', 3, '{"version": 4}', '[]', '[]', null, null, null);
    raise exception 'check 9: authenticated executed commit_game';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform public.create_game(gen_random_uuid(), '11111111-0000-0000-0000-000000000002', '{"version": 0, "players": []}', 0, '[]', '[]', '{}', 'lobby');
    raise exception 'check 9: authenticated executed create_game';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- 8 heartbeat updates only the caller's last_seen (A calls it on R1) ---------------------------------

select public.heartbeat('11111111-0000-0000-0000-000000000001');

-- D has left R1, so D's heartbeat changes nothing.
set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-0000-0000-000000000004", "role": "authenticated"}';
select public.heartbeat('11111111-0000-0000-0000-000000000001');

reset role;
do $$
declare n int;
begin
  select count(*) into n from public.room_players where last_seen > '2000-01-02'
    and room_id::text like '11111111-%' and user_id::text like 'aaaaaaaa-%';
  if n <> 1 then raise exception 'check 8: expected exactly 1 refreshed row, got %', n; end if;
  select count(*) into n from public.room_players
    where last_seen > '2000-01-02' and room_id = '11111111-0000-0000-0000-000000000001'
      and user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'check 8: A''s row in R1 was not refreshed'; end if;
end $$;

-- 13 anon reads nothing and cannot call heartbeat ----------------------------------------------------

set local role anon;
set local request.jwt.claims = '{"role": "anon"}';
do $$
declare
  t text;
  n int;
begin
  foreach t in array array['rooms', 'room_players', 'games', 'player_views', 'game_log'] loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      if n <> 0 then raise exception 'check 13: anon read % rows from %', n, t; end if;
    exception when insufficient_privilege then
      null;
    end;
  end loop;
  begin
    perform public.heartbeat('11111111-0000-0000-0000-000000000001');
    raise exception 'check 13: anon executed heartbeat';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;

-- 10 unique constraints carry the names the Edge Functions map to StoreConflict kinds ----------------

do $$
declare c text;
begin
  -- Codes are unique across all rooms, so a finished room's code stays taken.
  begin
    insert into public.rooms (id, code, host_id) values (gen_random_uuid(), 'ZZZZZ', gen_random_uuid());
    raise exception 'check 10: duplicate code of a finished room was accepted';
  exception when unique_violation then
    get stacked diagnostics c = constraint_name;
    if c <> 'rooms_code_key' then raise exception 'check 10: code conflict reported %', c; end if;
  end;
  begin
    insert into public.room_players (room_id, user_id, name, seat)
      values ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Other', 5);
    raise exception 'check 10: duplicate member was accepted';
  exception when unique_violation then
    get stacked diagnostics c = constraint_name;
    if c <> 'room_players_pkey' then raise exception 'check 10: member conflict reported %', c; end if;
  end;
  begin
    insert into public.room_players (room_id, user_id, name, seat)
      values ('11111111-0000-0000-0000-000000000002', gen_random_uuid(), 'Other', 1);
    raise exception 'check 10: duplicate seat was accepted';
  exception when unique_violation then
    get stacked diagnostics c = constraint_name;
    if c <> 'room_players_seat_key' then raise exception 'check 10: seat conflict reported %', c; end if;
  end;
  begin
    insert into public.room_players (room_id, user_id, name, seat)
      values ('11111111-0000-0000-0000-000000000002', gen_random_uuid(), 'aNA', 5);
    raise exception 'check 10: duplicate name ignoring case was accepted';
  exception when unique_violation then
    get stacked diagnostics c = constraint_name;
    if c <> 'room_players_name_key' then raise exception 'check 10: name conflict reported %', c; end if;
  end;
  begin
    insert into public.room_players (room_id, user_id, name, seat)
      values (gen_random_uuid(), gen_random_uuid(), 'Solo', 0);
    raise exception 'check 10: player in an unknown room was accepted';
  exception when foreign_key_violation then
    get stacked diagnostics c = constraint_name;
    if c <> 'room_players_room_id_fkey' then raise exception 'check 10: unknown room reported %', c; end if;
  end;
  begin
    insert into public.room_players (room_id, user_id, name, seat)
      values ('11111111-0000-0000-0000-000000000002', gen_random_uuid(), 'Six', 6);
    raise exception 'check 10: seat 6 was accepted';
  exception when check_violation then
    null;
  end;
end $$;

-- 11 create_game: wrong status, a seated player who has left, version mismatch, then ok ---------------

do $$
declare
  r text;
  n int;
  g uuid := '22222222-0000-0000-0000-000000000002';
  st jsonb := '{"version": 0, "players": [{"id": "aaaaaaaa-0000-0000-0000-000000000001"}, {"id": "aaaaaaaa-0000-0000-0000-000000000002"}]}';
  views jsonb := '[{"userId": "aaaaaaaa-0000-0000-0000-000000000001", "view": {"me": "A"}}, {"userId": "aaaaaaaa-0000-0000-0000-000000000002", "view": {"me": "B"}}]';
  logs jsonb := '[{"seq": 1, "forUser": null, "text": "start"}, {"seq": 1, "forUser": "aaaaaaaa-0000-0000-0000-000000000001", "text": "you drew"}]';
  patch jsonb := '{"status": "playing", "current_game_id": "22222222-0000-0000-0000-000000000002"}';
begin
  -- R1 is playing, not lobby.
  r := public.create_game(g, '11111111-0000-0000-0000-000000000001', st, 0, views, logs, patch, 'lobby');
  if r <> 'wrong-status' then raise exception 'check 11: non-lobby room returned %', r; end if;

  -- D has a room row in R2, but has left it.
  r := public.create_game(g, '11111111-0000-0000-0000-000000000002',
    st || '{"players": [{"id": "aaaaaaaa-0000-0000-0000-000000000001"}, {"id": "aaaaaaaa-0000-0000-0000-000000000004"}]}',
    0, views, logs, patch, 'lobby');
  if r <> 'wrong-status' then raise exception 'check 11: left player returned %', r; end if;

  -- A player with no room row at all.
  r := public.create_game(g, '11111111-0000-0000-0000-000000000002',
    st || '{"players": [{"id": "aaaaaaaa-0000-0000-0000-000000000003"}]}', 0, views, logs, patch, 'lobby');
  if r <> 'wrong-status' then raise exception 'check 11: non-member player returned %', r; end if;

  select count(*) into n from public.games where id = g;
  if n <> 0 then raise exception 'check 11: wrong-status wrote a game'; end if;
  select count(*) into n from public.player_views where game_id = g;
  if n <> 0 then raise exception 'check 11: wrong-status wrote views'; end if;
  select count(*) into n from public.game_log where game_id = g;
  if n <> 0 then raise exception 'check 11: wrong-status wrote log rows'; end if;
  select count(*) into n from public.rooms where status <> 'lobby' and id = '11111111-0000-0000-0000-000000000002';
  if n <> 0 then raise exception 'check 11: wrong-status changed the room'; end if;

  begin
    perform public.create_game(g, '11111111-0000-0000-0000-000000000002', st, 7, views, logs, patch, 'lobby');
    raise exception 'check 11: version mismatch was accepted';
  exception when raise_exception then
    if sqlerrm not like 'create_game: version%' then raise; end if;
  end;

  r := public.create_game(g, '11111111-0000-0000-0000-000000000002', st, 0, views, logs, patch, 'lobby');
  if r <> 'ok' then raise exception 'check 11: create returned %', r; end if;
  select count(*) into n from public.games where id = g and version = 0;
  if n <> 1 then raise exception 'check 11: game not written'; end if;
  select count(*) into n from public.player_views where game_id = g and version = 0;
  if n <> 2 then raise exception 'check 11: expected 2 views, got %', n; end if;
  select count(*) into n from public.game_log where game_id = g;
  if n <> 2 then raise exception 'check 11: expected 2 log rows, got %', n; end if;
  select count(*) into n from public.rooms
    where id = '11111111-0000-0000-0000-000000000002' and status = 'playing' and current_game_id = g
      and host_id = 'aaaaaaaa-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'check 11: room patch not applied'; end if;
end $$;

-- 6 commit_game with a stale version returns 'stale-version' and writes nothing -----------------------

do $$
declare r text; n int;
begin
  r := public.commit_game('22222222-0000-0000-0000-000000000001', 2, '{"version": 3, "stale": true}',
    '[{"userId": "aaaaaaaa-0000-0000-0000-000000000001", "view": {"stale": true}}, {"userId": "aaaaaaaa-0000-0000-0000-000000000003", "view": {}}]',
    '[{"seq": 9, "forUser": null, "text": "stale"}]', 'finished', 'aaaaaaaa-0000-0000-0000-000000000002',
    'aaaaaaaa-0000-0000-0000-000000000001');
  if r <> 'stale-version' then raise exception 'check 6: stale commit returned %', r; end if;
  r := public.commit_game(gen_random_uuid(), 3, '{"version": 4}', '[]', '[]', null, null, null);
  if r <> 'stale-version' then raise exception 'check 6: unknown game returned %', r; end if;

  select count(*) into n from public.games where id = '22222222-0000-0000-0000-000000000001' and version = 3 and not (state ? 'stale');
  if n <> 1 then raise exception 'check 6: stale commit changed the game'; end if;
  select count(*) into n from public.player_views where game_id = '22222222-0000-0000-0000-000000000001' and (view ? 'stale' or user_id = 'aaaaaaaa-0000-0000-0000-000000000003');
  if n <> 0 then raise exception 'check 6: stale commit wrote views'; end if;
  select count(*) into n from public.game_log where text = 'stale';
  if n <> 0 then raise exception 'check 6: stale commit wrote log rows'; end if;
  select count(*) into n from public.rooms where id = '11111111-0000-0000-0000-000000000001' and status = 'playing'
    and host_id = 'aaaaaaaa-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'check 6: stale commit changed the room'; end if;
  select count(*) into n from public.room_players where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and left_at is not null;
  if n <> 0 then raise exception 'check 6: stale commit marked a player as left'; end if;
end $$;

-- 7 commit_game ok: version, views, log, room status and host updated together; a duplicate log key
--   rolls back the whole call -------------------------------------------------------------------------

do $$
declare r text; n int;
begin
  r := public.commit_game('22222222-0000-0000-0000-000000000001', 3, '{"version": 4}',
    '[{"userId": "aaaaaaaa-0000-0000-0000-000000000001", "view": {"me": "A4"}}]',
    '[{"seq": 3, "forUser": null, "text": "public 3"}, {"seq": 3, "forUser": "aaaaaaaa-0000-0000-0000-000000000002", "text": "private B 3"}]',
    'finished', 'aaaaaaaa-0000-0000-0000-000000000002', null);
  if r <> 'ok' then raise exception 'check 7: commit returned %', r; end if;
  select count(*) into n from public.games where id = '22222222-0000-0000-0000-000000000001' and version = 4;
  if n <> 1 then raise exception 'check 7: version not 4'; end if;
  select count(*) into n from public.player_views
    where game_id = '22222222-0000-0000-0000-000000000001' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001'
      and version = 4 and view ->> 'me' = 'A4';
  if n <> 1 then raise exception 'check 7: A''s view not upserted'; end if;
  select count(*) into n from public.player_views
    where game_id = '22222222-0000-0000-0000-000000000001' and user_id = 'aaaaaaaa-0000-0000-0000-000000000002'
      and version = 3;
  if n <> 1 then raise exception 'check 7: B''s view should be untouched'; end if;
  select count(*) into n from public.game_log where game_id = '22222222-0000-0000-0000-000000000001' and seq = 3;
  if n <> 2 then raise exception 'check 7: expected 2 log rows at seq 3, got %', n; end if;
  select count(*) into n from public.rooms where id = '11111111-0000-0000-0000-000000000001'
    and status = 'finished' and host_id = 'aaaaaaaa-0000-0000-0000-000000000002';
  if n <> 1 then raise exception 'check 7: room status or host not updated'; end if;

  -- seq 3 public already exists, so this call raises and writes nothing, version included.
  begin
    perform public.commit_game('22222222-0000-0000-0000-000000000001', 4, '{"version": 5}',
      '[{"userId": "aaaaaaaa-0000-0000-0000-000000000002", "view": {"me": "B5"}}]',
      '[{"seq": 3, "forUser": null, "text": "dup"}]', null, null, null);
    raise exception 'check 7: duplicate log key was accepted';
  exception when unique_violation then
    null;
  end;
  select count(*) into n from public.games where id = '22222222-0000-0000-0000-000000000001' and version = 4;
  if n <> 1 then raise exception 'check 7: failed commit changed the version'; end if;
  select count(*) into n from public.player_views where view ->> 'me' = 'B5';
  if n <> 0 then raise exception 'check 7: failed commit wrote a view'; end if;
end $$;

-- 12 commit_game with p_left_user sets left_at in the same call --------------------------------------

do $$
declare r text; n int;
begin
  r := public.commit_game('22222222-0000-0000-0000-000000000001', 4, '{"version": 5}', '[]',
    '[{"seq": 4, "forUser": null, "text": "Ben left"}]', null, 'aaaaaaaa-0000-0000-0000-000000000001',
    'aaaaaaaa-0000-0000-0000-000000000002');
  if r <> 'ok' then raise exception 'check 12: commit returned %', r; end if;
  select count(*) into n from public.room_players
    where room_id = '11111111-0000-0000-0000-000000000001' and user_id = 'aaaaaaaa-0000-0000-0000-000000000002'
      and left_at is not null;
  if n <> 1 then raise exception 'check 12: B not marked as left'; end if;
  select count(*) into n from public.room_players
    where room_id = '11111111-0000-0000-0000-000000000002' and user_id = 'aaaaaaaa-0000-0000-0000-000000000002'
      and left_at is null;
  if n <> 1 then raise exception 'check 12: B''s row in another room changed'; end if;
  select count(*) into n from public.games where id = '22222222-0000-0000-0000-000000000001' and version = 5;
  if n <> 1 then raise exception 'check 12: version not 5'; end if;
  select count(*) into n from public.rooms where id = '11111111-0000-0000-0000-000000000001'
    and host_id = 'aaaaaaaa-0000-0000-0000-000000000001' and status = 'finished';
  if n <> 1 then raise exception 'check 12: host not updated or status changed'; end if;
end $$;

-- 14 commit_game raises when the new version is not greater than p_expected, and writes nothing ----------

do $$
declare n int; v int;
begin
  select version into v from public.games where id = '22222222-0000-0000-0000-000000000001';
  begin
    perform public.commit_game('22222222-0000-0000-0000-000000000001', v, jsonb_build_object('version', v), '[]',
      '[{"seq": 90, "forUser": null, "text": "same version"}]', null, null, null);
    raise exception 'check 14: commit with an unchanged version was accepted';
  exception when raise_exception then
    if sqlerrm not like 'commit_game: new version%' then raise; end if;
  end;
  begin
    perform public.commit_game('22222222-0000-0000-0000-000000000001', v, jsonb_build_object('version', v - 1), '[]',
      '[{"seq": 91, "forUser": null, "text": "lower version"}]', null, null, null);
    raise exception 'check 14: commit with a lower version was accepted';
  exception when raise_exception then
    if sqlerrm not like 'commit_game: new version%' then raise; end if;
  end;
  select count(*) into n from public.games where id = '22222222-0000-0000-0000-000000000001' and version = v;
  if n <> 1 then raise exception 'check 14: rejected commit changed the version'; end if;
  select count(*) into n from public.game_log where game_id = '22222222-0000-0000-0000-000000000001' and seq >= 90;
  if n <> 0 then raise exception 'check 14: rejected commit wrote log rows'; end if;
end $$;

-- 15 anon and authenticated have no privileges on the game_log identity sequence -----------------------

do $$
declare r text; p text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach p in array array['USAGE', 'SELECT', 'UPDATE'] loop
      if has_sequence_privilege(r, 'public.game_log_id_seq', p) then
        raise exception 'check 15: % has % on game_log_id_seq', r, p;
      end if;
    end loop;
  end loop;
end $$;

-- 16 leave_lobby: not-a-member, host passes to the next connected seat, wraps, last leave finishes the
--    room, wrong-status outside the lobby ------------------------------------------------------------

insert into public.rooms (id, code, host_id, status) values
  ('11111111-0000-0000-0000-000000000004', 'LLLLL', 'eeeeeeee-0000-0000-0000-000000000001', 'lobby'),
  ('11111111-0000-0000-0000-000000000005', 'MMMMM', 'eeeeeeee-0000-0000-0000-000000000003', 'lobby');
insert into public.room_players (room_id, user_id, name, seat, last_seen) values
  ('11111111-0000-0000-0000-000000000004', 'eeeeeeee-0000-0000-0000-000000000001', 'E1', 0, now()),
  ('11111111-0000-0000-0000-000000000004', 'eeeeeeee-0000-0000-0000-000000000002', 'E2', 1, now() - interval '1 hour'),
  ('11111111-0000-0000-0000-000000000004', 'eeeeeeee-0000-0000-0000-000000000003', 'E3', 2, now()),
  ('11111111-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000001', 'E1', 0, now() - interval '1 hour'),
  ('11111111-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000002', 'E2', 1, now() - interval '1 hour'),
  ('11111111-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000003', 'E3', 2, now());

do $$
declare r text; n int; h uuid; st text;
begin
  r := public.leave_lobby('11111111-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000003', now());
  if r <> 'not-a-member' then raise exception 'check 16: non-member leave returned %', r; end if;
  r := public.leave_lobby(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-000000000001', now());
  if r <> 'not-a-member' then raise exception 'check 16: unknown room returned %', r; end if;

  -- Host E1 (seat 0) leaves: E2 (seat 1) is stale, so E3 (seat 2) takes over.
  r := public.leave_lobby('11111111-0000-0000-0000-000000000004', 'eeeeeeee-0000-0000-0000-000000000001', now());
  if r <> 'ok' then raise exception 'check 16: host leave returned %', r; end if;
  select host_id, status into h, st from public.rooms where id = '11111111-0000-0000-0000-000000000004';
  if h <> 'eeeeeeee-0000-0000-0000-000000000003' or st <> 'lobby' then
    raise exception 'check 16: after host leave host % status %', h, st;
  end if;
  select count(*) into n from public.room_players where room_id = '11111111-0000-0000-0000-000000000004';
  if n <> 2 then raise exception 'check 16: expected 2 rows after host leave, got %', n; end if;

  -- A non-host leave keeps the host.
  r := public.leave_lobby('11111111-0000-0000-0000-000000000004', 'eeeeeeee-0000-0000-0000-000000000002', now());
  if r <> 'ok' then raise exception 'check 16: non-host leave returned %', r; end if;
  select host_id into h from public.rooms where id = '11111111-0000-0000-0000-000000000004';
  if h <> 'eeeeeeee-0000-0000-0000-000000000003' then raise exception 'check 16: non-host leave moved host to %', h; end if;

  -- The last leave finishes the room.
  r := public.leave_lobby('11111111-0000-0000-0000-000000000004', 'eeeeeeee-0000-0000-0000-000000000003', now());
  if r <> 'ok' then raise exception 'check 16: last leave returned %', r; end if;
  select status into st from public.rooms where id = '11111111-0000-0000-0000-000000000004';
  if st <> 'finished' then raise exception 'check 16: last leave left status %', st; end if;
  select count(*) into n from public.room_players where room_id = '11111111-0000-0000-0000-000000000004';
  if n <> 0 then raise exception 'check 16: rows remain after the last leave'; end if;
  r := public.leave_lobby('11111111-0000-0000-0000-000000000004', 'eeeeeeee-0000-0000-0000-000000000003', now());
  if r <> 'wrong-status' then raise exception 'check 16: leave from a finished room returned %', r; end if;

  -- Host E3 (seat 2) leaves R5 where nobody else is connected: the order wraps to seat 0 (E1).
  r := public.leave_lobby('11111111-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000003', now());
  if r <> 'ok' then raise exception 'check 16: wrap leave returned %', r; end if;
  select host_id into h from public.rooms where id = '11111111-0000-0000-0000-000000000005';
  if h <> 'eeeeeeee-0000-0000-0000-000000000001' then raise exception 'check 16: wrap passed host to %', h; end if;

  -- R1 is not lobby (finished by check 7): wrong-status, and A keeps the row.
  r := public.leave_lobby('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', now());
  if r <> 'wrong-status' then raise exception 'check 16: leave from a playing room returned %', r; end if;
  select count(*) into n from public.room_players
    where room_id = '11111111-0000-0000-0000-000000000001' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'check 16: wrong-status deleted the row'; end if;
end $$;

-- 17 leave_lobby and count_live_rooms are service role only; the trigger function is not callable -------

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.leave_lobby(uuid, uuid, timestamptz)', 'execute') then
      raise exception 'check 17: % may execute leave_lobby', r;
    end if;
    if has_function_privilege(r, 'public.count_live_rooms(uuid)', 'execute') then
      raise exception 'check 17: % may execute count_live_rooms', r;
    end if;
    if has_function_privilege(r, 'private.room_players_require_lobby()', 'execute') then
      raise exception 'check 17: % may execute room_players_require_lobby', r;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.leave_lobby(uuid, uuid, timestamptz)', 'execute') then
    raise exception 'check 17: service_role may not execute leave_lobby';
  end if;
  if not has_function_privilege('service_role', 'public.count_live_rooms(uuid)', 'execute') then
    raise exception 'check 17: service_role may not execute count_live_rooms';
  end if;
end $$;

-- 18 the trigger refuses a new row in a playing or finished room, also for the service role -------------

set local role service_role;
do $$
declare n int;
begin
  begin
    insert into public.room_players (room_id, user_id, name, seat)
      values ('11111111-0000-0000-0000-000000000001', gen_random_uuid(), 'Late', 4);
    raise exception 'check 18: insert into a playing room was accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'room-not-lobby' then raise; end if;
  end;
  -- Same user as an existing row: the trigger fires before the primary key check.
  begin
    insert into public.room_players (room_id, user_id, name, seat)
      values ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Again', 5);
    raise exception 'check 18: duplicate insert into a playing room was accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'room-not-lobby' then raise; end if;
  end;
  begin
    insert into public.room_players (room_id, user_id, name, seat)
      values ('11111111-0000-0000-0000-000000000003', gen_random_uuid(), 'Late', 0);
    raise exception 'check 18: insert into a finished room was accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'room-not-lobby' then raise; end if;
  end;
  -- A lobby room still takes new rows.
  insert into public.room_players (room_id, user_id, name, seat)
    values ('11111111-0000-0000-0000-000000000005', gen_random_uuid(), 'New', 3);
  select count(*) into n from public.room_players where room_id = '11111111-0000-0000-0000-000000000005' and name = 'New';
  if n <> 1 then raise exception 'check 18: lobby insert missing'; end if;
end $$;
reset role;

-- 19 count_live_rooms counts rooms not finished where the user's row is not left -----------------------

do $$
declare n int;
begin
  -- A: R1 (playing) and R2 (playing since check 11). D has left both. C is in none.
  n := public.count_live_rooms('aaaaaaaa-0000-0000-0000-000000000001');
  if n <> 1 then raise exception 'check 19: A has % live rooms, expected 1 (R1 is finished by check 7)', n; end if;
  n := public.count_live_rooms('aaaaaaaa-0000-0000-0000-000000000004');
  if n <> 0 then raise exception 'check 19: D has % live rooms, expected 0', n; end if;
  n := public.count_live_rooms('aaaaaaaa-0000-0000-0000-000000000003');
  if n <> 0 then raise exception 'check 19: C has % live rooms, expected 0', n; end if;
  -- E1 is in R5 (lobby) only; R4 is finished and E1's row there is gone.
  n := public.count_live_rooms('eeeeeeee-0000-0000-0000-000000000001');
  if n <> 1 then raise exception 'check 19: E1 has % live rooms, expected 1', n; end if;
end $$;

-- 20 rooms and room_players stream through realtime ----------------------------------------------------

do $$
declare n int;
begin
  select count(*) into n from pg_publication_tables
  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('rooms', 'room_players');
  if n <> 2 then raise exception 'check 20: expected rooms and room_players in supabase_realtime, found %', n; end if;
end $$;

select 'all backend checks passed' as result;

rollback;
