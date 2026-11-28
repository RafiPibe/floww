# Floww Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Supabase backend (milestone 2): database, row level security, realtime, and the Edge Functions that let 2 to 6 players run a full Floww game online, with the rules engine as the only referee.

**Architecture:** All game and lobby logic lives in plain TypeScript handlers in `supabase/functions/_shared/server/`. Each handler takes a `Store` (database access), the caller's user id, the request body, `now`, and a random source, and returns a JSON-safe result. Unit tests run the handlers against an in-memory `MemoryStore` in Vitest. A `PostgresStore` implements the same interface with supabase-js and Postgres functions, so every game write (state, views, log rows, room status) happens in one transaction with a version check. Each Edge Function is a thin Deno entry point: CORS, auth, JSON parsing, then one handler call.

**Tech Stack:** Supabase (Postgres 17, RLS, Realtime, anonymous auth, Edge Functions on Deno), `npm:@supabase/supabase-js@2`, TypeScript, Vitest.

**Spec:** `docs/design.md`, section 8 (8.1 to 8.6). The rules engine public API is `supabase/functions/_shared/rules/index.ts`.

## Global Constraints

- Supabase project: name `floww`, region `ap-southeast-2`, free plan. Do not change, pause, restore, or delete the projects "Singleplayer DnD" and "DeadlockPatches".
- Cost: $0. Use only free-plan features.
- The rules engine is the only authority on game rules. Server code never edits `GameState` by hand. It calls `createGame`, `applyMove`, `resolveTimeout`, `removePlayer`, `toPlayerView`, `privateLog`, `publicLog` from `../rules/index.ts` only.
- Engine `PlayerId` = the Supabase auth user id (uuid string).
- Seeds: `crypto.getRandomValues(new Uint32Array(4))`, converted to a 4-number array. Handlers receive seeds through the injected random source, never from `Math.random`.
- Tables (spec 8.2): `rooms`, `room_players`, `games`, `player_views`, `game_log`. RLS enabled on all. Clients never write tables. `games` is readable by the service role only.
- Edge Functions, exact names: `create-room`, `join-room`, `start-game`, `play-move`, `claim-timeout`, `leave-room`, `remove-player`, `rematch`.
- Room code: 5 letters from `ABCDEFGHJKLMNPQRSTUVWXYZ` (no I, no O). Unique among rooms that are not `finished`.
- Players: 2 to 6 (`MIN_PLAYERS`, `MAX_PLAYERS` from the engine). Display name: trimmed, 1 to 20 characters, unique in the room ignoring case.
- Turn timer values: `TURN_TIMER_OPTIONS` from the engine (null, 60000, 120000). Default null.
- Gone: a player is "connected" when `last_seen` is at most 45000 ms old. A player can be removed by another player when `last_seen` is more than 600000 ms (10 minutes) old.
- Version: every game write sets `games.version = state.version`, and only succeeds when the stored version equals the version that was read. A client move carries `expectedVersion`; a mismatch returns `stale-version`.
- Responses: HTTP 200 with `{ ok: true, ... }`; HTTP 400 with `{ ok: false, error }` for rule and lobby errors; 401 for no or bad auth; 409 for `stale-version`; 500 with `{ ok: false, error: 'server-error' }` and no details otherwise.
- No secrets in git. The service role key is read from the function environment only. `docs/backend.md` may hold the project URL and the publishable (anon) key, which are public by design.
- Edge Function code imports the engine and server modules with relative paths and the `.ts` extension, and supabase-js with `npm:@supabase/supabase-js@2`. Server handler modules (`_shared/server/*.ts`, except `postgresStore.ts` and `http.ts`) import nothing from npm or Deno, so Vitest and `tsc` can check them.
- Commits: the repository owner is the only author. No `Co-Authored-By`, `Claude-Session`, or other attribution lines in any commit message. Do not change git config.
- Docs and comments: plain prose, no em dashes.

## Review Focus

1. **Two moves at the same version:** two players act on version 7 at once. Exactly one commit succeeds; the other gets `stale-version` and nothing is half-written (no views or log rows from the losing move). Test in Task 3 (MemoryStore) and Task 5 (SQL `commit_game`).
2. **A caller who is not in the room** calls any function with a valid room id: every handler returns `not-a-member` and changes nothing; RLS gives them no rows. Tests in Tasks 2, 3, 4, and 5.
3. **Rejoin after reload:** a player who is already in the room calls `join-room` again (same user id), in the lobby or during a game. It returns their seat and does not add a second row or change their name. Test in Task 2.
4. **The host leaves or is removed** (in the lobby and in a game): host passes to the next connected player in seat order, else the next remaining player in seat order. When the last player leaves a lobby, the room becomes `finished`. Tests in Tasks 2 and 4.
5. **Log rows across commits:** each commit inserts only log entries newer than the last stored `seq`. Private entries create one row for the owner with the private text and one public row; nobody else can read the owner's row. No duplicate `(game_id, seq, for_user)` rows. Tests in Task 3 (rows built) and Task 5 (RLS).

---

## File Structure

```
supabase/
  config.toml                         function settings (verify_jwt) and project ref
  migrations/20261128000000_backend.sql   tables, RLS, realtime, Postgres functions
  functions/
    _shared/server/
      types.ts          Store interface, row types, HandlerResult, ServerError codes
      codes.ts          room code generator, name check, constants
      memoryStore.ts    in-memory Store used by tests (no npm, no Deno)
      lobby.ts          createRoom, joinRoom, leaveRoom (lobby part), passHost
      game.ts           startGame, playMove, claimTimeout, buildCommit
      membership.ts     removeGonePlayer, leaveGame, rematch, heartbeat rules
      http.ts           Deno: CORS, auth user from JWT, JSON body, result to Response
      postgresStore.ts  Deno: Store on supabase-js (service role) and Postgres functions
    create-room/index.ts  join-room/index.ts  start-game/index.ts  play-move/index.ts
    claim-timeout/index.ts  leave-room/index.ts  remove-player/index.ts  rematch/index.ts
tests/
  server/*.test.ts      Vitest, MemoryStore
  sql/backend_test.sql  SQL assertions for RLS and Postgres functions, run on the project
  smoke/smoke.mjs       end-to-end run against the deployed project
docs/backend.md         project URL, publishable key, functions, how to deploy, free-plan limits
```

---

### Task 1: Server types, Store interface, MemoryStore, codes

**Files:**
- Create: `supabase/functions/_shared/server/types.ts`, `codes.ts`, `memoryStore.ts`
- Modify: `tsconfig.json` (include `supabase/functions/_shared/server/**/*.ts` except `http.ts` and `postgresStore.ts`)
- Test: `tests/server/codes.test.ts`, `tests/server/memoryStore.test.ts`

**Interfaces:**
- Consumes: engine types from `../rules/index.ts`.
- Produces (`types.ts`):
  - `RoomStatus = 'lobby' | 'playing' | 'finished'`.
  - `RoomRow { id: string; code: string; hostId: string; status: RoomStatus; settings: { turnTimerMs: number | null }; currentGameId: string | null; createdAt: number }`.
  - `RoomPlayerRow { roomId: string; userId: string; name: string; seat: number; lastSeen: number; left: boolean }`.
  - `GameRow { id: string; roomId: string; state: GameState; version: number }`.
  - `LogRow { seq: number; forUser: string | null; text: string }`.
  - `GameCommit { gameId: string; expectedVersion: number; state: GameState; views: Array<{ userId: string; view: PlayerView }>; log: LogRow[]; roomStatus?: RoomStatus; hostId?: string }`.
  - `interface Store` (all async): `getRoom(id)`, `getRoomByCode(code)`, `insertRoom(row)` (throws `code-taken` on a live duplicate code), `updateRoom(id, patch)`, `listPlayers(roomId)` (seat order), `insertPlayer(row)` (throws `seat-taken` or `name-taken`), `updatePlayer(roomId, userId, patch)`, `deletePlayer(roomId, userId)`, `getGame(id)`, `createGame(row, views, log)`, `commitGame(commit)` (returns `'ok' | 'stale-version'`, all or nothing), `lastLogSeq(gameId)`.
  - `ServerError` codes: `'bad-request' | 'not-found' | 'not-a-member' | 'not-host' | 'room-full' | 'name-taken' | 'bad-name' | 'wrong-status' | 'not-enough-players' | 'stale-version' | 'not-gone' | 'too-early' | EngineError`.
  - `HandlerResult<T> = { ok: true; data: T } | { ok: false; error: ServerError }`.
  - `Deps { store: Store; now: number; random: { seed(): RngState; uuid(): string; letters(n: number): string } }`.
- Produces (`codes.ts`): `CODE_ALPHABET`, `CODE_LENGTH = 5`, `CONNECTED_MS = 45000`, `GONE_MS = 600000`, `NAME_MAX = 20`, `normaliseName(raw: unknown): string | null` (trim, 1 to 20 chars, else null), `sameName(a, b): boolean` (case-insensitive).
- Produces (`memoryStore.ts`): `class MemoryStore implements Store`, plus test hooks `failNextCommit()` and a `snapshot()` that returns deep copies of all rows.

- [ ] **Step 1: Write the failing tests.**

```ts
test('normaliseName trims and bounds', () => {
  expect(normaliseName('  Ana ')).toBe('Ana');
  expect(normaliseName('')).toBeNull();
  expect(normaliseName('x'.repeat(21))).toBeNull();
  expect(normaliseName(42)).toBeNull();
});
test('code alphabet has no I or O and 24 letters', () => {
  expect(CODE_ALPHABET).toHaveLength(24);
  expect(CODE_ALPHABET).not.toMatch(/[IO]/);
});
test('MemoryStore.commitGame is all or nothing on version mismatch', async () => {
  /* create a game at version 3; commit with expectedVersion 2 -> 'stale-version';
     snapshot unchanged (state, views, log) */
});
test('MemoryStore.insertRoom rejects a duplicate live code', async () => {});
test('MemoryStore.insertPlayer rejects a duplicate seat or a name differing only by case', async () => {});
test('MemoryStore returns copies, not live references', async () => {});
```

- [ ] **Step 2: Run** `npx vitest run tests/server`. Expected: FAIL.
- [ ] **Step 3: Implement** the three files.
- [ ] **Step 4: Run** `npx vitest run tests/server && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): store interface, memory store, codes`.

---

### Task 2: Lobby handlers

**Files:**
- Create: `supabase/functions/_shared/server/lobby.ts`
- Test: `tests/server/lobby.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `createRoom(d: Deps, user: string, body: { name: unknown; turnTimerMs?: unknown }): Promise<HandlerResult<{ roomId: string; code: string; seat: 0 }>>`. Validates name and timer (must be in `TURN_TIMER_OPTIONS`, default null). Generates a code with `d.random.letters(5)`; on `code-taken` retries up to 5 times, then `server-error` is thrown. Inserts room (status `lobby`, host = user) and the player at seat 0 with `lastSeen = now`.
  - `joinRoom(d, user, body: { code: unknown; name: unknown }): Promise<HandlerResult<{ roomId: string; seat: number }>>`. Code is matched upper-case. Unknown or finished room: `not-found`. Already a member (not `left`): returns the existing seat, changes nothing else (any status). Status `playing`: `wrong-status` for a new user. 6 players: `room-full`. Name clash: `name-taken`. New seat = the lowest free seat number.
  - `leaveLobby(d, user, roomId)`: lobby only; deletes the row; if the user was host, `passHost`; if no players remain, status `finished`.
  - `passHost(players: RoomPlayerRow[], leavingId: string, now: number): string | null`: next player after the leaving player in seat order (wrapping) who is not `left` and is connected; else the next one who is not `left`; else null.

- [ ] **Step 1: Write the failing tests.**

```ts
test('create then join: seats 0 and 1, host is creator', async () => {});
test('join is case-insensitive on code and rejects a clashing name', async () => {});
test('rejoin by the same user returns the same seat and adds no row (lobby and playing)', async () => {});
test('seventh player gets room-full', async () => {});
test('new user cannot join a playing room; unknown code is not-found', async () => {});
test('bad name and bad timer are rejected with bad-name / bad-request', async () => {});
test('host leaves lobby: host passes to next connected player in seat order', async () => {});
test('passHost prefers connected players, falls back to any remaining, wraps around', () => {});
test('last player leaves: room finished', async () => {});
test('code collision retries with a new code', async () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run tests/server && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(server): lobby handlers`.

---

### Task 3: Game handlers and commits

**Files:**
- Create: `supabase/functions/_shared/server/game.ts`
- Test: `tests/server/game.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2; engine `createGame`, `applyMove`, `isMove`, `resolveTimeout`, `toPlayerView`, `privateLog`, `publicLog`.
- Produces:
  - `buildCommit(gameId: string, prev: GameState | null, next: GameState, players: RoomPlayerRow[], lastSeq: number): Omit<GameCommit, 'expectedVersion'>`. Views for every room player who is in `next.players` (removed players included, so they see the end). Log rows: for each entry in `next.log` with `seq > lastSeq`, one public row (`forUser: null`, public text) and, when the entry has `private`, one row for that player with the private text. When `next.ended` is set, `roomStatus: 'finished'`.
  - `startGame(d, user, body: { roomId: unknown; turnTimerMs?: unknown })`: host only (`not-host`), status `lobby` (`wrong-status`), 2 to 6 players not left (`not-enough-players`). Optional timer updates room settings. Players in seat order; names from rows. `createGame(players, { seed: d.random.seed(), turnTimerMs, now })`. Stores the game, views, log, sets room `playing` and `currentGameId`. Returns `{ gameId, version }`.
  - `playMove(d, user, body: { roomId: unknown; expectedVersion: unknown; move: unknown })`: member check; room `playing`; `isMove(move)` else `bad-request`; stored version must equal `expectedVersion` else `stale-version`; `applyMove(state, user, move, now)`; engine error passes through; commit with `expectedVersion`; a `stale-version` from the commit passes through. Also sets the caller's `lastSeen = now`. Returns `{ version }`.
  - `claimTimeout(d, user, body: { roomId: unknown })`: member check; `resolveTimeout(state, now)`; null gives `too-early`; else commit. Returns `{ version }`.
  - `memberOf(d, roomId, user): Promise<{ room; players; me } | null>` (not `left`).

- [ ] **Step 1: Write the failing tests.** Use a seeded `Deps.random` (fixed seeds and uuids) so games replay.

```ts
test('startGame: host only, needs 2 players, writes state, one view per player, room playing', async () => {});
test('views written never contain another player hand card ids or deck order', async () => {
  /* for each view, no id from other hands or the deck appears in JSON.stringify(view) */
});
test('playMove applies a legal move and bumps version; engine errors pass through', async () => {
  /* pick a move from legalMoves(state, turnPlayer) via the store snapshot */
});
test('playMove with an old expectedVersion gives stale-version and writes nothing', async () => {});
test('two moves at the same version: one ok, the other stale-version, no partial rows', async () => {
  /* store.failNextCommit or two concurrent calls on MemoryStore */
});
test('non-member calling playMove or claimTimeout gets not-a-member', async () => {});
test('malformed move gives bad-request', async () => {});
test('log rows: only new seqs; private entry gives public row and owner row', async () => {});
test('claimTimeout before any deadline gives too-early; after an off-turn deadline it commits', async () => {});
test('a winning move sets room finished', async () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run tests/server && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(server): start game, play move, timeouts`.

---

### Task 4: Leaving, removal, heartbeat, rematch

**Files:**
- Create: `supabase/functions/_shared/server/membership.ts`
- Test: `tests/server/membership.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3; engine `removePlayer`.
- Produces:
  - `leaveRoom(d, user, body: { roomId: unknown })`: lobby: `leaveLobby`. Playing: mark the row `left`, `removePlayer(state, user, now)`, commit, pass host if needed. Finished: mark `left`, pass host if needed.
  - `removeGonePlayer(d, user, body: { roomId: unknown; target: unknown })`: caller is a member and connected (`now - lastSeen <= CONNECTED_MS`, else `bad-request`), room `playing`, target is a member, not the caller, and `now - target.lastSeen > GONE_MS` (else `not-gone`). Then as for leaving (row `left`, `removePlayer`, commit, pass host). Updates the caller's `lastSeen`.
  - `rematch(d, user, body: { roomId: unknown })`: host only, room `finished` (`wrong-status`), 2 or more players not `left`. New game id, `createGame` with the same seat order and room timer, status `playing`, `currentGameId` updated.
  - Heartbeat is a Postgres function (Task 5), not a handler. `membership.ts` only defines `isConnected(row, now)` and `isGone(row, now)`.

- [ ] **Step 1: Write the failing tests.**

```ts
test('leave during game: player removed, cards to discard, version bumped, row left', async () => {});
test('current player leaves: turn passes', async () => {});
test('leave leaves 1 player: game ends not-enough-players, room finished', async () => {});
test('host leaves mid-game: host passes to next connected seat', async () => {});
test('removeGonePlayer: rejected when target seen 9 minutes ago, ok at 10 minutes and 1 ms', async () => {});
test('removeGonePlayer: caller must be connected and must not target self', async () => {});
test('rematch: host only, finished only, same seat order, new game, playing', async () => {});
test('rematch skips players who left; fewer than 2 gives not-enough-players', async () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npm test && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(server): leave, remove gone players, rematch`.

---

### Task 5: Database migration and SQL tests

**Files:**
- Create: `supabase/migrations/20261128000000_backend.sql`, `tests/sql/backend_test.sql`

**Interfaces:**
- Produces (SQL), matching the row types of Task 1 (snake_case columns):
  - `rooms(id uuid pk, code text, host_id uuid, status text check in ('lobby','playing','finished'), settings jsonb, current_game_id uuid null, created_at timestamptz)`, unique index on `code` where `status <> 'finished'`.
  - `room_players(room_id, user_id, name, seat smallint 0..5, last_seen timestamptz, left_at timestamptz null)`, pk `(room_id, user_id)`, unique `(room_id, seat)`, unique `(room_id, lower(name))`.
  - `games(id uuid pk, room_id, state jsonb, version int, updated_at)`.
  - `player_views(game_id, user_id, view jsonb, version int)`, pk `(game_id, user_id)`.
  - `game_log(game_id, seq int, for_user uuid null, text, created_at)`, unique `(game_id, seq, coalesce(for_user, '00000000-0000-0000-0000-000000000000'))`.
  - RLS on all five. Policies for role `authenticated` (select only): `rooms` and `room_players` and `game_log` (rows with `for_user is null or for_user = auth.uid()`) for room members; `player_views` where `user_id = auth.uid()`; `games`: no policy. No insert, update, or delete policies for clients.
  - `is_room_member(room uuid) returns boolean`, `security definer`, `set search_path = ''`, used by the policies (avoids recursive RLS on `room_players`).
  - `commit_game(p_game uuid, p_expected int, p_state jsonb, p_views jsonb, p_log jsonb, p_room_status text, p_host uuid) returns text`: one transaction; `update games ... where id = p_game and version = p_expected`; no row: return `'stale-version'` with nothing written; else upsert views, insert log rows, update room status and host when not null, return `'ok'`. Executable by `service_role` only.
  - `heartbeat(p_room uuid) returns void`: `security definer`, `set search_path = ''`; sets `last_seen = now()` on the caller's own row (`auth.uid()`); executable by `authenticated`.
  - `alter publication supabase_realtime add table player_views, game_log;`
  - Revoke default execute from `public` and `anon` on these functions.
- `tests/sql/backend_test.sql`: one `do $$ ... $$` block per check, run inside `begin; ... rollback;`, using `set local role authenticated` and `set local request.jwt.claims = '{"sub":"<uuid>","role":"authenticated"}'`. It raises an exception on any failed check, so a clean run means all pass.

- [ ] **Step 1: Write `backend_test.sql`** with these checks:

```sql
-- 1 member reads own room and players; non-member reads 0 rows
-- 2 player_views: user A reads only A's row; B's row invisible
-- 3 games: authenticated reads 0 rows
-- 4 game_log: public rows visible to members; A's private row visible to A only
-- 5 authenticated cannot insert/update/delete any table (expect insufficient_privilege or 0 rows)
-- 6 commit_game with a stale version returns 'stale-version' and writes no view or log row
-- 7 commit_game ok: version, views, log, room status updated together
-- 8 heartbeat updates only the caller's last_seen
-- 9 authenticated cannot execute commit_game
```

- [ ] **Step 2: Write the migration.**
- [ ] **Step 3: Check the SQL locally** for syntax with `npx -y pgsql-parser` or by careful review if no parser runs; the real run is in Task 7.
- [ ] **Step 4: Commit** `feat(db): tables, rls, realtime, commit and heartbeat functions`.

---

### Task 6: Postgres store, HTTP layer, Edge Functions

**Files:**
- Create: `supabase/functions/_shared/server/postgresStore.ts`, `http.ts`, the 8 `supabase/functions/<name>/index.ts`, `supabase/config.toml`
- Test: `npx -y deno check` on every entry point; `tests/server/http.test.ts` only if `http.ts` has pure helpers worth testing (optional).

**Interfaces:**
- Consumes: Tasks 1 to 5.
- Produces:
  - `PostgresStore implements Store`, built from a service role client (`createClient(SUPABASE_URL, service key)`). `commitGame` and game creation call the Postgres function `commit_game` (or an equivalent single-transaction function for creation added to the migration in this task if needed). Maps snake_case rows to Task 1 types and timestamps to epoch ms. Maps unique violations to `code-taken`, `seat-taken`, `name-taken`.
  - `http.ts`: `serve(handler: (d: Deps, user: string, body: unknown) => Promise<HandlerResult<unknown>>)`. Answers `OPTIONS` with CORS headers (`Access-Control-Allow-Origin: *`, headers `authorization, x-client-info, apikey, content-type`, method `POST`). Only `POST`. Reads the user from the `Authorization` bearer token with `supabase.auth.getUser(token)` (401 when missing or invalid; anonymous users are valid). Parses JSON (400 `bad-request`). Builds `Deps` with `now = Date.now()` and a random source on `crypto`. Maps results to the status codes in Global Constraints. Logs unexpected errors with `console.error` and returns 500 `server-error`.
  - Each entry point is 3 to 5 lines: import `serve` and one handler, call `serve`.
  - Environment variable names: check the current Supabase docs (`search_docs`) for the names provided to Edge Functions (URL, anon or publishable key, service role or secret key). Use the documented names; do not add custom secrets.
  - `config.toml`: `verify_jwt = true` for all 8 functions.

- [ ] **Step 1: Implement** the files.
- [ ] **Step 2: Run** `npx -y deno check supabase/functions/*/index.ts`. Expected: no errors.
- [ ] **Step 3: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 4: Commit** `feat(functions): postgres store, http layer, edge functions`.

---

### Task 7: Provision, migrate, deploy (controller task, uses Supabase MCP tools)

**Files:**
- Create: `docs/backend.md`

- [ ] **Step 1: Check free-plan limits** with `search_docs` (projects, Edge Function invocations, Realtime connections and messages, database size, anonymous sign-in rate limit). Write the current numbers in `docs/backend.md`.
- [ ] **Step 2: Create the project** `floww` in `ap-southeast-2` in the user's organization (confirm the cost is $0 with the cost tools first). Wait until it is healthy.
- [ ] **Step 3: Apply the migration** with `apply_migration`. Run `tests/sql/backend_test.sql` with `execute_sql`. Expected: no error. Run `get_advisors` (security and performance); fix any security finding in a new migration and commit it.
- [ ] **Step 4: Deploy** the 8 functions with `deploy_edge_function`, including the `_shared/rules` and `_shared/server` files each one imports. Check with `list_edge_functions`.
- [ ] **Step 5: Ask the user** to turn on anonymous sign-ins (Dashboard, Authentication, Sign In / Providers, "Allow anonymous sign-ins") if no tool can do it.
- [ ] **Step 6: Write `docs/backend.md`:** project URL, publishable key, the 8 functions with request and response shapes, error codes, how to redeploy, the free-plan limits, and the note that the project pauses after about 7 days without activity and how to restore it.
- [ ] **Step 7: Commit** `docs: backend setup`.

---

### Task 8: End-to-end smoke test

**Files:**
- Create: `tests/smoke/smoke.mjs` (Node, `@supabase/supabase-js` as a dev dependency). Reads `FLOWW_URL` and `FLOWW_ANON_KEY` from the environment. Not part of `npm test`; add script `"smoke": "node tests/smoke/smoke.mjs"`.

**Steps the script runs** (each prints PASS or exits 1 with the reason):
1. Sign in 3 anonymous users A, B, C. A `create-room` with name "Ana"; B and C `join-room`.
2. A non-member user D: `play-move` gives `not-a-member`; D reads 0 rows from `rooms` and `player_views`.
3. B `start-game` gives `not-host`; A `start-game` ok.
4. Each user reads exactly 1 `player_views` row, their own; `games` gives 0 rows; no other user's hand ids appear in their view.
5. The turn player plays the first card in their hand (or `end-turn` if the hand is empty); the version goes up by 1; a second call with the old version gives 409 `stale-version`.
6. `game_log` has rows; D sees none.
7. `claim-timeout` gives `too-early` (timer off).
8. C `leave-room`; A and B views show C removed.
9. A Realtime subscription on A's `player_views` row receives an update after B's next move (wait at most 10 s).

- [ ] **Step 1: Write the script.**
- [ ] **Step 2: Run it** where the network can reach `*.supabase.co`: this container first; if blocked, the user's computer through the device shell; if both are blocked, record that and ask the user to run `npm run smoke` once on their computer.
- [ ] **Step 3: Fix** any failure in the owning task's code with a unit test, redeploy, and run again.
- [ ] **Step 4: Commit** `test: backend smoke test`.

---

## Next plans

- Plan 3: React UI, card art in code, and Vercel deploy (spec 9, milestones 3 and 4). The client calls `heartbeat` every 20 s and shows "Remove" for players gone more than 10 minutes.
- Plan 4: playtest and polish (milestones 5 and 6).
