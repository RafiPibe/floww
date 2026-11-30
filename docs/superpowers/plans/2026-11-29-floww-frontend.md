# Floww Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Floww web app (milestone 3 and 4): home, lobby, game table, prompts, end screen, card faces with code-drawn illustrations, animations and sound, in the "Candlelit Tavern" look, and publish it on Vercel.

**Architecture:** A React + Vite + TypeScript single-page app at the repository root (`index.html`, `src/`). It signs each player in anonymously with supabase-js, calls the 8 Edge Functions, reads `rooms`, `room_players`, `player_views` and `game_log` through RLS, and listens with Realtime. It never decides rules: it renders the player's `PlayerView` and sends moves. Card names, types and full text come from the engine's card data (`supabase/functions/_shared/rules/cards/`), imported directly. The face of each card (illustration, badge, short color-coded text) comes from `src/cards/faces.ts`. A small engine change adds the fields the table needs to `PlayerView`.

**Tech Stack:** React 19, Vite, TypeScript, React Router, Zustand, Framer Motion, `@supabase/supabase-js@2`, Vitest + Testing Library (jsdom), Playwright, Vercel (free plan).

**Spec:** `docs/design.md` sections 5 (look), 8.4 to 8.6 (realtime, identity, timer) and 9 (frontend). Backend API: `docs/backend.md`. Approved mockups: https://claude.ai/artifact/YWMy722XiBJstuPygXqakv (style B boards: Game start, Mid-game, An Action is played).

## Global Constraints

- Look: "Candlelit Tavern" (design.md section 5). Fonts: "IM Fell English" for titles, "EB Garamond" for UI and card text, from Google Fonts.
- Type colors: Keeper `#3F6B3A`, Creeper `#3B2347`, Goal `#B8321F`, New Rule `#A86B10`, Action `#2F4F7F`, Basic Rules `#2B1D14`. Parchment `#F3E6C8`, ink `#2B1D14`, gold `#C9A227`, wood `#2A1A10`, felt `#3F6B3A` to `#22401F`.
- Color-coded words: card type names and card names on cards, in prompts and in the log use their type color, and the word is always present (never color alone).
- Card ratio 5:7. Text contrast at least 4.5:1 (3:1 at 24 px and above). Buttons are real `<button>` elements, at least 44 px tall.
- Desktop first (1280 to 1920 wide). Works on tablets. Phones: playable in landscape, best effort.
- The client never decides rules. It sends moves and shows the server's view. It shows the server's error code as a friendly sentence.
- Supabase project URL and publishable key come from `import.meta.env.VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (both public). No secret key anywhere in the web app or the repo.
- Every function call sends `expectedVersion` from the latest view where the function needs it. A 409 `stale-version` reloads the view and keeps the UI usable.
- Heartbeat RPC every 20 s while a room is open. Online dots from Realtime Presence on `room:<roomId>`. The Remove button and the "take over as host" logic use `last_seen` (more than 10 minutes for Remove; more than 45 s for host takeover, matching the server's `passHost` pick).
- Hand-drawn art slot: `src/art/<card-id>.(png|svg|webp)`, found with `import.meta.glob`; a file replaces the code illustration for that card with no code change. Art box 600 x 450 px, safe area 30 px.
- Engine imports use relative paths with the `.ts` extension. The engine stays pure (no DOM, no npm).
- Commits: the repository owner is the only author. No `Co-Authored-By`, `Claude-Session` or other attribution lines. Do not change git config.
- Docs and comments: plain prose, no em dashes.

## Review Focus

1. **A view arrives out of order or twice** (Realtime UPDATE after a function response, or after a reconnect): the store keeps the higher `version` and never shows an older state. Test in Task 4.
2. **Another player moves while I am choosing** (my `expectedVersion` is stale): the play fails with 409, the client reloads the view, shows a short notice, and the hand stays usable. Test in Task 6.
3. **Reload in the middle of a game or lobby**: the app finds the current room (docs/backend.md "Finding the current room after a reload"), re-subscribes, and shows the same screen. Test in Task 4 and Task 11.
4. **A prompt with a deadline expires while the tab is in the background**: when the tab returns, the client calls `claim-timeout` once (not in a loop), and the prompt closes with the server's random answer. Test in Task 7.
5. **Long card names and many cards** (6 players, 10 New Rules, 15 cards in hand): nothing overlaps text or leaves the screen at 1280 x 800; the hand scrolls or compresses; New Rules wrap. Test in Task 10.

---

## File Structure

```
index.html                     Vite entry
vite.config.ts                 React plugin; test config for jsdom component tests
.env.example                   VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY (placeholders)
src/
  main.tsx  App.tsx            router: /, /r/:code
  theme.ts                     colors, fonts, type colors, spacing
  lib/supabase.ts              client, anonymous sign-in
  lib/api.ts                   callFunction<T>(name, body) -> Result<T>; error code to message
  lib/realtime.ts              subscriptions for lobby and game; presence; reconnect
  lib/heartbeat.ts             20 s loop
  state/session.ts             Zustand: user, room, players, view, log, notices
  cards/icons.ts               SVG path data for every illustration
  cards/faces.ts               face data for all 101 cards
  cards/Card.tsx               card face component (sizes: chip, small, hand, large)
  cards/art.ts                 import.meta.glob of src/art
  art/.gitkeep                 hand-drawn art goes here
  screens/Home.tsx  Lobby.tsx  Table.tsx  End.tsx
  table/Opponents.tsx  Felt.tsx  StatusBar.tsx  Hand.tsx  InPlay.tsx  GameLog.tsx
  table/ActionOverlay.tsx  CardZoom.tsx  PromptModal.tsx  WaitingBanner.tsx  Timer.tsx
  sound/sound.ts               Audio API, mute in localStorage
tests/web/*.test.tsx           Vitest + Testing Library (jsdom)
tests/e2e/game.spec.ts         Playwright, 3 browser contexts against the live project
docs/art-template.svg  docs/art-template.png
```

---

### Task 1: Engine view additions for the table

**Files:**
- Modify: `supabase/functions/_shared/rules/types.ts`, `view.ts`
- Test: `tests/rules/view.test.ts`

**Interfaces:**
- Produces, added to `PlayerView`:
  - `resolving: CardId[]` (Actions being resolved; public, everyone sees them; the overlay uses the last one).
  - `turn.phase: 'start' | 'play' | 'end'`, `turn.usedOnce: string[]`.
  - `limits: { hand: number | null; keeper: number | null }`.
  - `hints: { playable: CardId[]; canEndTurn: boolean; mustPlayRandom: boolean; usable: Array<'barter' | 'wandering-bard' | 'fortune-teller'> }`, computed with `legalMoves(s, me)`. All empty or false for a player who is not the turn player or who has a prompt open.
- Server code needs no change (views are built with `toPlayerView`). The functions must be redeployed after this task (the owner runs the CLI deploy, then `npm run smoke`).

- [ ] **Step 1: Write the failing tests.**

```ts
test('resolving shows an Action while it waits for a prompt, to every player', () => {});
test('limits reflect Hand and Keeper limit rules, null without them', () => {});
test('hints.playable equals the play moves legalMoves gives the turn player', () => {});
test('hints are empty for a non-turn player and while a prompt is open', () => {});
test('hints.mustPlayRandom under Blindfolded Joust before the first play', () => {});
test('view stays JSON-safe and hides other hands (existing leak test still passes)', () => {});
```

- [ ] **Step 2: Run** `npx vitest run tests/rules/view.test.ts`. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** `npm test && npm run typecheck && npx -y deno check --no-lock supabase/functions/*/index.ts`. PASS.
- [ ] **Step 5: Commit** `feat(rules): view adds resolving, phase, limits and move hints`.

---

### Task 2: Web app scaffold and theme

**Files:**
- Create: `index.html`, `vite.config.ts`, `.env.example`, `src/main.tsx`, `src/App.tsx`, `src/theme.ts`, `src/art/.gitkeep`
- Modify: `package.json` (scripts `dev`, `build`, `preview`; deps), `tsconfig.json` or a new `tsconfig.web.json` (JSX, DOM lib, `allowImportingTsExtensions`), `.gitignore` (`.env`, `dist/`), `vitest.config.ts` (jsdom environment for `tests/web`)
- Test: `tests/web/app.test.tsx`

**Interfaces:**
- Produces: routes `/` (Home placeholder) and `/r/:code` (Lobby placeholder); `theme` export with the Global Constraints colors (`typeColor(type: CardType): string`), font stacks; the wood background and fonts applied globally.
- `npm run build` must succeed; `npm test` keeps running all existing rules and server tests plus web tests; `npm run typecheck` covers the web app.

- [ ] **Step 1: Failing test:** `App renders Home at / and Lobby at /r/ABCDE`; `typeColor('new-rule') === '#A86B10'` and `typeColor('action') === '#2F4F7F'`.
- [ ] **Step 2: Run** `npx vitest run tests/web`. FAIL. **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run build`. PASS.
- [ ] **Step 5: Commit** `feat(web): vite react app scaffold and theme`.

---

### Task 3: Card faces, icons and the Card component

**Files:**
- Create: `src/cards/icons.ts`, `src/cards/faces.ts`, `src/cards/art.ts`, `src/cards/Card.tsx`, `docs/art-template.svg`, `docs/art-template.png`
- Test: `tests/web/cards.test.tsx`

**Interfaces:**
- `icons.ts`: `ICONS: Record<IconKey, string>`: SVG path data on a 48 x 48 view box, drawn with a 2.6 stroke and round caps, one per Keeper and Creeper (20 + 4) and one glyph per rule and action effect (draw, play, keep, hand-limit, swap, steal, discard, shuffle, random, scroll, and so on). Start from the path data in the approved mockup's `Tavern.dc.html` (bread, lute, ale, sword, chariot, torch, goose, plague, taxes, swap, play, draw, keep, scroll).
- `faces.ts`: `FACES: Record<CardId, Face>` for all 101 ids, where `Face = { icons: IconKey[]; iconColor?: CardType; badge?: string; text: Array<{ t: string; type?: CardType }> }`.
  - Keepers and Creepers: one icon; `text` = the card's own short line from the engine data (single part, no color).
  - Goals: the needed cards' icons joined by "+" (the component draws the "+"); text "Sword + Chariot" with both names colored by their type; special goals (Dragon's Hoard, Double Quest family, Empty Pockets and others in design.md 6.4) get a short plain sentence.
  - New Rules: effect glyph, `badge` = the rule's number as a total ("2"), or "+1" for bonuses (Royal Favor, Tavern Night); short text such as "Draw 2", "Play 2", "Keeper limit 2" with "Keeper" colored.
  - Actions: effect glyph; short text with colored type words ("Swap a Keeper with a player").
  - Basic Rules: scroll glyph, "Draw 1, Play 1".
- `art.ts`: `artFor(id: CardId): string | null` from `import.meta.glob('../art/*.{png,svg,webp}', { eager: true, query: '?url', import: 'default' })`.
- `Card.tsx`: `<Card id size="chip" | "small" | "hand" | "large" disabledReason? onActivate? />`. Renders banner (type name in words), art box (art file if `artFor` returns one, else icons + badge), title, face text; `large` adds the engine's full text. A real `<button>` when `onActivate` is set; `aria-disabled` plus a tooltip with `disabledReason`. A back-of-card variant `<CardBack />`.

- [ ] **Step 1: Failing tests.**

```ts
test('every one of the 101 card ids has a face, and every icon key exists', () => {});
test('goal faces list exactly the cards the goal needs, in its order', () => {});
test('new rule badges are totals; Royal Favor and Tavern Night show +1', () => {});
test('Card renders the type name, the title and colored type words', () => {});
test('Card shows an art file instead of icons when artFor returns one', () => {});
test('a disabled card is a button with aria-disabled and its reason', () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement** (draw icons as simple, readable ink line art; keep each path short).
- [ ] **Step 4: Run** `npm test && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(web): card faces, icons and card component`.

---

### Task 4: Supabase client, API calls, realtime and session store

**Files:**
- Create: `src/lib/supabase.ts`, `src/lib/api.ts`, `src/lib/realtime.ts`, `src/lib/heartbeat.ts`, `src/state/session.ts`
- Test: `tests/web/session.test.ts` (supabase client mocked)

**Interfaces:**
- `ensureSignedIn(): Promise<string>` (user id; signs in anonymously once; keeps the session in localStorage, the supabase-js default).
- `callFunction<T>(name: FunctionName, body: object): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number }>`; maps network failure to `error: 'offline'`. `errorMessage(code): string` gives a short sentence for every code in docs/backend.md and every engine error.
- `session` store (Zustand): `user`, `room`, `players` (with `lastSeen`), `online: Set<string>` (Presence), `view`, `log` (merged public and private rows by `seq`, private text wins for the owner), `notice`, actions `applyView(row)` (keeps the higher version only), `applyRoom`, `applyPlayers`, `applyLog`.
- `findCurrentRoom()`, `subscribeLobby(roomId)`, `subscribeGame(gameId)`, both re-select everything on reconnect and drop DELETE events for other rooms.
- `startHeartbeat(roomId)` / stop.

- [ ] **Step 1: Failing tests.**

```ts
test('applyView ignores a lower or equal version', () => {});
test('log merge: one line per seq; the owner sees the private text', () => {});
test('room_players DELETE for another room is ignored', () => {});
test('callFunction returns the envelope error and status for 400 and 409', () => {});
test('findCurrentRoom picks the newest non-finished room', () => {});
test('reconnect re-selects rooms, players, view and log', () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npm test && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(web): supabase client, api, realtime and session store`.

---

### Task 5: Home and Lobby screens

**Files:**
- Create: `src/screens/Home.tsx`, `src/screens/Lobby.tsx`
- Test: `tests/web/lobby.test.tsx`

**Interfaces:**
- Home: name field (1 to 20 characters, remembered in localStorage), "Create room", "Join room" with a 5-letter code field (upper-cased, letters only). On success, navigate to `/r/:code`. A visit to `/r/:code` for a room the user is not in shows the name field and "Join".
- Lobby: room code, "Copy link", player list in seat order with name, host crown, online dot (Presence), and a "Remove" button only in a game (not in the lobby); turn timer setting for the host (Off, 60 s, 120 s; sent with `start-game` as `turnTimerMs`); "Start" for the host (or for the next host pick when the host has been gone more than 45 s, matching the server); "Leave". Live updates from `subscribeLobby`. Switches to the Table when the room becomes `playing`.
- Errors shown with `errorMessage`: `name-taken`, `room-full`, `wrong-status`, `not-found`, `too-many-rooms`, `bad-name`, `offline`.

- [ ] **Step 1: Failing tests:** create and join flows call the right functions; a join error shows its message; Start is visible only to the host (or the pick when the host is idle); the timer choice is sent with `start-game`; a `playing` room switches screens.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npm test && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(web): home and lobby`.

---

### Task 6: Table layout and turn actions

**Files:**
- Create: `src/screens/Table.tsx`, `src/table/Opponents.tsx`, `Felt.tsx`, `StatusBar.tsx`, `Hand.tsx`, `InPlay.tsx`, `GameLog.tsx`, `CardZoom.tsx`
- Test: `tests/web/table.test.tsx`

**Interfaces:**
- Layout per design.md 9.2 and the mockup: opponents row (badge, name, hand count, Keeper and Creeper chips), felt with areas (Game start: Basic Rules alone in the middle and "No Goal yet"; after the first New Rule: Charter left, New Rules middle, Goal right, deck and discard far right; two Goals side by side with Double Quest), status bar (whose turn, Draw N, Play N or All, Played X of Y, limits, End turn), my in-play row, fanned hand, game log with color-coded names.
- Moves: clicking a playable card (in `view.hints.playable`) sends `play-move` `{ type: 'play', card }`; End turn when `hints.canEndTurn`; "Play a random card" button when `hints.mustPlayRandom`; buttons for `hints.usable` rules (Barter, Wandering Bard, Fortune Teller). Disabled cards show a reason: "Not your turn", "No plays left", "Answer the open choice first", "Play a random card first (Blindfolded Joust)".
- A 409 reloads the view from `player_views` and shows the notice "Someone moved first. The table is updated."
- Card zoom: click or Space on any visible card opens it large with full text; Escape closes.
- Keyboard: Tab moves through the hand; Enter plays.

- [ ] **Step 1: Failing tests:** start layout vs mid-game layout from two fixture views; a playable card sends the right move with `expectedVersion`; a non-playable card is disabled with the right reason; End turn and use buttons follow hints; 409 reloads and keeps the hand usable; zoom opens and closes with the keyboard.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npm test && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(web): game table and turn actions`.

---

### Task 7: Prompts, waiting, timers and removal

**Files:**
- Create: `src/table/PromptModal.tsx`, `WaitingBanner.tsx`, `Timer.tsx`
- Test: `tests/web/prompts.test.tsx`

**Interfaces:**
- `PromptModal` handles every `PromptKind`: `choose-player`, `choose-cards` (min and max), `choose-direction`, `assign-cards` (drag or tap card then player; all targets must be filled), `discard-to-limit`, `choose-goal-to-keep`, `plague-discard`. Each option is shown as a card or a player badge; the confirm button is enabled only when the choice is valid by `min`, `max` and `targets`. Sends `{ type: 'answer', promptId, choice }`.
- `WaitingBanner`: "Waiting for Ben to choose..." for players in `view.waitingOn` other than me.
- `Timer`: turn countdown from `view.turn.deadline` with the server time offset (estimate the offset from the response `Date` header of function calls); shows "Paused" with `pausedRemainingMs`. Prompt countdown from `PromptView.deadline`. When any visible deadline has passed by more than 1 s, call `claim-timeout` once per deadline value; `too-early` is ignored silently.
- Remove button on an opponent whose `last_seen` is more than 10 minutes old, during a game; sends `remove-player`; `not-gone` shows a message.

- [ ] **Step 1: Failing tests:** each prompt kind renders and validates its answer; waiting banner names the right players; an expired deadline triggers exactly one `claim-timeout`; paused timer shows the frozen time; Remove appears only after 10 minutes.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npm test && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(web): prompts, waiting, timers and removal`.

---

### Task 8: Animations, Action overlay and sound

**Files:**
- Create: `src/table/ActionOverlay.tsx`, `src/sound/sound.ts`
- Modify: table components (Framer Motion `layoutId` on cards whose ids are visible)
- Test: `tests/web/motion.test.tsx`

**Interfaces:**
- Motion: cards move between hand, table areas, in-play rows and discard with shared `layoutId` (card id) when both ends are visible; cards that leave a hidden place (another player's hand, the deck) fly from that player's badge or the deck. Basic Rules slides from the middle to the Charter when the first New Rule lands. Respect `prefers-reduced-motion` (no movement, fades only).
- `ActionOverlay`: when `view.resolving` is not empty, darken the table and show the last resolving card large in the centre with "<name> plays an Action"; when it leaves `resolving`, it flies to the discard pile. Prompts and the waiting banner stay above the overlay.
- Win: the winning Goal and the winner's Keepers rise to the centre, then the End screen.
- `sound.ts`: `play(name: 'draw' | 'play' | 'action' | 'win' | 'turn')` with short sounds generated with the Audio API (no audio files needed), mute toggle saved in localStorage, the header mute button.

- [ ] **Step 1: Failing tests:** overlay appears for a view with `resolving` and disappears after; reduced motion disables movement; mute persists across reloads.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npm test && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(web): animations, action overlay and sound`.

---

### Task 9: End screen, rematch, leave, and failure states

**Files:**
- Create: `src/screens/End.tsx`
- Modify: `src/App.tsx`, `src/screens/Table.tsx`
- Test: `tests/web/end.test.tsx`

**Interfaces:**
- End screen: the winner (or "Not enough players left" for `not-enough-players`), the winning Goal and cards, "Rematch" for the host or the server's host pick (same rule as Start), "Leave". A rematch moves everyone back to the Table through Realtime.
- Leave during a game asks for confirmation ("You will be removed from this game"), then calls `leave-room` and goes Home.
- Failure states: `offline` banner with retry; project paused (functions unreachable for more than 15 s) shows "The server is asleep. Try again in a minute." Server errors show a short message, never raw details.

- [ ] **Step 1: Failing tests:** winner and not-enough-players endings; Rematch visibility; leave confirmation; offline banner.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npm test && npm run typecheck`. PASS.
- [ ] **Step 5: Commit** `feat(web): end screen, rematch, leave and failure states`.

---

### Task 10: Responsive layout and accessibility

**Files:**
- Modify: table and screen components as needed
- Test: `tests/web/layout.test.tsx`

**Interfaces:**
- Breakpoints: desktop at least 1280 wide (the mockup layout); tablet 768 to 1279 (opponents and log move into collapsible strips); phone landscape at least 640 wide (smaller cards, log behind a button). Portrait phones show "Turn your phone sideways".
- Large games: 6 players (opponents wrap into two rows), 10 or more New Rules (area wraps and scrolls), 15 or more cards in hand (fan compresses, then scrolls).
- Accessibility: every control is reachable by keyboard; focus is visible; the prompt modal traps focus and restores it; live region announces "Your turn" and the last log line; contrast meets the Global Constraints.

- [ ] **Step 1: Failing tests:** fixture with 6 players, 10 New Rules and 15 cards at 1280 x 800 has no overlapping text boxes (measure with jsdom layout stubs or a Playwright screenshot test in Task 11 if jsdom cannot measure: record which in the report); modal focus trap; live region text.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run** `npm test && npm run typecheck && npm run build`. PASS.
- [ ] **Step 5: Commit** `feat(web): responsive layout and accessibility`.

---

### Task 11: End-to-end test with three players

**Files:**
- Create: `tests/e2e/game.spec.ts`, `playwright.config.ts`
- Modify: `package.json` (script `e2e`)

**Interfaces:**
- Playwright opens 3 browser contexts on the built app (`npm run build && npm run preview`), pointed at the live project with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Player A creates a room; B and C join by code; A starts; players take turns by clicking a playable card or End turn until 10 turns pass or someone wins; one player reloads mid-game and comes back to the same table; C leaves; the others see C removed. At the end every context leaves.
- The container cannot reach the Supabase project, so the controller runs this on the owner's computer (device shell) or asks the owner to run `npm run e2e`. It uses 3 anonymous sign-ins per run (free plan limit: 30 per hour per IP).

- [ ] **Step 1: Write the test.** **Step 2: Run it** where the network allows; record the result.
- [ ] **Step 3: Fix** failures in the owning task's code with a unit test.
- [ ] **Step 4: Commit** `test: three-player end-to-end game`.

---

### Task 12: Publish on Vercel

**Files:**
- Create: `vercel.json` (SPA rewrite of every path to `/index.html`), `docs/frontend.md` (how to run locally, environment variables, how to deploy, where hand-drawn art goes)

- [ ] **Step 1: Create** a Vercel project for the GitHub repo `RafiPibe/floww` (free Hobby plan), framework Vite, build `npm run build`, output `dist`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for Production and Preview.
- [ ] **Step 2: Deploy** `main` and check that the site loads, signs in anonymously, and can create a room (the owner checks in a browser, or the controller with the built-in browser).
- [ ] **Step 3: Write `docs/frontend.md`** with the site URL.
- [ ] **Step 4: Commit** `docs: frontend setup and deploy`.

---

## Next plan

- Plan 4: playtest and polish (milestones 5 and 6): real games with friends, balance notes, art pass, small fixes.
