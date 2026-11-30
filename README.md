# Floww

An online card game for 2 to 8 players where the rules, the goal and the way to win keep changing while you play. It has a funny medieval tavern theme, 101 original cards, and runs in the browser. Each player uses their own device and joins with a room link. There are no accounts.

Play it at https://floww-game.vercel.app

## How a game works

- Everyone starts with 3 cards. The Basic Rules say: draw 1, play 1.
- On your turn you draw, then play cards from your hand.
- **Keepers** go in front of you. **Goals** name the Keepers you need to win. **New Rules** change how many cards everyone draws or plays, set hand and Keeper limits, and more. **Actions** do one thing and are discarded. **Creepers** sit in front of you and stop you winning, unless the Goal names them.
- The first player to meet the current Goal wins.

The host picks two options in the waiting room:
- whether Creepers are in the deck (off by default)
- a turn timer: off, 60 s or 120 s

The full rules and the card list are in [docs/design.md](docs/design.md).

## How it is built

- **Web app:** React 19, Vite and TypeScript, hosted on Vercel as a static site. The cards are drawn in code. Each card can be swapped for a hand-drawn picture with no code change (see below).
- **Backend:** one Supabase project on the free plan.
  - Eight Edge Functions run the rules and make every change to a game.
  - Postgres stores rooms and games. Row-level security means each player can read only their own view.
  - Realtime pushes new views to the players.
- **Rules engine:** `supabase/functions/_shared/rules/`. It is plain TypeScript shared by the server and the tests. The server decides everything, so no player can see another player's hand or the deck order, even with browser dev tools.

## Repository layout

```
src/                       web app
  cards/                   card faces, icons, art slot
  screens/                 Home, Lobby, Table, End
  table/                   the game table: felt, hand, opponents, log, prompts
  state/                   session store
supabase/
  functions/               the eight Edge Functions
    _shared/rules/         rules engine and card data
    _shared/server/        request handling and storage
  migrations/              tables and row-level security
tests/
  rules/                   rules engine unit and property tests
  server/                  function logic tests
  web/                     component tests
  layout/                  layout checks in a real browser
  e2e/                     a full game against the live backend
docs/                      design, frontend and backend notes
```

## Running it locally

You need Node 22 or newer.

```bash
npm install
```

```bash
cp .env.example .env.local
```

Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`. The values for the live project are in [docs/backend.md](docs/backend.md). The publishable key is public by design. Never put the secret (service role) key in a `VITE_` variable: Vite copies those into the public bundle.

```bash
npm run dev
```

## Tests

| Command | What it does |
| --- | --- |
| `npm test` | Unit, property, server and component tests (Vitest) |
| `npm run typecheck` | Type checks the app, the tests and the functions |
| `npm run layout` | Builds the app and checks every screen for layout problems at desktop, tablet and phone sizes |
| `npm run e2e` | Three browsers play a real game against the live backend |
| `npm run smoke` | Checks that the live functions answer |

`npm run e2e` makes 3 anonymous sign-ins per run. The free plan allows 30 per hour per IP address. More details are in [docs/frontend.md](docs/frontend.md).

## Deploying

- **Web app:** a push to `main` deploys to production on Vercel. Any other branch gets a preview deploy with its own address.
- **Edge Functions:** after a change under `supabase/functions`, redeploy them:

  ```bash
  npx supabase functions deploy --project-ref qwkosdxnppljktjxxpfl --use-api
  ```

  Then run `npm run smoke`.

Supabase pauses free projects after about a week with little activity. Restore the project from the Supabase dashboard before a game night. See [docs/backend.md](docs/backend.md).

## Card art

Each card is drawn in code by default. To use a hand-drawn picture for one card, put a file named after the card id in `src/art/`, for example `src/art/k-sword.png`. PNG, SVG and WebP work. The art box is 600 x 450 px. [docs/art-template.svg](docs/art-template.svg) shows the safe area. Card ids are in `supabase/functions/_shared/rules/cards/`.

## Documentation

- [docs/design.md](docs/design.md): goals, the full card set, the rules the engine follows, and the architecture
- [docs/frontend.md](docs/frontend.md): running, testing and deploying the web app
- [docs/backend.md](docs/backend.md): the Supabase project, the functions and their errors, limits
- [docs/playtest-backlog.md](docs/playtest-backlog.md): small known issues saved for the playtest
