# Floww frontend

## Run locally

1. `npm install`
2. Required: copy `.env.example` to `.env.local` and fill in the two values (see "Environment variables").
   The app has no built-in defaults. Without both values it shows "Supabase is not configured". The
   values for the live project are in `docs/backend.md`.
3. `npm run dev` starts the site on a local port. Vite prints the address.
4. `npm test` runs the unit and component tests.
5. `npm run layout` builds the app and checks each screen for layout problems in a browser.

`npm run typecheck` checks the types. `npm run build` makes the production build in `dist`.
`npm run build:check` does the same with the public Supabase values set, so chunk size checks include supabase-js.
Node 22 or newer is needed.

## Environment variables

- `VITE_SUPABASE_URL`: the URL of the Supabase project.
- `VITE_SUPABASE_PUBLISHABLE_KEY`: the publishable key of the Supabase project.

The publishable key is public by design. It ships in the built site, and the database rules decide what it
may do. Never put the secret key (the service role key) in a `VITE_` variable. Vite copies every `VITE_`
variable into the public bundle. The secret key stays out of the web app and out of the repo.

## Deploy

The site is hosted on Vercel, on the free plan.

- The Vercel project is made from the GitHub repo `RafiPibe/floww`.
- Framework: Vite. Build command: `npm run build`. Output directory: `dist`. `vercel.json` sets these.
- Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for both Production and Preview.
- A push to `main` deploys to production. A push to any other branch gets a preview deploy with its own URL.
- `vercel.json` sends every path to `/index.html`, so a link such as `/r/ABCDE` opens the app. Files that
  exist in `dist` are served as they are before the rewrite applies. Paths under `/assets/` are left out
  of the rewrite, so a stale hashed file there (from an older build) returns 404 and not the app page.

Site: https://floww-game.vercel.app (the older https://floww-taupe.vercel.app also still works)

Vercel project: `floww-game`, renamed from `floww` (id `prj_tUCzz3WNBrD0kO7m00eUw5ikPs7X`) in the `rafipibes-projects` scope. Both VITE_ variables are set for Production, Preview and Development.

## Hand-drawn art

Each card is drawn in code by default. A hand-drawn picture replaces the code drawing for one card, with no
code change.

- Create the `src/art` folder first. It does not exist until the first picture is added.
- Put one file per card in it. Name it `<card-id>.png`, `<card-id>.svg` or `<card-id>.webp`.
- Card ids are defined in `supabase/functions/_shared/rules/cards/`: `keepers.ts`, `creepers.ts`,
  `goals.ts`, `actions.ts`, `rules.ts` and `basic.ts`. Ids carry a prefix: `k-` for Keepers, `c-` for
  Creepers, `g-` for Goals, `a-` for Actions, `r-` for New Rules. The Basic Rules card is `basic-rules`.
  Example: the Sword Keeper is `src/art/k-sword.png`.
- `src/cards/art.ts` matches files to ids by file name.
- Art box: 600 x 450 px (4:3). Keep important parts inside the 30 px safe area. A transparent background
  is allowed.
- `docs/art-template.svg` and `docs/art-template.png` show the art box, the safe area and a sample card
  frame.
- Vite finds the files at build time. Run `npm run dev` or `npm run build` and the card shows the file.
- Painted and code art can mix in one game. Design details are in `docs/design.md`, section 9.4.

## Supabase functions

The game rules run in Supabase Edge Functions. After a change under `supabase/functions`, redeploy them:

```sh
npx supabase functions deploy --project-ref qwkosdxnppljktjxxpfl --use-api
```

Then run `npm run smoke` to check the live functions answer. More about the backend is in `docs/backend.md`.

## End-to-end test

`tests/e2e/game.spec.ts` plays one real game in a browser against the live Supabase project. Three
browser contexts are three players, each a separate anonymous user: Ana creates a room, Ben and Cara join
by its code, and Ana starts with the turn timer off. Each table is checked for layout problems at
1280 x 800 (the same checks as `npm run layout`, from `tests/layout/measure.ts`; the "covered" check only
looks at lines inside the window, so text below the fold is not checked there). Then the players take
turns: at each step the test finds the player who has an open prompt or whose turn it is and makes the
first valid move (answer the prompt with the first choice, "Play a random card" when it is shown, else the
first playable card, else End turn), and waits for that player's view to show a newer version. After 3 turn
changes Ben reloads and must come back to the same table with the same hand; after 6 Cara leaves and Ana
and Ben must see her as gone; Ana and Ben play on to 10 turn changes or the end of the game, and then
both leave, so no room stays live. A game that ends before the reload or the leave has been tried is
followed by a rematch.

Every player's browser context asks for reduced motion, so the End screen comes at once and nothing moves
under a click. The card flights and the win rise are therefore not exercised in the live run (the unit
tests cover them).

The test cannot run in a container without network access to `*.supabase.co`; run it on your computer.

### Run it

```sh
cd path/to/floww && git pull && npm install && npx playwright install chromium && npm run e2e
```

`git pull` brings in the test only when the `frontend` branch is checked out (`git checkout frontend`
first if `git branch --show-current` names another branch). `npx playwright install chromium` downloads
Playwright's own Chromium; it is needed once per Playwright version. After that, `npm run e2e` is enough.

`npm run e2e` builds the app (`npm run build`), serves it with `vite preview` on port 4180 and runs the
test (the layout checks use port 4178, so the two never collide). No `.env` file is needed: the Supabase
URL and publishable key default to the public values in `docs/backend.md`. To point at another project,
set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the shell. `FLOWW_CHROME` may name a Chrome
to use instead of Playwright's Chromium (for example
`FLOWW_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run e2e`).

A run takes a few minutes; the time limit is 6 minutes. It makes 3 anonymous sign-ins. The free
plan allows 30 anonymous sign-ins per hour per IP address, so about 10 runs an hour; there are no retries
for that reason. Anonymous users stay in the project until they are cleaned up (see `docs/backend.md`).

### Reading a failure

- The terminal names the step that failed ("Ana creates a room", "play to 3 turn changes", ...) and the
  assertion.
- `test-results/e2e/<test name>/` holds, for a failed run, a screenshot of each player's page
  (`Ana-screenshot.png`, `Ben-screenshot.png`, `Cara-screenshot.png`, plus Playwright's own
  `test-failed-*.png`), and `trace.zip`.
- Every run attaches `Ana-console.txt`, `Ben-console.txt` and `Cara-console.txt` (the page console, page
  errors and failed requests) and `moves.txt` (every move: turn count, version, player, what was clicked,
  and "no change" or the notice when a move did not go through).
- `npx playwright show-report` opens the HTML report with all of the above.
- `npx playwright show-trace test-results/e2e/<test name>/trace.zip` replays the run step by step with
  the DOM, network and console of each page.

Common causes: "Nobody could move for 45 s" means no page showed a move to make; the message lists what
each page showed (screen, version, prompt, enabled buttons), which tells a page whose realtime stopped
(an older version than the others) from a game state the loop does not handle. When the sign-in limit is
used up, Ana's screenshot usually shows an error line on the Home screen and the room is never created.
The layout check is a soft assertion: the game still plays to the end, but any layout finding marks the
run as failed, and the list of problems is in the failure message.

### Test hooks in the app

The table carries `data-version`, `data-game`, `data-turn-player` and `data-my-turn` (from the view), and
an open prompt is `data-testid="prompt"` with `data-kind`, `data-min` and `data-max`. Everything else the
test finds by role and visible name: the "Your hand" region, the End turn, "Play a random card", Confirm
and Leave buttons, the "Leave the game?" dialog and the other players' groups ("Cara, 0 cards, left the
game"). The loop's choices are plain functions in `tests/e2e/choose.ts`, unit tested in
`tests/e2e/choose.test.ts` (part of `npm test`).
