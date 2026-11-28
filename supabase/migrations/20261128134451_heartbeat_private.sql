-- Security advisor 0029 flags a SECURITY DEFINER function that signed-in users can call through the Data
-- API. heartbeat must stay callable by clients and must write room_players, which has no client update
-- policy, so the privileged part moves to the private schema (not exposed by the Data API) and the public
-- RPC becomes a SECURITY INVOKER wrapper. Behaviour is unchanged: only the caller's own row that is not
-- left gets last_seen = now(), and only authenticated may call it.

create function private.heartbeat(p_room uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.room_players
  set last_seen = now()
  where room_id = p_room and user_id = (select auth.uid()) and left_at is null;
$$;

revoke all on function private.heartbeat(uuid) from public, anon, authenticated, service_role;
grant execute on function private.heartbeat(uuid) to authenticated;

create or replace function public.heartbeat(p_room uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  select private.heartbeat(p_room);
$$;

revoke all on function public.heartbeat(uuid) from public, anon, authenticated, service_role;
grant execute on function public.heartbeat(uuid) to authenticated;
