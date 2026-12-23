# Floww

An online card game for 2 to 8 players where the rules, the goal and the way to win keep changing while you play. It has a funny medieval tavern theme, 101 original cards, and runs in the browser. Each player uses their own device and joins with a room link. There are no accounts.

Play it at https://floww-game.vercel.app

## How a game works

- Everyone starts with 3 cards. The Basic Rules say: draw 1, play 1.
- On your turn you draw, then play cards from your hand.
- **Keepers** go in front of you. **Goals** name the Keepers you need to win. **New Rules** change how many cards everyone draws or plays, set hand and Keeper limits, and more. **Actions** do one thing and are discarded. **Creepers** sit in front of you and stop you winning, unless the Goal names them.
- The first player to meet the current Goal wins.
- When you have played all your cards for the turn, an "End of your turn" countdown runs from 3 and the next player starts. A "Name's turn!" banner shows whose turn it is, including at the start of the game.

The host picks two options in the waiting room:
- whether Creepers are in the deck (off by default)
- a turn timer: off, 60 s or 120 s

The full rules and the card list are in [docs/design.md](docs/design.md).

## How to play guide

New players can open a step-by-step guide in the game. The "How to play" button is on the main menu, under the name and room panel, and at the table beside the Mute button.

The guide has 10 steps, each with a screenshot:

1. Welcome to the table
2. The Goal
3. Your turn
4. Your hand
5. Playing a card
6. New Rules
7. Actions
8. Keepers and Creepers
9. End of your turn
10. Winning

Move between steps with the arrows at the sides or the Left and Right arrow keys. The bar at the top shows which step you are on. Escape closes the guide.

The steps are in `src/table/HowToPlay.tsx` and the screenshots are in `src/howto/`. To take new screenshots after a design change, start the fixture server (`FLOWW_FIXTURES=1 npx vite --port 5179`) and run:

```bash
node scripts/howto-shots.mjs
```

## On the table

- Other players sit around the table with their cards fanned face down, so you can see how many each one holds.
- Click the discard pile to see every card in it, newest first.
- Click any card to see it up close.
- When an Action card is played, everyone sees it in the middle, with the current Goal on the left and each player's Keepers on the right.
- Cards you cannot play right now are dimmed.
- Cards make a sound on hover and click. The Mute button turns all sound off.
- On a phone held upright, a notice asks you to turn it sideways. You can close it.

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
  cards/                   card faces, pictures, art slot
  screens/                 Home, Lobby, Table, End
  table/                   the game table: rules and piles, hand, opponents, log, prompts, How to play guide
  howto/                   screenshots for the How to play guide
  sound/                   sound effects
  state/                   session store
scripts/                   function bundling, guide screenshots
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
