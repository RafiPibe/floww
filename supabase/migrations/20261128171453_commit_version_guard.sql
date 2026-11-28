-- Two hardening fixes found in review of the backend migration.
--
-- 1. Supabase default privileges grant usage, select and update on new sequences to anon and authenticated.
-- Clients never insert into game_log, so they have no use for its identity sequence, and update would let
-- them call setval on it. Take it back. The service role keeps its grants.
--
-- 2. commit_game now raises when the new state's version is not greater than p_expected. The engine always
-- returns version + 1, so this only fires on a caller bug, and it stops a bad commit from moving the stored
-- version backwards or leaving it unchanged, which would let two writers both pass the version check.
-- The rest of the function is unchanged. create or replace keeps the existing grants.

revoke all on sequence public.game_log_id_seq from public, anon, authenticated;

create or replace function public.commit_game(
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

  if v_version <= p_expected then
    raise exception 'commit_game: new version % is not greater than expected version %', v_version, p_expected;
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

-- Restated so the privileges do not depend on create or replace keeping them.
revoke all on function public.commit_game(uuid, integer, jsonb, jsonb, jsonb, text, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.commit_game(uuid, integer, jsonb, jsonb, jsonb, text, uuid, uuid)
  to service_role;
