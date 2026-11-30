# Floww: Design Document

Date: 2026-11-28
Status: Draft for approval

## 1. Intent

Floww is an online multiplayer card game for the web. It uses the core mechanics of the card game Fluxx: the rules, the goal, and the win condition change while you play. Floww has its own funny medieval theme, its own card names, its own card text, and its own art.

The owner wants a high-quality, complete game. There is no deadline. Quality and correct rules are more important than speed.

Players are 2 to 8 friends. Each player uses their own device and joins a room with a link.

## 2. Goals, non-goals, anti-goals

### Goals

- A full card set of 101 cards (section 6).
- Online play for 2 to 8 players, each on their own device.
- The server enforces all rules. Players cannot see other players' hands.
- No accounts. A player types a name and opens a room link.
- $0 running cost on free tiers.
- Card art drawn in code now. Hand-drawn art can replace it later, one card at a time, with no code change (section 9.4).
- A complete test suite for the rules engine, with tests for each card and for the hard combinations.
- Real-play features: reconnect, game log, optional turn timer, sound effects with mute, and rematch.

### Success

2 to 8 friends finish a full game online with no rule bugs and no visible lag.

### Non-goals

- Local or pass-the-device mode.
- User accounts, profiles, rankings, or statistics.
- Computer opponents.
- Text chat. Players talk on Discord or sit together.
- AI-generated images.
- Native mobile apps.

### Anti-goals (failure even if the game works)

- Any copy of Fluxx card names, card text, art, logo, or the "Fluxx" name. Only the mechanics are reused.
- A player can see hidden information (other hands, the deck order) with browser dev tools or network inspection.
- A rule bug that breaks or stalls a game in progress.
- Any cost to the owner.

## 3. Constraints

- Backend: the owner's existing free Supabase account. Create a new project named `floww`. Do not change the 2 existing projects ("Singleplayer DnD" and "DeadlockPatches").
- Region: `ap-southeast-2` (Sydney). The owner is in Brisbane.
- Supabase pauses Free Plan projects after about 7 days of low activity. A paused project can be restored from the dashboard for up to 90 days. This is acceptable. The owner resumes the project before a game night.
- Frontend hosting: Vercel free tier, static site.
- Original content only (see anti-goals).

## 4. Approaches considered

| Approach | Summary | Trade-offs | Result |
|---|---|---|---|
| A. Peer-to-peer (Trystero, WebRTC) | The host's browser runs the game. Free public networks connect the browsers. | $0 and no backend. But the game ends if the host leaves, strict networks can block connections, and the host can see all hands. | Rejected |
| B. Supabase free tier | Edge Function is the referee. Postgres stores state. Realtime pushes updates. | Rooms survive disconnects, works on strict networks, and hidden information stays on the server. Needs setup, and free projects pause when idle. | **Chosen by the owner** |
| C. boardgame.io | Turn-based game framework. | The project is in maintenance mode, and its online mode needs a Node server. | Rejected |

## 5. Theme and look

- Theme: funny medieval. Knights, feasts, geese, dragons.
- Look: "Candlelit Tavern" (chosen by the owner on 2026-11-29 from three mockups). A dark wooden room, a round green felt table in warm candle light, and parchment cards with gold edges, ink drawings, and red and gold accents. Playful, not grim. Simple and easy to read. Mockups: https://claude.ai/artifact/YWMy722XiBJstuPygXqakv (style B boards).
- Palette (starting values, the builder can tune them):
  - Parchment `#F3E6C8`, ink `#2B1D14`, vermilion `#B8321F`, gold `#C9A227`.
  - Card type colors: Keeper green `#3F6B3A`, Creeper deep purple `#3B2347`, Goal vermilion `#B8321F`, New Rule amber `#A86B10`, Action blue `#2F4F7F`, Basic Rules ink `#2B1D14`. (The owner swapped the New Rule and Action colors on 2026-11-29.)
  - Table: wood `#2A1A10`, felt `#3F6B3A` to `#22401F`, rim `#5A3A22` with a gold line.
- Color-coded words: on cards, in prompts, and in the game log, the name of a card type or of a card is written in that type's color (for example "Keeper limit 2" shows "Keeper" in green, and "Sword + Chariot" shows both names in green). Color is never the only signal: the word is always there.
- Fonts (Google Fonts, OFL licence): "IM Fell English" for titles, "EB Garamond" for card text and UI. Blackletter fonts only as decoration, never for text that players must read.
- A card type must never be shown by color alone. Each card also shows its type name and a type icon.

## 6. Card set (101 cards)

This is the full draft list. The owner can rename any card. The mechanics are fixed by this document. The builder writes the final card text in the Floww voice, short and clear, and must not copy Fluxx wording.

### 6.1 Basic Rules (1)

Draw 1 card, then play 1 card. This card stays on the table for the whole game. New Rules add to it or replace parts of it.

### 6.2 Keepers (20)

Sword, Shield, Chariot, Horse, Crown, Castle, Lute, Ale, Bread, Gold, Scroll, Torch, Banner, Map, Potion, Jester's Hat, Goose, Quill, Throne, Dragon Egg.

### 6.3 Creepers (4)

General Creeper rules (all Creepers):
- **A Creeper is never in a hand.** The engine must keep this true at all times. A property test checks it.
- When you draw a Creeper, put it in front of you at once and draw a replacement card. This also applies to the opening deal and to every draw from an Action or a rule:
  - Feast for All: the player who draws puts the Creeper in front of themselves and draws a replacement. Then that player gives out the cards.
  - Royal Bounty, Scouting Party, Lucky Find, Clean Slate: the Creeper goes in front of you, and you draw a replacement. The replacement counts as one of the drawn cards.
  - Fortune Teller: taking the top card is a draw. If it is a Creeper, it goes in front of you, and the Fortune Teller use for this turn is spent.
- When a Creeper would go to a hand in any other way (for example Sleight of Hand), it goes in front of that player instead. There is no replacement draw.
- Hand swaps (Peasant Revolt, Changing of the Guard) and Pickpocket never move Creepers, because Creepers are never in hands.
- You cannot win while you have a Creeper, unless the current Goal names that Creeper.
- Creepers count as cards in play. They do not count as Keepers for Keeper Limits.

Effects:
- **Plague:** At the start of your turn, discard one of your other Keepers or Creepers (your choice). If you have no other Keepers or Creepers, discard the Plague.
- **Taxes:** If Taxes and Gold are in front of the same player, both go to the discard pile at once.
- **Dragon:** No extra effect. It is needed for the Goal "Slay the Dragon".
- **Curse:** If Curse and Potion are in front of the same player, Curse goes to the discard pile at once. The Potion stays.

### 6.4 Goals (30)

Each Goal needs both named cards in front of the same player, unless the text says otherwise.

| # | Goal | Needs |
|---|---|---|
| 1 | Sword and Shield | Sword + Shield |
| 2 | Charge! | Sword + Chariot |
| 3 | Goose Knight | Goose + Sword |
| 4 | Slay the Dragon | Sword + Dragon (Creeper) |
| 5 | The Feast | Ale + Bread |
| 6 | Minstrel's Night | Lute + Ale |
| 7 | Royal Decree | Crown + Scroll |
| 8 | Long Live the King | Crown + Throne |
| 9 | Royal Treasury | Crown + Gold |
| 10 | Treasure Hunt | Map + Gold |
| 11 | Golden Goose | Goose + Gold |
| 12 | Alchemist's Gold | Potion + Gold |
| 13 | Fortress | Castle + Shield |
| 14 | War Banner | Banner + Shield |
| 15 | Throne Room | Throne + Castle |
| 16 | Night Watch | Torch + Castle |
| 17 | Court Jester | Jester's Hat + Lute |
| 18 | Royal Court | Throne + Jester's Hat |
| 19 | Knight Errant | Horse + Banner |
| 20 | Cavalry | Horse + Chariot |
| 21 | Pilgrimage | Map + Horse |
| 22 | Wild Goose Chase | Goose + Chariot |
| 23 | Scribe's Desk | Quill + Scroll |
| 24 | Love Ballad | Lute + Quill |
| 25 | Spellbook | Scroll + Potion |
| 26 | Healer's Remedy | Potion + Bread |
| 27 | Into the Catacombs | Map + Torch |
| 28 | Hatching Fire | Dragon Egg + Torch |
| 29 | Dragon Rider | Dragon Egg + Horse |
| 30 | Dragon's Hoard | 5 or more Keepers in front of you (Creepers do not count) |

Balance check: each Keeper appears in 2 to 4 Goals. Sword, Gold, and Horse appear in 4. Shield, Chariot, Crown, Castle, Lute, Scroll, Torch, Map, Potion, Goose, and Throne appear in 3. Ale, Bread, Banner, Jester's Hat, Quill, and Dragon Egg appear in 2. A unit test must check this rule.

### 6.5 New Rules (24)

Rules in the same group replace each other. Example: when "Muster Three" is played, "Muster Two" goes to the discard pile.

**Draw group (4):** Muster Two, Muster Three, Muster Four, Muster Five. Draw that many cards at the start of your turn.

**Play group (4):** Two Deeds, Three Deeds, Four Deeds (play that many cards per turn), and Deeds Unbound (play all cards in your hand).

**Hand Limit group (3):** Lean Winter (0), Pauper's Purse (1), Merchant's Satchel (2).

**Keeper Limit group (3):** Small Keep (2), Modest Manor (3), Grand Estate (4).

**Other New Rules (10), each independent:**
- **Royal Favor:** If you have more Keepers than every other player, you may play 1 extra card per turn.
- **Alms for the Poor:** If you have fewer Keepers than every other player, draw 1 extra card at the start of your turn.
- **Fortune's Wheel:** Each number on other New Rules and on Actions counts as 1 higher. Example: Muster Two draws 3, Lean Winter allows 1 card.
- **Double Quest:** Two Goals can be in play. When you play a new Goal, choose which old Goal to discard. If this rule leaves play, the player who discards it chooses which Goal stays.
- **Blindfolded Joust:** The first card you play each turn must be chosen at random from your hand.
- **Barter:** You may stop playing cards and draw 1 card for each play you have left. Your turn then ends.
- **Wandering Bard:** Once per turn, you may discard any number of Goals from your hand and draw that many cards.
- **Fortune Teller:** Once per turn, you may take the top card of the deck and play it at once. It does not count as one of your plays.
- **Empty Pockets:** If you start your turn with no cards in hand, draw 3 cards before your normal draw.
- **Tavern Night:** If any player has Ale or Lute in front of them, each player draws 1 extra card and plays 1 extra card on their turn.

**How far Fortune's Wheel reaches (exact rule):**
- Fortune's Wheel changes only numerals (digits) printed on other New Rules and on Actions.
- Card text writes quantities as numerals: "Draw 2", "+1 card", "Draw 3, play 2".
- Card text writes target counts as words, and words never change: "one Keeper", "two Goals", "half", "each player".
- Changed numerals in this set:
  - Draw, Play, Hand Limit, and Keeper Limit rules.
  - The "+1" on Royal Favor, Alms for the Poor, and Tavern Night (it becomes +2).
  - The "3" on Empty Pockets.
  - Royal Bounty (draw 4, play 3), Scouting Party (draw 3, play all 3), and Lucky Find (draw 4).
- Not changed:
  - Double Quest stays at two Goals. The Goal model is always 1 or 2 slots.
  - Feast for All, Pillage, Burn It Down, Pickpocket, Sleight of Hand, Fortune Teller, Wandering Bard, Cut the Red Tape, and all other target counts.
  - The "5" on Dragon's Hoard (a Goal) and the "1" on the Basic Rules card.
- With Fortune's Wheel, "Deeds Unbound" stays "play all".

### 6.6 Actions (22)

Play an Action, do what it says, then discard it.

1. **Peasant Revolt:** Swap your whole hand with another player's hand.
2. **Pillage:** Take one Keeper from another player and put it in front of you.
3. **Fair Trade:** Swap one of your Keepers with one Keeper of another player.
4. **Royal Edict:** Discard all New Rules. Only the Basic Rules stay.
5. **Jester's Prank:** Discard one New Rule of your choice.
6. **Burn It Down:** Discard one Keeper from in front of any player.
7. **Changing of the Guard:** All players pass their hand to the next player. You choose left or right.
8. **Second Wind:** Take another turn after this turn ends.
9. **Feast for All:** Draw 1 card for each player. Give 1 of these cards to each player, yourself included. You choose who gets which card.
10. **Royal Bounty:** Draw 3 cards. Play 2 of them and discard the last one.
11. **Scouting Party:** Draw 2 cards and play both of them.
12. **Lucky Find:** Draw 3 cards.
13. **Encore!:** Take one Action or New Rule from the discard pile and play it at once.
14. **Clean Slate:** Discard your hand, then draw the same number of cards.
15. **Pickpocket:** Take one card at random from another player's hand and play it at once.
16. **Clean the Stables:** Shuffle the discard pile into the deck.
17. **Lift the Embargo:** Discard all Hand Limit and Keeper Limit rules.
18. **Cut the Red Tape:** If there are New Rules in play, discard half of them (round down). You choose which.
19. **Sleight of Hand:** Take any one card in play (a Keeper, Creeper, Goal, or New Rule) into your hand.
20. **Redistribute the Riches:** Collect all Keepers in play, shuffle them, and deal them out one at a time. Start with you and go clockwise.
21. **Holy Water:** Discard one Creeper of your choice from in front of any player.
22. **Pass the Plague:** Move one Creeper from in front of you to in front of another player.

Total: 1 + 20 + 4 + 30 + 24 + 22 = 101 cards.

## 7. Game rules for the engine

These rules settle how cards interact. The engine follows them exactly.

### 7.1 Setup

- Shuffle all cards except the Basic Rules card. Put the Basic Rules card on the table.
- Deal 3 cards to each player. Creepers go in front of the player at once, and the player draws a replacement.
- The first player is chosen at random. Play goes clockwise in seat order.
- At the start there is no Goal in play. Nobody can win until a Goal is played.

### 7.2 Turn order

1. **Start of turn effects:** Plague, then Empty Pockets.
2. **Draw:** draw the number of cards from the current Draw rule. Add bonuses (Alms for the Poor, Tavern Night). Apply Fortune's Wheel.
3. **Play:** play cards until you reach the Play number (with Royal Favor and Tavern Night bonuses), or until your hand is empty. Optional once-per-turn rules (Wandering Bard, Fortune Teller, Barter) can be used during this step.
4. **End of turn:** discard down to the Hand Limit, then discard Keepers down to the Keeper Limit. The player chooses which cards to discard.
5. **Next turn:** go to the next player, or the same player again if Second Wind was played.

### 7.2a Counting plays

- Plays are required. If you have cards in hand, you must keep playing until you reach the Play number. "End turn" is available only when you reach the Play number or your hand is empty. Barter is the only way to stop early.
- Only cards that you play from your hand as a normal play count toward your plays.
- Cards played because an Action or a rule says so do not count. This covers Royal Bounty, Scouting Party, Encore!, Pickpocket, and Fortune Teller.
- Blindfolded Joust applies only to your first normal play from your hand each turn.
- The UI shows "Played X / Y" with normal plays only.

### 7.3 Rule changes during a turn

- If the Draw number goes up during your turn, draw the difference at once. If it goes down, nothing happens.
- If the Play number goes down below the number of cards you already played, your turn ends at once (after end of turn limits).
- When a Hand Limit or Keeper Limit enters play, all other players apply it at once. The current player applies it at the end of their turn.
- "Deeds Unbound" means you must play your whole hand, including cards you draw during the turn.

### 7.4 Winning

- Check for a win after each change to the game state, on any player's turn.
- A player wins when they meet the current Goal and have no Creepers, unless the Goal names that Creeper.
- With Double Quest, meeting either Goal wins.
- If more than one player meets a Goal at the same time, the current player wins if they meet it. If not, check players in turn order starting after the current player. The first one who meets it wins. (Designer call, see section 13.)

### 7.5 Empty deck

- If the deck is empty when a player must draw, shuffle the discard pile into a new deck.
- If the deck and the discard pile are both empty, the player draws nothing.

### 7.6 Choices and other players

Many cards need a choice (a target player, a card, a direction). Some need choices from other players. The engine models each choice as a **prompt** (section 8.3). The game pauses until the prompt is answered.

### 7.7 Infinite loops

- "Second Wind" played from "Encore!" or "Pickpocket" works normally.
- The engine must stop chains that do not end. A turn can contain at most 200 engine steps. If it reaches this number, the engine ends the turn and writes a log entry. A test must cover this.

## 8. Architecture

### 8.1 Overview

```
Browser (React)  --calls-->  Edge Functions (Deno, rules engine)  --writes-->  Postgres
       ^                                                                          |
       +-------------------- Supabase Realtime (own view only) <-----------------+
```

- The rules engine is pure TypeScript. It has no network code and no database code. Input: game state and a move. Output: a new game state or an error.
- The same engine module is used by the Edge Functions (the referee) and by the browser (only to grey out cards that cannot be played). The server always decides.
- Location of the shared module: `supabase/functions/_shared/rules/`. The web app imports it with a Vite path alias. Reason: Supabase bundles Edge Functions from the `supabase/functions` folder. The builder must check that the import works for both sides during the first milestone.

### 8.2 Data model

All tables have RLS enabled.

| Table | Content | Who can read | Who can write |
|---|---|---|---|
| `rooms` | id, code (5 letters), host user id, status (`lobby`, `playing`, `finished`), settings (turn timer), created time | Room members | Edge Functions only |
| `room_players` | room id, user id, display name, seat, connected flag, last seen time | Room members | Edge Functions only |
| `games` | room id, full state (JSON), version number, updated time | Nobody (service role only) | Edge Functions only |
| `player_views` | game id, user id, view (JSON), version number | Only the row where user id = `auth.uid()` | Edge Functions only |
| `game_log` | game id, sequence number, public log entry | Room members | Edge Functions only |

A player view has the player's own hand, the number of cards in each other hand, all cards in play, the rules, the goals, the deck size, the discard pile, whose turn it is, any prompt for this player, who the game waits on, and the earliest deadline of all open prompts (so any player can claim a timeout). It never has other hands or the deck order.

The public log must not show hidden card names. Example: "Ana drew 2 cards". It does not say which cards.

### 8.3 Edge Functions

| Function | Does |
|---|---|
| `create-room` | Makes a room and a 5-letter code. The caller becomes host. |
| `join-room` | Adds a player to a lobby. Maximum 8 players. Names must be unique in the room. |
| `start-game` | Host only. Needs 2 to 8 players. Makes the initial state and all views. |
| `play-move` | Checks and applies one move. Moves: play a card, answer a prompt, use an optional rule, end turn. |
| `claim-timeout` | Any player can call it after a deadline passes. The server checks the deadline and resolves the timeout (see Timeouts below). |
| `leave-room` | Removes a player in the lobby. In a game, it marks the player as gone (section 8.5). |
| `rematch` | Host only. Starts a new game in the same room with the same players. |

Each move includes the version number the client last saw. The function updates the `games` row only where the version still matches. If it does not match, the function returns an error, and the client reloads its view. This stops two moves from conflicting.

Prompts:
- When a card needs a choice, the state gets a `pending` list. Each entry has the player who must answer, the prompt type, the options, and a deadline (if the turn timer is on).
- The list can have more than one entry at the same time. Example: a new Hand Limit gives each other player who is over the limit a discard prompt. These players answer in parallel, in any order.
- Players can get prompts outside their own turn: limit discards, Feast for All (no choice needed by receivers), Double Quest leaving play, and any Action that asks a target player to choose.
- The game continues only when the `pending` list is empty. Only `play-move` with an answer to a pending prompt can remove an entry.
- The UI shows each player their own prompt, and it shows "Waiting for Ana, Ben..." to others.

Timeouts (only when the turn timer is on):
- Each prompt has its own deadline. A player who is not the current player gets 1 minute for an off-turn prompt.
- While the game waits for other players' prompts, the current player's turn timer pauses. It starts again when all off-turn prompts are answered.
- When a deadline passes, any player can call `claim-timeout`. The server answers each late prompt with a random legal choice.
- If the current player's turn deadline passes, the server answers all open prompts at random, finishes any Action in progress with random legal choices (for example, Royal Bounty plays 2 random drawn cards), applies end-of-turn limits at random, and ends the turn.

### 8.4 Realtime

- Each client listens to changes on its own `player_views` row and to new `game_log` rows. RLS applies to these changes, so a client gets only its own view.
- Presence on a room channel shows who is online.
- Supabase free tier limits are far above the needs of a 6-player game. The builder must check the current limits during setup.

### 8.5 Identity, reconnect, and leaving

- Players use Supabase anonymous sign-in. The session stays in the browser storage, so a page reload keeps the same player.
- Anonymous sign-in has a rate limit per IP address. This is not a problem for friends, but a test with many browsers on one machine can reach it.
- Reconnect: on page load, the client reads its view and subscribes again.
- If a player is gone for more than 10 minutes during a game, any connected player can remove them. Their hand, Keepers, and Creepers go to the discard pile, and play continues.
- If the host is gone or leaves, the host role passes to the next connected player in seat order.
- If the removed player is the current player, their turn ends, and play goes to the next player.
- Any prompts that the removed player owes are cancelled.
- If fewer than 2 players are left, the game ends with no winner. The end screen says "Not enough players" and shows Rematch.
- With no turn timer, a game can wait for a slow player. Removal after 10 minutes gone is the only way to stop a stall from a player who left.

### 8.6 Turn timer

- Room setting: off (default), 60 seconds, or 120 seconds.
- The deadline is stored in the game state. The browser shows a countdown.

## 9. Frontend

### 9.1 Stack

- React, Vite, and TypeScript.
- Framer Motion for card animations: draw, play, discard, rule change, and win.
- Zustand for client state (builder call).
- `@supabase/supabase-js` for auth, function calls, and Realtime.
- Short sound effects with the browser Audio API. A mute button saves its setting in local storage.

### 9.2 Screens

- **Home:** "Create room" and "Join room" (enter a code). Name field.
- **Lobby (`/r/:code`):** player list, copy link button, turn timer setting (host), Start button (host).
- **Table:** see the sketch below.
- **End:** winner, the winning cards, Rematch (host), Leave.

```
+--------------------------------------------------------------+
| Floww  Room KNGHT                          Timer 0:42  [mute] |
|        (B) Ben  3 cards  [Torch][Sword]   (C) Cara 5 cards ... |
|  .----------------------- felt table -----------------------. |
| (  [Charter]   [ New Rules ......... ]   [ Goal ]  Deck Disc )|
|  '----------------------------------------------------------' |
|        Your turn   Draw 2   Play 1   Played 0 of 1  [End turn] |
|  In front of you        Your hand (fanned)          Game log   |
|  [Ale][Plague]     [card][card][card][card][card]   ........   |
+--------------------------------------------------------------+
```

- Table areas, each with its own label and frame:
  - **Game start:** the Basic Rules card sits alone in the middle of the table. The Goal area shows "No Goal yet".
  - **When the first New Rule is played:** the Basic Rules card moves to a **Charter** area on the left. **New Rules** get their own area in the middle. The **Goal** has its own area to the right of the New Rules (two Goals with Double Quest). The deck and the discard pile are on the right.
- **Actions:** when anyone plays an Action, every player sees it large in the centre over a darkened table ("Ben plays an Action"), while it resolves. Its prompts appear for the player who must choose; others see "Waiting for Ben to choose...". When it is done, the card flies to the discard pile.
- Opponents: a round badge with their initial, name, number of cards in hand, and small chips (icon and name) for their Keepers and Creepers.
- Click or tap a card to see it large.
- Cards you cannot play now are greyed out, with the reason on hover.
- Prompts appear as a modal over the table. Other players see "Waiting for Ana to choose..."
- Keyboard play: Tab to a card, Enter to play it.
- Layout: desktop first. It must work on tablets. On phones it must be playable in landscape mode, as best effort.

### 9.3 Card face

```
+---------------------------+
| KEEPER            [icon]  |  type banner, type color
|                           |
|   +-------------------+   |
|   |                   |   |  art box 4:3
|   |   art or icon     |   |
|   |                   |   |
|   +-------------------+   |
|                           |
|         SWORD             |  title, IM Fell English
|  Short card text here.    |  body, EB Garamond
|                           |
+---------------------------+
```

- Card ratio: 5:7.
- The frame is drawn in CSS and SVG: parchment fill, rounded corners, a gold border, and a type banner in the type color.
- Every card has an illustration in the art box (simple ink-style SVG in the type color until hand-drawn art replaces it):
  - Keepers and Creepers: their own object (bread, lute, sword, goose, and so on).
  - Goals: the icons of the cards they need, joined by "+" (Charge! shows a sword + a chariot).
  - New Rules: a picture of what the rule does, with a number badge. Draw rules show a card leaving the deck, Play rules show a card being played, limit rules show the limited cards, each with the rule's number ("2", or "+1" for a bonus such as Royal Favor). The badge shows the rule's total, not an increase, unless the rule is a bonus.
  - Actions: a picture of what the action does (Fair Trade shows two arrows swapping).
- Card text on the face is short and plain:
  - Keepers and Creepers keep their short funny line.
  - Goals show only what they need: "Sword + Chariot".
  - New Rules and Actions show a short effect ("Draw 2", "Keeper limit 2", "Swap a Keeper with a player"), with color-coded words.
  - The full rules text from the card data shows when a player opens the card large.
- The short face text, icons and badges live in the web app's card face data (`src/cards/faces.ts`), keyed by card id, so the rules engine's card text does not change.

### 9.4 Art slot for hand-drawn art later

- Each card in the card data file has an optional `art` field.
- Art files go in `src/art/<card-id>.png` (or `.svg`, `.webp`). At build time, Vite `import.meta.glob` finds all files in that folder. If a file exists for a card, the card shows it in the art box. If not, the card shows the code icon. The owner does not need to change any code.
- Note: the earlier chat said `public/art/`. The folder is `src/art/`, because Vite can find files there at build time with no extra requests.
- Art box size: 600 x 450 px (4:3). Safe area: 30 px inside each edge. Transparent background is allowed.
- The repo includes `docs/art-template.png` and `docs/art-template.svg` with the art box, safe area, and a sample card frame.
- Painted art and code icons can be mixed in one game.

## 10. Repository layout

```
floww/
  docs/
    design.md
    art-template.png
    art-template.svg
  src/                      web app
    art/                    hand-drawn art (empty at first)
    cards/                  card face components and SVG icons
    screens/
    state/
  supabase/
    migrations/             SQL for tables and RLS
    functions/
      _shared/rules/        rules engine and card data (shared)
      create-room/
      join-room/
      start-game/
      play-move/
      claim-timeout/
      leave-room/
      rematch/
  tests/
    rules/                  Vitest unit tests
    e2e/                    Playwright tests
```

## 11. Testing

- **Unit tests (Vitest):** at least one test for each of the 101 cards. Tests for each interaction in section 7, for example Fortune's Wheel with each number card, Double Quest when it leaves play, and the Play number going down in a turn.
- **Property tests (fast-check):** play thousands of random games with random legal moves. After each step, check that:
  - the total is always 101 cards,
  - no card is in two places,
  - the game never stalls without a prompt or a legal move,
  - views never have hidden information.
- **Data tests:** Goal balance (section 6.4), unique card ids, and each card has text.
- **Security tests:** a client cannot read `games` or another player's `player_views` row. Run them against a local Supabase instance (`supabase start`).
- **End-to-end tests (Playwright):** 3 browser contexts play a short game against local Supabase.

## 12. Milestones

1. **Rules engine:** all 101 cards, prompts, and the full unit and property tests. No UI.
2. **Backend:** Supabase project, migrations, RLS, Edge Functions, security tests.
3. **Core UI:** home, lobby, table, card faces with code icons, prompts.
4. **Polish:** animations, sound, game log, turn timer, reconnect, rematch, art slot and templates.
5. **Playtest:** games with friends, balance changes to the card data, bug fixes.
6. **Deploy:** Vercel production site connected to the `floww` Supabase project.

## 13. Calls made by the designer (the owner can change them)

- Frontend stack (React, Vite, TypeScript, Framer Motion, Zustand).
- All card names and the exact mechanics in section 6.
- Creeper effects, and that Creepers do not count for Keeper Limits.
- Tie rule for winning (section 7.4).
- Turn step limit of 200 (section 7.7).
- Any connected player can remove a player gone for 10 minutes. Host passes to the next connected player. Fewer than 2 players ends the game with no winner.
- Fortune's Wheel changes numerals only. Double Quest is always two Goals at most.
- A Creeper is never in a hand.
- Plays are required. Plays forced by Actions or rules do not count.
- Parallel prompts. Off-turn prompts time out after 1 minute when the timer is on.
- Timer options: off, 60 s, 120 s.
- Art folder `src/art/` and art size 600 x 450 px.
- Palette and fonts (section 5).

## 14. Left to the builder

- Final card text wording, in the Floww voice, within the mechanics above.
- The SVG icon designs.
- Sound effect sources (must be free to use, for example CC0).
- Exact animation timing.
- Exact JSON shape of the state and views.
