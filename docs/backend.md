# Floww backend

The backend is one Supabase project on the free plan. There is no server of our own. Clients talk to
Postgres (read only, through RLS), to Realtime, and to eight Edge Functions that own every write.

- Project name: floww
- Project ref: `qwkosdxnppljktjxxpfl` (region ap-southeast-2)
- Project URL: `https://qwkosdxnppljktjxxpfl.supabase.co`
- Functions base URL: `https://qwkosdxnppljktjxxpfl.supabase.co/functions/v1/`
- Publishable key: `sb_publishable_W2vGXzb33zrbITWtevgaQw_RRhh1Vil`

The publishable key is public by design and is safe to ship in client code. It is not the secret key.
The service role (secret) key is never written down anywhere. The functions read it from their own
environment (`SUPABASE_URL` and `SUPABASE_SECRET_KEYS`, a JSON object with a `default` entry).

## Manual setup: anonymous sign-ins

Players sign in anonymously, so the project must allow it. This is off by default and there is no MCP
tool or SQL route for it (auth settings live in the Auth service, not in the database), so it is a
manual step:

1. Open the Supabase Dashboard and select the floww project.
2. Go to Authentication, then Sign In / Providers.
3. Turn on "Allow anonymous sign-ins" and save.

Until this is done, `signInAnonymously()` fails and no function can be called. The Dashboard path comes
from the docs page [Anonymous Sign-Ins](https://supabase.com/docs/guides/auth/auth-anonymous), which links
to the providers page of the dashboard. The docs recommend enabling CAPTCHA to prevent abuse. Anonymous
users are never cleaned up automatically; the same page gives a SQL statement that deletes anonymous
users older than 30 days.

Optional, manual: turn on CAPTCHA protection for sign-ins (Dashboard, Authentication, Attack Protection)
to slow down scripted sign-ups. The backend's own guard is small: a user may be a member (row not left) of
at most 3 rooms that are not finished, and `create-room` or `join-room` (for a new member) beyond that
returns `too-many-rooms`. Two creates at the same instant can both pass the check; that is accepted.

## Calling a function

Every function is `POST` with a JSON body and these headers:

- `Authorization: Bearer <the player's access token>` (from `supabase.auth.signInAnonymously()`)
- `Content-Type: application/json`

`verify_jwt` is false on all eight functions. The platform JWT check does not accept the new publishable
and secret API keys, so each function verifies the bearer token itself (`auth.getUser`) before doing
anything. A missing or invalid token gives 401.

With supabase-js, `supabase.functions.invoke('create-room', { body })` sends the right headers.

### Response envelope

Success: `{ "ok": true, "data": ... }`. Failure: `{ "ok": false, "error": "<code>" }`.

| Status | Meaning |
| --- | --- |
| 200 | `ok: true` |
| 400 | any other error code, including `bad-request` for malformed JSON or fields |
| 401 | `unauthorized`, token missing or invalid |
| 405 | `method-not-allowed`, anything except POST (OPTIONS returns 204 for CORS) |
| 409 | `stale-version`, someone else moved first; reload state and retry |
| 500 | `server-error`, unexpected failure |

### Error codes

Server errors: `bad-request`, `not-found`, `not-a-member`, `not-host`, `room-full`, `name-taken`,
`bad-name`, `wrong-status`, `not-enough-players`, `stale-version`, `not-gone`, `too-early`,
`too-many-rooms`, `server-error`.

- `too-many-rooms`: `create-room`, or `join-room` for a room the user is not in yet, when the user is
  already in 3 rooms that are not finished. Leave one first.
- `wrong-status` from `join-room` also covers a game that started while the join was in flight.
- The HTTP layer adds `unauthorized` (401) and `method-not-allowed` (405).

Engine errors (from `play-move`): `game-over`, `not-your-turn`, `card-not-in-hand`, `must-answer-prompt`,
`prompt-not-found`, `invalid-choice`, `plays-remaining`, `no-plays-left`, `rule-not-in-play`,
`once-per-turn-used`, `must-play-random`, `player-removed`, `wrong-phase`.

## The eight functions

All room ids are UUIDs. `version` is the game version number.

| Function | POST body | Success `data` |
| --- | --- | --- |
| `create-room` | `{ name: string, turnTimerMs?: null \| 60000 \| 120000 }` | `{ roomId, code, seat: 0 }` |
| `join-room` | `{ code: string, name: string }` | `{ roomId, seat }` |
| `start-game` | `{ roomId, turnTimerMs?: null \| 60000 \| 120000, creepers?: boolean }` (host, room in `lobby`) | `{ gameId, version }` |
| `play-move` | `{ roomId, expectedVersion: int, move }` | `{ version }` |
| `claim-timeout` | `{ roomId }` | `{ version }` |
| `leave-room` | `{ roomId }` | `{ left: true }` |
| `remove-player` | `{ roomId, target: userId }` | `{ version }` |
| `rematch` | `{ roomId }` (host, room `finished`) | `{ gameId, version }` |

Notes:

- `move` is one of `{type:'play', card}`, `{type:'play-random'}`, `{type:'answer', promptId, choice: string[]}`,
  `{type:'use', rule:'barter'|'wandering-bard'|'fortune-teller'}`, `{type:'end-turn'}`.
- `play-move` returns `stale-version` (409) when `expectedVersion` is not the stored version.
- `claim-timeout` returns `too-early` until a turn or prompt deadline has passed.
- `remove-player` only works on a player who has been silent for over 10 minutes (`not-gone` otherwise) and
  needs the caller to have sent a heartbeat in the last 45 seconds.
- `start-game` takes an optional `turnTimerMs`. It is the only way to change the timer after the room was
  created; when given it replaces the room's setting, and when left out the room's setting is used.
- `start-game` takes an optional `creepers`. `false` plays without Creepers: the deck leaves out the Creepers,
  Slay the Dragon, Holy Water and Pass the Plague. It is stored in the room settings, so `rematch` keeps it.
  When left out the room's setting is used, and a room with no setting plays without Creepers (off is the
  default).
- `start-game` and `rematch` are for the host. When the host's row has left, is missing, or has not sent a
  heartbeat for over 45 seconds, the player the host role would pass to (the next connected seat after the
  host, wrapping; failing that, the next seat) may call them instead and becomes host. Anyone else gets
  `not-host`. `rematch` needs 2 to 8 players still in the room.
- `leave-room` in the lobby deletes the caller's row in one transaction with the host hand-over. If the game
  starts at the same moment, the leave is applied to the new game instead (the player is removed from it).
- `remove-player` also accepts, with no 10 minute wait, a target the game still lists as active whose room
  row has left or is missing. Two players removing the same target at once both get `ok`.
- `join-room` for a player already in the room is idempotent and returns the existing seat.

## What clients read

Clients never write tables. They read four tables through RLS, as the `authenticated` role:

- `rooms` (members only)
- `room_players` (members only)
- `player_views` (a player sees only their own row: `game_id, user_id, view, version`)
- `game_log` (`id, game_id, seq, for_user, text, created_at`; public rows have `for_user` null, private rows
  are visible only to that user)

The `view` JSON is the engine's `PlayerView` (`supabase/functions/_shared/rules/types.ts`). Timer fields:
`turn.deadline` (epoch ms, null while paused or with no timer), `turn.pausedRemainingMs` (the frozen time left
while paused), `myPrompts[].deadline` (my own prompts), and `waitingDeadline`: the earliest deadline among
all open prompts of all players, null when none has one. Every member sees `waitingDeadline`, so any client
can call `claim-timeout` when an off-turn prompt's owner is gone.

`games` has RLS on and no policies, so clients cannot read it. It holds the full state including the
deck and every hand. The advisor reports this as an INFO item and it is intended.

### Realtime

Four tables are in the `supabase_realtime` publication: `rooms`, `room_players`, `player_views` and
`game_log`. Realtime applies the same select policies, so a client only gets rows it could select.

- Lobby: subscribe to `rooms` filtered by `id=eq.<roomId>` and `room_players` filtered by
  `room_id=eq.<roomId>`. INSERT and UPDATE events carry the whole row. DELETE events (a player leaving the
  lobby) carry only the primary key, `room_id` and `user_id`, because the tables keep the default replica
  identity. Realtime does not apply RLS or column filters to DELETE events unless the replica identity is
  `full`, so a client may receive DELETE events for other rooms. They reveal only those two ids (room ids
  are not join codes). Clients must drop DELETE events whose `room_id` is not their own room.
- Game: subscribe to `player_views` and `game_log` filtered by game id. `player_views.version` rises with
  every commit, so a client can drop out of order events.
- On reconnect, re-select every table you listen to.

### Finding the current room after a reload

Select the caller's `room_players` rows with `user_id = <me>` and `left_at is null`, joined to `rooms`
where `status <> 'finished'`; if there are several, the one with the latest `rooms.created_at` wins. With
supabase-js:

```js
const { data } = await supabase
  .from('room_players')
  .select('room_id, seat, rooms!inner(id, code, status, host_id, current_game_id, created_at)')
  .eq('user_id', me)
  .is('left_at', null)
  .neq('rooms.status', 'finished');
const current = data?.sort((a, b) => b.rooms.created_at.localeCompare(a.rooms.created_at))[0];
```

### Heartbeat

`public.heartbeat(p_room uuid)` is an RPC that `authenticated` may call. Call it every 20 seconds while a
room is open (`supabase.rpc('heartbeat', { p_room: roomId })`). It updates `room_players.last_seen`, which
the server uses to hand over the host role and to allow `remove-player`.

The online dot next to a name should come from Realtime Presence on the room channel (each client tracks
itself on `room:<roomId>`), which reacts within seconds. `last_seen` is coarse (one write every 20
seconds) and should drive only the Remove button: show it for a player whose `last_seen` is more than
10 minutes old.

## Redeploying

Primary route, the Supabase CLI with an access token (`SUPABASE_ACCESS_TOKEN` or `npx supabase login`),
from the repo root:

```
npx supabase functions deploy --project-ref qwkosdxnppljktjxxpfl --use-api
```

It deploys every function under `supabase/functions`, reads `verify_jwt = false` for each from
`supabase/config.toml`, and bundles on the server (`--use-api`), so no Docker is needed.

Fallback, when the CLI is not available: run `bash scripts/bundle-functions.sh`, which writes
`dist/functions/<name>/index.js` with esbuild (`dist` is git-ignored), and deploy each bundle with the
Supabase MCP `deploy_edge_function`: entrypoint `index.js`, `verify_jwt` false, one file named `index.js`
holding the bundle.

Every function must keep `verify_jwt = false`, both in `supabase/config.toml` and when deployed. Apply
database migrations before deploying functions that depend on them.

## Free plan limits

Figures are from the Supabase docs on the date this was written (2026-11-28). They change, so recheck the
linked pages before relying on them.

| Area | Free plan limit | Source |
| --- | --- | --- |
| Edge Function invocations | 500,000 per month | [Edge Functions pricing](https://supabase.com/docs/guides/functions/pricing) |
| Realtime concurrent connections | 200 | [Realtime limits](https://supabase.com/docs/guides/realtime/limits) |
| Realtime messages per second | 100 | [Realtime limits](https://supabase.com/docs/guides/realtime/limits) |
| Realtime channel joins per second | 100 | [Realtime limits](https://supabase.com/docs/guides/realtime/limits) |
| Database size | 500 MB per project | [About billing](https://supabase.com/docs/guides/platform/billing-on-supabase) |
| Egress | 5 GB uncached plus 5 GB cached per month, summed over database, auth, functions and realtime | [Manage egress usage](https://supabase.com/docs/guides/platform/manage-your-usage/egress) |
| Monthly active users | 50,000 | [About billing](https://supabase.com/docs/guides/platform/billing-on-supabase) |
| Anonymous sign-ins | 30 per hour per IP address (adjustable in Dashboard, Authentication, Rate Limits) | [Anonymous Sign-Ins](https://supabase.com/docs/guides/auth/auth-anonymous) |
| Token refresh | 1800 per hour per IP address | [Production checklist](https://supabase.com/docs/guides/deployment/going-into-prod) |
| Function to function calls | 5,000 per minute per request chain (we make none) | [Nested calls](https://supabase.com/docs/guides/functions/recursive-functions) |
| Database backups | not available for download on Free | [Backups](https://supabase.com/docs/guides/platform/backups) |

What this means for Floww: the 30 per hour anonymous sign-in limit is per IP, so many players behind one
network (a school, an event) can hit it. Each move is one invocation, so 500,000 a month is roughly 16,000
moves a day. Realtime caps a lobby-heavy day at 200 open sockets at once.

## Inactivity pause

The free plan pauses a project that sees too little database activity over 7 days. Supabase emails a
warning about a week before. Source: [Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

To restore a paused project: open the Dashboard, select the organisation, select the floww project, click
Resume project (labelled Restore on some screens) and confirm. This works for up to 90 days after the pause.
Opening the project in the Dashboard, or a handful of requests a day, counts as activity. Do not pause,
restore or delete any other project in the account while doing this.

## Advisor results (2026-11-29)

Security:

- INFO `rls_enabled_no_policy` on `public.games`. Intended: `games` holds hidden state and must be
  unreadable by clients; only the functions (service role) touch it.
- WARN `auth_allow_anonymous_sign_ins` on `rooms`, `room_players`, `player_views` and `game_log`. Intended:
  every player is an anonymous user, and each policy still limits rows to the caller's own rooms or views.
- WARN `auth_leaked_password_protection`. Not relevant: players never set a password.

Performance: INFO items for unused indexes (`games_room_id_idx`, `rooms_current_game_id_idx`, and
`room_players_user_id_idx` once added). They are unused only because there is little traffic. They back
foreign keys or the per-user room count, so keep them.
