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
`server-error`. Also `unauthorized` and `method-not-allowed` from the HTTP layer.

Engine errors (from `play-move`): `game-over`, `not-your-turn`, `card-not-in-hand`, `must-answer-prompt`,
`prompt-not-found`, `invalid-choice`, `plays-remaining`, `no-plays-left`, `rule-not-in-play`,
`once-per-turn-used`, `must-play-random`, `player-removed`, `wrong-phase`.

## The eight functions

All room ids are UUIDs. `version` is the game version number.

| Function | POST body | Success `data` |
| --- | --- | --- |
| `create-room` | `{ name: string, turnTimerMs?: null \| 60000 \| 120000 }` | `{ roomId, code, seat: 0 }` |
| `join-room` | `{ code: string, name: string }` | `{ roomId, seat }` |
| `start-game` | `{ roomId }` (host only, room in `lobby`) | `{ gameId, version }` |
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
- `rematch` can also be called by any member when the host has left. It needs 2 to 6 players still in the room.
- `join-room` for a player already in the room is idempotent and returns the existing seat.

## What clients read

Clients never write tables. They read four tables through RLS, as the `authenticated` role:

- `rooms` (members only)
- `room_players` (members only)
- `player_views` (a player sees only their own row: `game_id, user_id, view, version`)
- `game_log` (`id, game_id, seq, for_user, text, created_at`; public rows have `for_user` null, private rows
  are visible only to that user)

`games` has RLS on and no policies, so clients cannot read it. It holds the full state including the
deck and every hand. The advisor reports this as an INFO item and it is intended.

### Realtime

`player_views` and `game_log` are in the `supabase_realtime` publication. Subscribe to postgres changes on
those two tables filtered by game id. `player_views.version` rises with every commit, so a client can drop
out of order events. On reconnect, re-select both tables.

### Heartbeat

`public.heartbeat(p_room uuid)` is an RPC that `authenticated` may call. Call it every 20 seconds while a
room is open (`supabase.rpc('heartbeat', { p_room: roomId })`). It updates `room_players.last_seen`, which
the server uses to hand over the host role and to allow `remove-player`.

## Redeploying

The MCP deploy tool takes inline files only, so each function is bundled into one self-contained file.

1. From the repo root run `bash scripts/bundle-functions.sh`. It runs esbuild and writes
   `dist/functions/<name>/index.js` for each function (`dist` is git-ignored).
2. Deploy each bundle with the Supabase MCP `deploy_edge_function`: entrypoint `index.js`, `verify_jwt` false,
   one file named `index.js` holding the bundle. Or use the CLI with an access token:
   `supabase functions deploy --project-ref qwkosdxnppljktjxxpfl --no-verify-jwt`. The CLI reads
   `supabase/config.toml` and bundles itself, so step 1 is not needed for it.

Every function must keep `verify_jwt = false`, both in `supabase/config.toml` and when deployed.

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

## Advisor results (2026-11-28)

Security: one INFO, `rls_enabled_no_policy` on `public.games`. Intended: `games` holds hidden state and
must be unreadable by clients; only the functions (service role) touch it.

Performance: two INFO items, unused indexes `games_room_id_idx` and `rooms_current_game_id_idx`. They are
unused only because there is no traffic yet. They back foreign keys, so keep them.
