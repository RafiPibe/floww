# Floww Rules Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete, tested Floww rules engine for all 101 cards, with no UI and no network code.

**Architecture:** One pure TypeScript module in `supabase/functions/_shared/rules/`. The game state is a plain JSON object. A resumable effect stack runs card effects, and the stack pauses when a prompt needs an answer. All randomness comes from a seeded RNG that is stored in the state, so a game replays the same way from the same seed and moves. Milestone 2 (Edge Functions) and milestone 3 (React UI) import this module.

**Tech Stack:** TypeScript 5 (strict), Vitest, fast-check. No runtime dependencies.

**Spec:** `docs/design.md`. Read sections 6, 7, 8.3 (Prompts, Timeouts), and 8.5 before you start any task.

## Global Constraints

- The rules module has zero runtime dependencies. It must run in Deno (Supabase Edge Functions) and in the browser (Vite).
- Imports inside the rules module use relative paths with the `.ts` extension (Deno needs them). `tsconfig.json` sets `"allowImportingTsExtensions": true` and `"noEmit": true`.
- `GameState` must be JSON-serializable: no functions, classes, `Map`, `Set`, `Date`, or `undefined` values. A round trip through `JSON.parse(JSON.stringify(s))` must give an equal value.
- Never call `Math.random()` or `Date.now()` inside the module. Randomness uses `rng.ts`. The caller passes time as `now: number` (ms since epoch).
- Card count is exactly 101: 1 basic, 20 keepers, 4 creepers, 30 goals, 24 rules, 22 actions.
- Card ids use type prefixes: `basic-rules`, `k-<name>`, `c-<name>`, `g-<name>`, `r-<name>`, `a-<name>`, in kebab case. Examples: `k-jesters-hat`, `g-charge`, `r-muster-two`, `a-encore`. Art files later use the same ids.
- Card names and mechanics are exactly as in spec section 6. Card text is original and must not copy Fluxx wording. Quantities in card text are numerals. Target counts are words (spec 6.5).
- Engine step cap: 200 effect steps per turn (spec 7.7).
- Off-turn prompt timeout: 60000 ms. Turn timer values: `null`, 60000, 120000.
- Player removal threshold (10 minutes) is checked by the backend, not the engine. The engine only exposes `removePlayer`.
- A Creeper is never in a hand (spec 6.3).
- Use the test helper `scenario()` (Task 3) for all engine tests. Do not build `GameState` objects by hand in tests.

## Review Focus

1. **An Action with no valid target** (Pillage when no other player has a Keeper, Fair Trade when you have no Keeper, Holy Water with no Creepers in play, Encore! with no Action or New Rule in the discard pile): the Action goes to the discard pile, nothing else happens, and no prompt is created. Tests are in Tasks 9, 10, and 11.
2. **Deck and discard pile both empty during a multi-card Action** (Royal Bounty, Scouting Party, Feast for All): the Action uses only the cards it got. Royal Bounty plays at most 2 (or all, if fewer) and discards the rest. Feast for All gives cards in seat order until they run out. Tests are in Task 11.
3. **A player is removed while they owe a prompt inside another player's Action** (for example, an off-turn Hand Limit discard): their prompt is cancelled, the Action continues, and the game does not stall. Test is in Task 12.
4. **Hand swaps with empty hands** (Peasant Revolt and Changing of the Guard when one or more hands are empty): the swap still happens, and empty hands move like any other hand. Test is in Task 9.
5. **Second Wind played more than once in a turn** (directly, and through Encore!): each one adds one extra turn, and the extra turns happen one after another. Test is in Task 11.

---

## File Structure

```
floww/
  package.json
  tsconfig.json
  vitest.config.ts
  supabase/functions/_shared/rules/
    index.ts          public API, re-exports only
    types.ts          all shared types
    rng.ts            seeded RNG
    cards/
      basic.ts  keepers.ts  creepers.ts  goals.ts  rules.ts  actions.ts
      index.ts        CARDS registry and ALL_CARD_IDS
    setup.ts          createGame
    zones.ts          moving cards between zones, drawCards, creeper placement and passive checks
    numbers.ts        effective numbers (draw, play, limits, bonuses, Fortune's Wheel)
    win.ts            checkWin
    prompts.ts        createPrompt, validateAnswer, randomAnswer
    engine.ts         applyMove, effect loop, step cap, win check after each step
    turn.ts           startTurn, endTurn, limit enforcement, required plays
    newRules.ts       playing and removing New Rules and Goals
    optional.ts       Blindfolded Joust, Barter, Wandering Bard, Fortune Teller
    actions/
      registry.ts     ACTION_HANDLERS map
      targets.ts      Peasant Revolt, Pillage, Fair Trade, Burn It Down, Changing of the Guard,
                      Sleight of Hand, Redistribute the Riches, Holy Water, Pass the Plague
      ruleActions.ts  Royal Edict, Jester's Prank, Lift the Embargo, Cut the Red Tape
      drawActions.ts  Second Wind, Feast for All, Royal Bounty, Scouting Party, Lucky Find,
                      Encore!, Clean Slate, Pickpocket, Clean the Stables
    view.ts           toPlayerView, legalMoves
    timeout.ts        resolveTimeout, timer pause logic
    removal.ts        removePlayer
tests/rules/
  helpers.ts          scenario() builder, countAllCards()
  rng.test.ts  cards.test.ts  zones.test.ts  numbers.test.ts  win.test.ts
  engine.test.ts  turn.test.ts  newRules.test.ts  optional.test.ts
  actions.targets.test.ts  actions.rules.test.ts  actions.draw.test.ts
  view.test.ts  timeout.test.ts  removal.test.ts  property.test.ts
```

## Core Types (defined in Task 1, used by all tasks)

```ts
// types.ts
export type PlayerId = string;
export type CardId = string;
export type CardType = 'basic' | 'keeper' | 'creeper' | 'goal' | 'rule' | 'action';
export type RuleGroup = 'draw' | 'play' | 'hand-limit' | 'keeper-limit';

export type GoalReq =
  | { kind: 'pair'; cards: [CardId, CardId] }          // may include one creeper id
  | { kind: 'keeper-count'; min: number };             // Dragon's Hoard: min 5

export interface CardDef {
  id: CardId;
  type: CardType;
  name: string;
  text: string;
  numbers?: number[];      // printed numerals that Fortune's Wheel raises, in text order
  group?: RuleGroup;       // only for grouped New Rules
  playAll?: boolean;       // only Deeds Unbound
  goal?: GoalReq;          // only goals
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  hand: CardId[];
  inPlay: CardId[];        // keepers and creepers in front of the player
  removed: boolean;
}

export interface TurnState {
  player: PlayerId;
  phase: 'start' | 'play' | 'end';
  plays: number;               // normal plays only (spec 7.2a)
  drawnFromRule: number;       // cards drawn by the Draw rule this turn (for mid-turn increases)
  usedOnce: Array<'wandering-bard' | 'fortune-teller'>;
  firstPlayDone: boolean;      // for Blindfolded Joust
  extraTurns: number;          // Second Wind count still owed to this player
  steps: number;               // effect steps this turn (cap 200)
  deadline: number | null;     // ms epoch, null when no timer or paused
  pausedRemainingMs: number | null;
}

export type PromptKind =
  | 'choose-player' | 'choose-cards' | 'choose-direction'
  | 'assign-cards' | 'discard-to-limit' | 'choose-goal-to-keep' | 'plague-discard';

export interface Prompt {
  id: number;
  player: PlayerId;
  kind: PromptKind;
  options: string[];          // card ids, player ids, or 'left' | 'right'
  min: number;
  max: number;
  targets?: PlayerId[];       // assign-cards only: answer[i] is the card for targets[i]
  resume: { handler: string; data: Record<string, unknown> }; // what runs on answer
  deadline: number | null;
}

export type Effect = { t: string; [k: string]: unknown };   // JSON-only payload

export interface LogEntry { seq: number; text: string; private?: { player: PlayerId; text: string } }

export interface GameState {
  version: number;
  rng: number;                 // RNG state
  players: PlayerState[];      // seat order, clockwise
  deck: CardId[];              // index 0 is the top
  discard: CardId[];
  rules: CardId[];             // New Rules in play (the basic rules card is not listed)
  goals: CardId[];             // 0, 1, or 2 goals
  staging: CardId[];           // cards drawn by an Action that wait for a choice (owned by turn.player)
  turn: TurnState;
  stack: Effect[];             // last element runs next
  pending: Prompt[];
  nextPromptId: number;
  winner: PlayerId | null;
  ended: null | 'win' | 'not-enough-players';
  log: LogEntry[];
  settings: { turnTimerMs: number | null };
}

export type Move =
  | { type: 'play'; card: CardId }
  | { type: 'play-random' }                                   // Blindfolded Joust first play
  | { type: 'answer'; promptId: number; choice: string[] }
  | { type: 'use'; rule: 'barter' | 'wandering-bard' | 'fortune-teller' }
  | { type: 'end-turn' };

export type EngineError =
  | 'game-over' | 'not-your-turn' | 'card-not-in-hand' | 'must-answer-prompt'
  | 'prompt-not-found' | 'invalid-choice' | 'plays-remaining' | 'no-plays-left'
  | 'rule-not-in-play' | 'once-per-turn-used' | 'must-play-random' | 'player-removed';

export type MoveResult = { ok: true; state: GameState } | { ok: false; error: EngineError };

export interface PlayerView {
  me: PlayerId;
  hand: CardId[];
  players: Array<{ id: PlayerId; name: string; handCount: number; inPlay: CardId[]; removed: boolean }>;
  rules: CardId[];
  goals: CardId[];
  deckCount: number;
  discard: CardId[];
  staging: CardId[] | null;     // only for turn.player, else null
  turn: { player: PlayerId; plays: number; playLimit: number | 'all'; drawCount: number; deadline: number | null };
  myPrompts: Prompt[];
  waitingOn: PlayerId[];
  winner: PlayerId | null;
  ended: GameState['ended'];
  version: number;
}
```

---

### Task 1: Project scaffold, types, and seeded RNG

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`
- Create: `supabase/functions/_shared/rules/types.ts` (exact content: Core Types above)
- Create: `supabase/functions/_shared/rules/rng.ts`
- Create: `supabase/functions/_shared/rules/index.ts`
- Test: `tests/rules/rng.test.ts`

**Interfaces:**
- Produces: `nextFloat(s: GameState): number` (in [0, 1), advances `s.rng`), `randInt(s: GameState, n: number): number` (0..n-1), `shuffle<T>(s: GameState, arr: T[]): void` (Fisher-Yates in place), `seedRng(seed: number): number`. All mutate `s.rng`.

- [ ] **Step 1: Init repo and tooling.** Run `git init`, then `npm init -y`, then `npm i -D typescript vitest fast-check @types/node`. Set `"type": "module"` and scripts `"test": "vitest run"`, `"typecheck": "tsc --noEmit"`. In `tsconfig.json` set `strict`, `noUncheckedIndexedAccess`, `allowImportingTsExtensions`, `noEmit`, `target: ES2022`, `module: ESNext`, `moduleResolution: Bundler`. `.gitignore`: `node_modules`, `dist`, `.env*`.

- [ ] **Step 2: Write the failing tests** in `tests/rules/rng.test.ts`:

```ts
test('same seed gives same sequence', () => {
  const a = { rng: seedRng(42) } as GameState, b = { rng: seedRng(42) } as GameState;
  expect([nextFloat(a), nextFloat(a), nextFloat(a)]).toEqual([nextFloat(b), nextFloat(b), nextFloat(b)]);
});
test('different seeds differ', () => { /* seeds 1 and 2: first 3 floats not all equal */ });
test('randInt stays in range', () => { /* 1000 calls of randInt(s, 6) all in 0..5, and all 6 values seen */ });
test('shuffle keeps all items and is deterministic', () => {
  /* shuffle [0..99] with seed 7 twice from fresh states: same order, sorted equals 0..99, not identity */
});
```

- [ ] **Step 3: Run** `npx vitest run tests/rules/rng.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 4: Implement `rng.ts`** with mulberry32. The state is a 32-bit unsigned int in `s.rng`. `seedRng(seed)` returns `seed >>> 0`.

- [ ] **Step 5: Run tests and typecheck.** `npx vitest run tests/rules/rng.test.ts && npm run typecheck`. Expected: PASS, no type errors.

- [ ] **Step 6: Commit.** `git add -A && git commit -m "chore: scaffold rules engine, types, seeded rng"`

---

### Task 2: Card data (101 cards)

**Files:**
- Create: `supabase/functions/_shared/rules/cards/{basic,keepers,creepers,goals,rules,actions,index}.ts`
- Test: `tests/rules/cards.test.ts`

**Interfaces:**
- Produces: `CARDS: Record<CardId, CardDef>`, `ALL_CARD_IDS: CardId[]` (101 ids, basic first), `card(id: CardId): CardDef` (throws on unknown id), `isType(id: CardId, t: CardType): boolean`.

Data rules (from spec 6):
- Keepers, Creepers, Goals, Actions: names exactly as spec 6.2 to 6.6. Ids are kebab case of the name with the type prefix, without punctuation: `g-charge`, `a-encore`, `k-jesters-hat`, `g-alchemists-gold`.
- Goals: `goal` field from spec 6.4. `g-slay-the-dragon` is `pair ['k-sword','c-dragon']`. `g-dragons-hoard` is `keeper-count, min 5`.
- New Rules: `group` and `numbers` set as follows. Draw: `r-muster-two` [2] to `r-muster-five` [5]. Play: `r-two-deeds` [2], `r-three-deeds` [3], `r-four-deeds` [4], `r-deeds-unbound` with `playAll: true` and no numbers. Hand Limit: `r-lean-winter` [0], `r-paupers-purse` [1], `r-merchants-satchel` [2]. Keeper Limit: `r-small-keep` [2], `r-modest-manor` [3], `r-grand-estate` [4]. Ungrouped with numbers: `r-royal-favor` [1], `r-alms-for-the-poor` [1], `r-tavern-night` [1, 1], `r-empty-pockets` [3]. Ungrouped without numbers: `r-fortunes-wheel`, `r-double-quest`, `r-blindfolded-joust`, `r-barter`, `r-wandering-bard`, `r-fortune-teller`.
- Actions with numbers: `a-royal-bounty` [3, 2], `a-scouting-party` [2], `a-lucky-find` [3]. All others have none.
- Text: write original, short text for each card. Numerals only for the values in `numbers`. Target counts as words.

- [ ] **Step 1: Write the failing tests:**

```ts
test('exactly 101 unique cards', () => {
  expect(ALL_CARD_IDS).toHaveLength(101);
  expect(new Set(ALL_CARD_IDS).size).toBe(101);
});
test('type counts', () => {
  const n = (t: CardType) => ALL_CARD_IDS.filter(id => CARDS[id]!.type === t).length;
  expect([n('basic'), n('keeper'), n('creeper'), n('goal'), n('rule'), n('action')]).toEqual([1, 20, 4, 30, 24, 22]);
});
test('ids follow prefix rule', () => { /* /^(basic-rules|[kcgra]-[a-z0-9]+(-[a-z0-9]+)*)$/ and prefix matches type */ });
test('every card has non-empty name and text', () => {});
test('goal pairs reference existing keeper or creeper ids', () => {});
test('each keeper appears in 2 to 4 goals', () => {
  /* counts: k-sword 4, k-gold 4, k-horse 4; k-ale, k-bread, k-banner, k-jesters-hat, k-quill, k-dragon-egg 2; the other 11 are 3 */
});
test('every numeral listed in numbers appears in text', () => { /* for each n in numbers: text includes String(n) */ });
test('grouped rules', () => { /* draw 4, play 4, hand-limit 3, keeper-limit 3 */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/rules/cards.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write the six card files and `cards/index.ts`.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -am "feat(rules): add 101-card data set"` (use `git add -A` first).

---

### Task 3: Setup, zones, drawing, and Creepers

**Files:**
- Create: `setup.ts`, `zones.ts`
- Create: `tests/rules/helpers.ts`
- Test: `tests/rules/zones.test.ts`

**Interfaces:**
- Consumes: Task 1 RNG, Task 2 `CARDS`, `card`, `isType`.
- Produces:
  - `createGame(players: Array<{ id: PlayerId; name: string }>, opts: { seed: number; turnTimerMs: number | null; now: number }): GameState`. Throws if players are fewer than 2 or more than 6.
  - `drawCards(s: GameState, p: PlayerId, n: number, to: 'hand' | 'staging'): CardId[]`. Returns the cards that went to `to`. Creepers go to `inPlay` of `p` and are replaced (spec 6.3). Reshuffles the discard pile into the deck when the deck is empty. Stops early if both are empty.
  - `placeCardFor(s, p, id)`: puts a card that "would go to a hand" into the hand, or into `inPlay` if it is a Creeper (no replacement).
  - `applyCreeperPassives(s: GameState): void`. Taxes with Gold in the same `inPlay`: both to discard. Curse with Potion: Curse to discard.
  - `findCard(s, id): { zone: 'hand' | 'inPlay' | 'deck' | 'discard' | 'rules' | 'goals' | 'staging' | 'basic'; player?: PlayerId }` and `removeFromZone(s, id): void`.
  - `activePlayers(s): PlayerState[]` (not removed, seat order). `nextPlayer(s, p): PlayerId`.
  - Test helpers: `scenario(spec: { players?: PlayerId[]; turn?: PlayerId; hands?: Record<PlayerId, CardId[]>; inPlay?: Record<PlayerId, CardId[]>; rules?: CardId[]; goals?: CardId[]; deckTop?: CardId[]; discard?: CardId[]; phase?: TurnState['phase']; plays?: number; timer?: number | null; seed?: number }): GameState`. It places the listed cards. All other cards go to the deck below `deckTop`, in id order. Default players `['a','b','c']`, turn `'a'`, phase `'play'`. Also `countAllCards(s): number` and `cardLocations(s): Map<CardId, number>`.

- [ ] **Step 1: Write the failing tests:**

```ts
test('createGame deals 3 cards to each player and puts no creeper in a hand', () => {
  const s = createGame([{id:'a',name:'A'},{id:'b',name:'B'}], { seed: 1, turnTimerMs: null, now: 0 });
  for (const p of s.players) {
    expect(p.hand).toHaveLength(3);
    expect(p.hand.some(id => isType(id,'creeper'))).toBe(false);
  }
  expect(countAllCards(s)).toBe(101);
  expect(s.goals).toEqual([]); expect(s.rules).toEqual([]);
});
test('createGame first player is chosen by seed', () => { /* seeds 1..20 produce more than one distinct first player */ });
test('drawing a creeper places it and draws a replacement', () => {
  const s = scenario({ deckTop: ['c-plague', 'k-sword'] });
  expect(drawCards(s, 'a', 1, 'hand')).toEqual(['k-sword']);
  expect(s.players[0]!.inPlay).toContain('c-plague');
});
test('creeper drawn to staging is placed and replaced', () => { /* deckTop ['c-curse','k-ale','k-bread'], draw 2 to staging -> staging ['k-ale','k-bread'] */ });
test('empty deck reshuffles discard', () => { /* deck empty, discard ['k-ale','k-bread'] -> draw 1 works, discard empty */ });
test('deck and discard empty: draws nothing', () => {});
test('Taxes and Gold both discarded', () => { /* inPlay a: ['k-gold','c-taxes'] -> both in discard */ });
test('Curse with Potion: curse discarded, potion stays', () => {});
test('placeCardFor creeper goes in front, no replacement', () => {});
```

- [ ] **Step 2: Run** `npx vitest run tests/rules/zones.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `setup.ts`, `zones.ts`, `helpers.ts`.** `createGame`: shuffle the 100 non-basic cards, pick the first player with `randInt`, deal 3 each in seat order starting with the first player (use `drawCards`), set phase `'start'`, push effect `{ t: 'start-turn' }`. Do not run the stack here. Task 6 runs it.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): setup, zones, draw with creepers"`

---

### Task 4: Effective numbers

**Files:**
- Create: `numbers.ts`
- Test: `tests/rules/numbers.test.ts`

**Interfaces:**
- Produces:
  - `num(s: GameState, id: CardId, i?: number): number`. Returns `CARDS[id].numbers[i ?? 0]`, plus 1 if `r-fortunes-wheel` is in `s.rules` and `id !== 'r-fortunes-wheel'`.
  - `drawCount(s, p): number`. Draw rule number or 1, plus Alms (+`num`) if `p` has strictly fewest Keepers, plus Tavern Night (+`num(id,0)`) if any active player has `k-ale` or `k-lute`.
  - `playLimit(s, p): number | 'all'`. `'all'` with Deeds Unbound. Else Play rule number or 1, plus Royal Favor if `p` has strictly most Keepers, plus Tavern Night (`num(id,1)`).
  - `handLimit(s): number | null`, `keeperLimit(s): number | null`.
  - `keeperCount(s, p): number` (Keepers only, Creepers excluded).
  - `emptyPocketsCount(s): number`.

- [ ] **Step 1: Write the failing tests** (table-driven):

```ts
test.each([
  [[], 1], [['r-muster-three'], 3], [['r-muster-three','r-fortunes-wheel'], 4],
])('drawCount with rules %j is %i', (rules, n) => expect(drawCount(scenario({ rules }), 'a')).toBe(n));
test('basic rules 1 is not raised by Fortune\'s Wheel', () => expect(drawCount(scenario({ rules: ['r-fortunes-wheel'] }), 'a')).toBe(1));
test('Lean Winter with Fortune\'s Wheel allows 1', () => expect(handLimit(scenario({ rules: ['r-lean-winter','r-fortunes-wheel'] }))).toBe(1));
test('Alms: only strictly fewest', () => { /* a 0 keepers, b 1, c 1 -> a gets +1; a 0, b 0 -> nobody */ });
test('Royal Favor: only strictly most', () => {});
test('Tavern Night with Lute in play: +1 draw, +1 play; with Fortune\'s Wheel: +2, +2', () => {});
test('Deeds Unbound gives all', () => expect(playLimit(scenario({ rules: ['r-deeds-unbound'] }), 'a')).toBe('all'));
test('keeperCount ignores creepers', () => {});
test('Empty Pockets is 3, with wheel 4', () => {});
```

- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): effective numbers and fortune's wheel"`

---

### Task 5: Win check

**Files:**
- Create: `win.ts`
- Test: `tests/rules/win.test.ts`

**Interfaces:**
- Produces: `meetsGoal(s, p, goalId): boolean` and `checkWin(s: GameState): PlayerId | null`. `checkWin` looks at all goals in `s.goals`. It returns the current player if they meet any goal. If not, it checks active players in seat order starting after the current player. A player with any Creeper cannot win, unless the goal is a pair that names that Creeper and they have no other Creeper.

- [ ] **Step 1: Write the failing tests:**

```ts
test('pair goal met', () => expect(checkWin(scenario({ goals: ['g-sword-and-shield'], inPlay: { b: ['k-sword','k-shield'] } }))).toBe('b'));
test('no goal, no winner', () => {});
test('creeper blocks win', () => { /* b: sword, shield, plague -> null */ });
test('named creeper allows win', () => { /* g-slay-the-dragon, b: k-sword, c-dragon -> 'b' */ });
test('named creeper plus another creeper blocks', () => { /* b: sword, dragon, curse -> null */ });
test("Dragon's Hoard needs 5 keepers, creepers do not count", () => {});
test('double quest: either goal wins', () => {});
test('tie: current player wins, else next in seat order', () => {
  /* turn 'b'; a and c both meet -> 'c'; turn 'a' and a meets -> 'a' */
});
test('removed players never win', () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): win check"`

---

### Task 6: Engine loop, prompts, and playing Keepers and Goals

**Files:**
- Create: `prompts.ts`, `engine.ts`
- Test: `tests/rules/engine.test.ts`

**Interfaces:**
- Consumes: Tasks 3 to 5.
- Produces:
  - `applyMove(s: GameState, p: PlayerId, m: Move, now: number): MoveResult`. Works on a `structuredClone`. On success, `version` is +1, then the engine runs the stack.
  - `runStack(s: GameState, now: number): void`. Loop: stop if `s.ended`, or if `s.pending` is not empty. Pop and execute one effect. Then `applyCreeperPassives`, then `enforceOffTurnLimits` (Task 7), then `checkWin`. Increment `turn.steps`. If `turn.steps` reaches 200: clear the stack and pending, add log `"Turn stopped: too many effects."`, and push `{ t: 'end-turn' }`.
  - `registerEffect(t: string, fn: (s: GameState, e: Effect, now: number) => void): void`. Effect handlers by `t`. Tasks 7 to 12 register their effects.
  - `createPrompt(s, init: Omit<Prompt, 'id' | 'deadline'>, now): Prompt`. Sets the deadline: if `settings.turnTimerMs` is set and `init.player !== turn.player`, deadline = `now + 60000`. Otherwise null (the turn deadline covers it).
  - `validateAnswer(pr: Prompt, choice: string[]): boolean`. Length is in `[min, max]`, every item is in `options`, and there are no duplicates. For `assign-cards`: length is `targets.length`, and it is a permutation of a subset of options.
  - `randomAnswer(s, pr): string[]`. Uses the seeded RNG. Always valid.
  - `registerResume(handler: string, fn: (s, pr: Prompt, choice: string[], now: number) => void)`. On `answer`, the engine removes the prompt and calls the handler named in `pr.resume.handler`.
  - Effect `{ t: 'play-card', player, card, counts: boolean }`: removes the card from where it is (hand or staging or discard), and if `counts`, `turn.plays += 1`. Keeper: to `inPlay` of the player. Goal: Task 7 handles Double Quest. With one slot: replace the old goal (the old goal goes to discard). Rule: calls `playNewRule` (Task 7). Action: pushes `{ t: 'discard-card', card }` first, then calls `ACTION_HANDLERS[card].start` (Tasks 9 to 11). The stack is last-in first-out, so the Action is discarded after all its own effects resolve.

- [ ] **Step 1: Write the failing tests:**

```ts
test('playing a keeper puts it in front and counts a play', () => {
  const s = scenario({ hands: { a: ['k-sword'] } });
  const r = applyMove(s, 'a', { type: 'play', card: 'k-sword' }, 0);
  expect(r.ok && r.state.players[0]!.inPlay).toContain('k-sword');
  expect(r.ok && r.state.turn.plays).toBe(1);
  expect(r.ok && r.state.version).toBe(s.version + 1);
});
test('input state is not mutated', () => {});
test('playing a goal replaces the old one', () => {});
test('playing the winning goal ends the game', () => { /* a has sword+shield, plays g-sword-and-shield -> ended 'win', winner 'a' */ });
test('errors', () => {
  /* not-your-turn; card-not-in-hand; game-over after end; must-answer-prompt when pending exists for a */
});
test('answer with invalid choice is rejected', () => {});
test('step cap ends the turn at 200 steps', () => {
  /* register a test effect that pushes itself; after applyMove, turn.player !== 'a' and log has the stop message */
});
test('validateAnswer and randomAnswer agree', () => {
  /* for 200 random prompts built from fixtures, validateAnswer(pr, randomAnswer(s, pr)) is true */
});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): effect engine, prompts, keepers and goals"`

---

### Task 7: Turn flow, limits, and New Rules

**Files:**
- Create: `turn.ts`, `newRules.ts`
- Test: `tests/rules/turn.test.ts`, `tests/rules/newRules.test.ts`

**Interfaces:**
- Consumes: Tasks 3 to 6.
- Produces (effects registered with `registerEffect`):
  - `start-turn`: resets `TurnState` for `turn.player`. If the timer is on, sets the deadline. Then: Plague (prompt `plague-discard` with options = the player's other `inPlay` cards, min 1, max 1, or discard Plague if there are none). Then Empty Pockets if the hand is empty (`drawCards(emptyPocketsCount)`). Then draw `drawCount` (store it in `drawnFromRule`). Phase becomes `'play'`.
  - `end-turn`: phase `'end'`. Current player discards down to `handLimit`, then Keepers down to `keeperLimit`, with `discard-to-limit` prompts (min = max = the excess). Then the next turn starts: if `extraTurns > 0`, the same player and `extraTurns - 1`. Else `nextPlayer`. Push `start-turn`.
  - `enforceOffTurnLimits(s, now)`: for each active player except `turn.player` who is over a limit and has no open `discard-to-limit` prompt, create one. Each prompt is a separate entry in `s.pending` (parallel, spec 8.3).
  - `end-turn` move rules (in `engine.ts`): reject with `plays-remaining` unless `plays >= playLimit`, or the hand is empty. With `'all'`, only an empty hand allows it.
  - Play limit check: a `play` move with `plays >= playLimit` (not `'all'`) gives error `no-plays-left`.
  - `playNewRule(s, p, id, now)`: if the card has a `group`, discard the old rule of that group. Add it to `s.rules`. Then:
    - Draw rule during the current player's `'play'` phase: if `drawCount > drawnFromRule`, draw the difference and update `drawnFromRule`.
    - A lower Play limit is handled by the general check in the last bullet below.
  - `removeRule(s, id, chooser, now)`: removes a rule from play to the discard pile. If it is `r-double-quest` and there are 2 goals: prompt `chooser` with `choose-goal-to-keep`. If `drawnFromRule` drops, nothing happens.
  - Goal play with Double Quest: if there are already 2 goals, prompt the player with `choose-cards` (options = the 2 old goals, min 1, max 1) to choose the goal to discard. With 0 or 1 goals: add it.
  - After each step: if the current player is in `'play'`, `playLimit` is a number, and `plays` is more than `playLimit`, push `end-turn` (spec 7.3).

- [ ] **Step 1: Write the failing tests** (`turn.test.ts`):

```ts
test('turn start: draw 1 with basic rules', () => {});
test('Plague at start prompts discard of another card; with none, plague is discarded', () => {});
test('order: Plague, then Empty Pockets, then draw', () => { /* empty hand, rules [r-empty-pockets] -> hand 4 after start */ });
test('end-turn rejected while plays remain and hand not empty', () => {});
test('end-turn allowed with empty hand', () => {});
test('no-plays-left when limit reached', () => {});
test('end of turn discards to hand limit then keeper limit via prompts', () => {});
test('Second Wind extra turn: same player starts again', () => { /* set extraTurns 1 then end-turn -> turn.player 'a' */ });
test('turn order skips removed players', () => {});
```

(`newRules.test.ts`):

```ts
test('same group replaces old rule', () => { /* play r-muster-three over r-muster-two -> rules [r-muster-three], discard has r-muster-two */ });
test('Draw rule raised mid-turn draws the difference', () => { /* drawnFromRule 1, play r-muster-three -> 2 more cards */ });
test('Draw rule lowered mid-turn does nothing', () => {});
test('Play limit dropping below plays ends the turn', () => { /* rules [r-four-deeds], plays 3; a plays r-two-deeds as play 4 -> plays 4 > 2 -> turn passes to b */ });
test('new hand limit: other players get parallel discard prompts at once', () => {
  /* b has 4 cards, c has 3; a plays r-paupers-purse -> pending has 2 prompts (b min 3, c min 2); a has none */
});
test('cards given to another player over the limit create a prompt', () => {});
test('Double Quest: third goal asks which old goal to discard', () => {});
test('Double Quest removed with 2 goals: chooser keeps one', () => {});
test('Deeds Unbound: must play whole hand, including cards drawn mid-turn', () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): turn flow, limits, new rules, double quest"`

---

### Task 8: Optional rules

**Files:**
- Create: `optional.ts`
- Test: `tests/rules/optional.test.ts`

**Interfaces:**
- Produces (handled in `applyMove` for `use` and `play-random`):
  - `play-random`: only legal on the first normal play when `r-blindfolded-joust` is in play. In that case `play` gives error `must-play-random`. The engine picks the card with `randInt`.
  - `use barter`: requires `r-barter` in play and the `'play'` phase. Draws (`playLimit - plays`) cards, or the hand size when the limit is `'all'`. Then pushes `end-turn`.
  - `use wandering-bard`: once per turn. Prompt `choose-cards` with options = goals in hand, min 0, max all. Discard them and draw that many. Error `once-per-turn-used`.
  - `use fortune-teller`: once per turn. Draw 1 to staging (a Creeper is placed and the use is spent). Then play it with `counts: false`.
  - Error `rule-not-in-play` if the rule is not in play.

- [ ] **Step 1: Write the failing tests:** one test per rule for the normal case, plus:

```ts
test('Blindfolded Joust only affects the first normal play', () => {});
test('Fortune Teller draws a creeper: placed, use spent, nothing played', () => {});
test('Fortune Teller play does not count toward plays', () => {});
test('Wandering Bard twice in a turn is rejected', () => {});
test('Barter under Deeds Unbound draws hand-size cards', () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): optional once-per-turn rules"`

---

### Task 9: Target Actions

**Files:**
- Create: `actions/registry.ts`, `actions/targets.ts`
- Test: `tests/rules/actions.targets.test.ts`

**Interfaces:**
- Produces: `ACTION_HANDLERS: Record<CardId, { start(s: GameState, p: PlayerId, now: number): void }>`. Each `start` either changes the state at once, or creates prompts with `resume.handler` set to the action id plus a stage, for example `'a-fair-trade:2'`. Resume handlers are registered with `registerResume`.
- Rules for all Actions: "another player" means active players except the actor. If no valid target exists, do nothing (Review Focus 1).

Cards: Peasant Revolt (choose player, swap hands), Pillage (choose a Keeper in front of another player), Fair Trade (stage 1: choose own Keeper; stage 2: choose another player's Keeper), Burn It Down (choose any Keeper in play), Changing of the Guard (choose `left` or `right`; left = pass to the next seat clockwise), Sleight of Hand (choose any Keeper, Creeper, Goal, or New Rule in play; Keepers, Goals, and Rules go to hand; a Creeper goes in front of the actor; removing a rule uses `removeRule` with chooser = actor), Redistribute the Riches (collect Keepers only, shuffle, deal one at a time from the actor clockwise), Holy Water (choose any Creeper in play), Pass the Plague (stage 1: choose own Creeper; stage 2: choose another player).

- [ ] **Step 1: Write the failing tests:** one normal-case test per card (9 tests), plus:

```ts
test.each(['a-pillage','a-fair-trade','a-burn-it-down','a-holy-water','a-pass-the-plague'])(
  '%s with no valid target: discarded, no prompt', (id) => {
  const s = scenario({ hands: { a: [id] } });
  const r = applyMove(s, 'a', { type: 'play', card: id }, 0);
  expect(r.ok && r.state.pending).toEqual([]);
  expect(r.ok && r.state.discard).toContain(id);
});
test('Peasant Revolt and Changing of the Guard with empty hands', () => { /* b empty: swap still happens; counts conserved */ });
test('Sleight of Hand on a creeper puts it in front of actor', () => {});
test('Sleight of Hand on Double Quest with 2 goals prompts actor to keep one', () => {});
test('Pillage that completes a goal for the actor wins at once', () => {});
test('Fair Trade giving Gold to a player with Taxes discards both', () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): target actions"`

---

### Task 10: Rule Actions

**Files:**
- Create: `actions/ruleActions.ts`
- Test: `tests/rules/actions.rules.test.ts`

**Interfaces:**
- Consumes: `removeRule` (Task 7), `ACTION_HANDLERS` (Task 9).
- Cards: Royal Edict (remove all New Rules; with Double Quest and 2 goals the actor keeps one), Jester's Prank (choose one New Rule), Lift the Embargo (remove all `hand-limit` and `keeper-limit` group rules), Cut the Red Tape (`floor(rules.length / 2)`: if 0, do nothing; else `choose-cards` with min = max = that number).

- [ ] **Step 1: Write the failing tests:** one normal-case test per card, plus:

```ts
test('Jester\'s Prank on the Play rule that drops limit below plays ends the turn', () => {});
test('Cut the Red Tape with 1 rule does nothing', () => {});
test('Royal Edict removes Fortune\'s Wheel, numbers drop at once', () => {});
test('Jester\'s Prank with no New Rules: discarded, no prompt', () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): rule actions"`

---

### Task 11: Draw and play Actions

**Files:**
- Create: `actions/drawActions.ts`
- Test: `tests/rules/actions.draw.test.ts`

**Interfaces:**
- Consumes: `drawCards(..., 'staging')`, `play-card` effect with `counts: false`, `num`.
- Cards:
  - Second Wind: `turn.extraTurns += 1`.
  - Feast for All: draw one card per active player to staging. Then `assign-cards` prompt to the actor, with `targets` = active players in seat order starting with the actor, cut to the number of cards drawn. Each card goes to its target with `placeCardFor`.
  - Royal Bounty: draw `num(id,0)` to staging. Prompt `choose-cards` min = max = `min(num(id,1), staging.length)`. Play the chosen cards in the order chosen with `counts: false`. Discard the rest.
  - Scouting Party: draw `num(id,0)` to staging. Play all, in the order the actor chooses (`choose-cards` min = max = all). If only 1 card, play it with no prompt.
  - Lucky Find: draw `num(id,0)` to hand.
  - Encore!: `choose-cards` from discard Actions and New Rules, not this Encore! card. Play with `counts: false`.
  - Clean Slate: n = hand size. Discard the hand, draw n.
  - Pickpocket: choose another player with cards in hand. Take one at random. Play it with `counts: false`.
  - Clean the Stables: shuffle the discard pile into the deck (this Action card is discarded after, so it stays in the discard pile).
- Cards in staging must be played, given, or discarded before the Action ends. `staging` is empty when the stack is empty.

- [ ] **Step 1: Write the failing tests:** one normal-case test per card, plus:

```ts
test('Royal Bounty with Fortune\'s Wheel draws 4, plays 3', () => {});
test('Royal Bounty with only 1 card left in deck and discard: plays it, no prompt', () => {});
test('Feast for All with fewer cards than players gives in seat order from actor', () => {});
test('Feast for All: drawn creeper goes in front of actor, replacement drawn', () => {});
test('Scouting Party cards do not count as plays', () => {});
test('Second Wind twice (one direct, one via Encore!) gives two extra turns in a row', () => {
  /* after end-turn: player a, extraTurns 1; after next end-turn: player a, extraTurns 0; after next: b */
});
test('Encore! with no Action or New Rule in discard: nothing', () => {});
test('Pickpocket from a player with an empty hand is not offered', () => {});
test('staging is empty after every action resolves', () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): draw and play actions"`

---

### Task 12: Views, timeouts, and removal

**Files:**
- Create: `view.ts`, `timeout.ts`, `removal.ts`
- Modify: `index.ts` (export the public API: `createGame`, `applyMove`, `toPlayerView`, `legalMoves`, `resolveTimeout`, `removePlayer`, `CARDS`, `ALL_CARD_IDS`, `card`, all types)
- Test: `tests/rules/view.test.ts`, `tests/rules/timeout.test.ts`, `tests/rules/removal.test.ts`

**Interfaces:**
- Produces:
  - `toPlayerView(s, p): PlayerView`. Other hands are counts only. Deck order is never included. `staging` only for `turn.player`. `myPrompts` = prompts for `p`. `waitingOn` = unique players in `pending`.
  - `legalMoves(s, p): Move[]`. Plays, `play-random`, `use`, `end-turn`, and for each own prompt one sample `answer` from `randomAnswer`. Used by the UI to grey out cards and by property tests.
  - `publicLog(s): Array<{ seq: number; text: string }>` and `privateLog(s, p)`. Log text never has hidden card names. Example: `"Ana drew 2 cards."`. A card's name appears only when it becomes public (played, in play, discarded).
  - `resolveTimeout(s, now): GameState | null`. Returns null if no deadline has passed. For each pending prompt past its deadline, answer with `randomAnswer`. If the turn deadline passed: answer all prompts at random, run the stack with random answers until the stack is empty, play random cards until the plays are done (spec 8.3), then end the turn with random discards.
  - Timer pause (in `timeout.ts`, called by the engine after each step): when `pending` has a prompt for another player than `turn.player`, set `pausedRemainingMs = deadline - now` and `deadline = null`. When those prompts are gone, `deadline = now + pausedRemainingMs`.
  - `removePlayer(s, p, now): GameState`. Marks the player removed. Their hand and `inPlay` go to the discard pile. Their prompts are cancelled, and each cancelled prompt's resume handler gets an empty answer if `min` is 0, or is skipped if not. If they are `turn.player`, push `end-turn` (no limit prompts for them). If fewer than 2 active players remain, set `ended = 'not-enough-players'`.

- [ ] **Step 1: Write the failing tests:**

```ts
test('view never contains other hands or deck order', () => {
  const s = scenario({ hands: { a: ['k-sword'], b: ['k-ale'] } });
  const v = toPlayerView(s, 'a');
  expect(JSON.stringify(v)).not.toContain('k-ale');
  expect(v.players.find(x => x.id === 'b')!.handCount).toBe(1);
});
test('staging only visible to turn player', () => {});
test('public log has no hidden card names', () => {});
test('resolveTimeout: null before deadline', () => {});
test('off-turn prompt times out after 60000 ms with a random valid answer', () => {});
test('turn timer pauses while other players answer and resumes with the same remaining time', () => {
  /* timer 60000, at now=10000 a plays r-paupers-purse -> deadline null, paused 50000; b answers at 40000 -> deadline 90000 */
});
test('turn deadline: game ends the turn and next player starts', () => {});
test('removePlayer: cards to discard, total still 101', () => {});
test('removing the current player passes the turn', () => {});
test('removing a player who owes a limit prompt during another player\'s action does not stall', () => {});
test('two players left, one removed: ended not-enough-players', () => {});
```

- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(rules): views, timeouts, removal"`

---

### Task 13: Property tests and Deno check

**Files:**
- Test: `tests/rules/property.test.ts`

**Interfaces:**
- Consumes: the public API from `index.ts` only.

- [ ] **Step 1: Add helpers and write the property test.** Add to `tests/rules/helpers.ts`: `legalMovesForAnyone(s): Array<{ player: PlayerId; move: Move }>` (all players' `legalMoves`), and `hiddenIdsRegex(s, p): RegExp` (matches any card id in another player's hand or in the deck; never matches when that set is empty, use `/(?!)/`). With fast-check, generate a seed (integer) and a player count (2 to 6). Create a game, then loop up to 2000 moves: pick the player who has a prompt or the turn player, pick a random move from `legalMoves`, and apply it. Also, with probability 0.02, call `removePlayer` on a random active player. After each move, assert:

```ts
expect(countAllCards(s)).toBe(101);
expect([...cardLocations(s).values()].every(n => n === 1)).toBe(true);
expect(s.players.every(p => p.hand.every(id => !isType(id, 'creeper')))).toBe(true);
expect(s.ended !== null || legalMovesForAnyone(s).length > 0).toBe(true);   // never stalls
for (const p of s.players) expect(JSON.stringify(toPlayerView(s, p.id))).not.toMatch(hiddenIdsRegex(s, p.id));
expect(JSON.parse(JSON.stringify(s))).toEqual(s);
```

Run with `numRuns: 300`. A failing case must print the seed so it can be replayed.

- [ ] **Step 2: Run** `npx vitest run tests/rules/property.test.ts`. Expected: PASS. If it fails, fix the engine bug, add a unit test for the found case in the owning test file, and run again.

- [ ] **Step 3: Deno check.** Install Deno if it is missing (`brew install deno`). Run `deno check supabase/functions/_shared/rules/index.ts`. Expected: no errors. This proves that the Edge Functions can import the module (spec 8.1).

- [ ] **Step 4: Full suite.** `npm test && npm run typecheck`. Expected: all PASS.

- [ ] **Step 5: Commit.** `git add -A && git commit -m "test(rules): property tests and deno check"`

---

## Next plans (not in this plan)

- Plan 2: Supabase backend (spec 8.2 to 8.6, milestone 2).
- Plan 3: React UI and polish (spec 9, milestones 3 and 4).
- Plan 4: playtest and deploy (milestones 5 and 6).
