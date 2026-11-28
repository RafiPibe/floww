import { expect, test } from 'vitest';
import type { CardId, GameState, Prompt } from '../../supabase/functions/_shared/rules/index.ts';
import {
  ACTION_HANDLERS, ALL_CARD_IDS, BASIC_RULES_ID, applyMove, isType, randomAnswer,
} from '../../supabase/functions/_shared/rules/internal.ts';
import type { ScenarioSpec } from './helpers.ts';
import { countAllCards, scenario } from './helpers.ts';

const P = (s: GameState, id: string) => s.players.find(p => p.id === id)!;
const ok = (r: ReturnType<typeof applyMove>): GameState => {
  if (!r.ok) throw new Error(`move failed: ${r.error}`);
  expect(countAllCards(r.state)).toBe(101);
  return r.state;
};
const err = (r: ReturnType<typeof applyMove>) => (r.ok ? 'ok' : r.error);
const play = (s: GameState, id: string, p = 'a') => ok(applyMove(s, p, { type: 'play', card: id }, 0));
const only = (s: GameState): Prompt => {
  expect(s.pending).toHaveLength(1);
  return s.pending[0]!;
};
const answer = (s: GameState, choice: string[], p = 'a'): GameState => {
  const pr = only(s);
  return ok(applyMove(s, p, { type: 'answer', promptId: pr.id, choice }, 0));
};
const expectPrompt = (s: GameState, kind: Prompt['kind'], options: string[], n = 1, actor = 'a'): Prompt => {
  const pr = only(s);
  expect(pr.player).toBe(actor);
  expect(pr.kind).toBe(kind);
  expect([...pr.options].sort()).toEqual([...options].sort());
  for (const id of s.resolving) expect(pr.options).not.toContain(id);
  expect(pr.min).toBe(n);
  expect(pr.max).toBe(n);
  return pr;
};
/** The Action has fully resolved: no prompt, nothing in limbo, the card is in the discard pile. */
const done = (s: GameState, action: string) => {
  expect(s.pending).toEqual([]);
  expect(s.stack).toEqual([]);
  expect(s.resolving).toEqual([]);
  expect(s.staging).toEqual([]);
  expect(s.discard).toContain(action);
};

/**
 * A scenario whose discard pile is empty: every card not listed in the spec goes to b's hand
 * (Creepers in front of c). Use with `deck` to leave exactly those cards to draw.
 */
function noDiscard(spec: ScenarioSpec & { deck: CardId[] }): GameState {
  const listed = new Set<CardId>([
    ...Object.values(spec.hands ?? {}).flat(), ...Object.values(spec.inPlay ?? {}).flat(),
    ...(spec.rules ?? []), ...(spec.goals ?? []), ...spec.deck,
  ]);
  const rest = ALL_CARD_IDS.filter(id => id !== BASIC_RULES_ID && !listed.has(id));
  const hands = { ...spec.hands, b: [...(spec.hands?.b ?? []), ...rest.filter(id => !isType(id, 'creeper'))] };
  const inPlay = { ...spec.inPlay, c: [...(spec.inPlay?.c ?? []), ...rest.filter(id => isType(id, 'creeper'))] };
  const s = scenario({ ...spec, hands, inPlay });
  expect(s.discard).toEqual([]);
  return s;
}

const DRAW_ACTIONS = ['a-second-wind', 'a-feast-for-all', 'a-royal-bounty', 'a-scouting-party', 'a-lucky-find',
  'a-encore', 'a-clean-slate', 'a-pickpocket', 'a-clean-the-stables'];

test('the 9 draw and play actions are registered', () => {
  for (const id of DRAW_ACTIONS) expect(Object.hasOwn(ACTION_HANDLERS, id)).toBe(true);
});

test('every Action card has a handler', () => {
  const actions = ALL_CARD_IDS.filter(id => isType(id, 'action'));
  expect(actions).toHaveLength(22);
  for (const id of actions) expect(Object.hasOwn(ACTION_HANDLERS, id)).toBe(true);
});

// --- normal cases (one per card) --------------------------------------------------

test('Second Wind: one extra turn owed', () => {
  const s = scenario({ hands: { a: ['a-second-wind', 'k-sword'] } });
  const n = play(s, 'a-second-wind');
  expect(n.turn.extraTurns).toBe(1);
  expect(n.turn.plays).toBe(1);
  done(n, 'a-second-wind');
});

test('Feast for All: draw one per player, actor assigns one to each player in seat order from the actor', () => {
  const s = scenario({ turn: 'b', hands: { b: ['a-feast-for-all'] }, deckTop: ['k-sword', 'k-shield', 'k-ale'] });
  const n = play(s, 'a-feast-for-all', 'b');
  expect(n.staging).toEqual(['k-sword', 'k-shield', 'k-ale']);
  const pr = expectPrompt(n, 'assign-cards', ['k-sword', 'k-shield', 'k-ale'], 3, 'b');
  expect(pr.targets).toEqual(['b', 'c', 'a']);
  const m = answer(n, ['k-ale', 'k-sword', 'k-shield'], 'b');
  expect(P(m, 'b').hand).toEqual(['k-ale']);
  expect(P(m, 'c').hand).toEqual(['k-sword']);
  expect(P(m, 'a').hand).toEqual(['k-shield']);
  done(m, 'a-feast-for-all');
  expect(m.turn.plays).toBe(1);
});

test('Royal Bounty: draw 3, play the 2 chosen in order, discard the third', () => {
  const s = scenario({ hands: { a: ['a-royal-bounty'] }, deckTop: ['k-sword', 'k-shield', 'k-ale'] });
  const n = play(s, 'a-royal-bounty');
  expectPrompt(n, 'choose-cards', ['k-sword', 'k-shield', 'k-ale'], 2);
  const m = answer(n, ['k-ale', 'k-sword']);
  expect(P(m, 'a').inPlay).toEqual(['k-ale', 'k-sword']);
  expect(m.discard).toContain('k-shield');
  expect(m.turn.plays).toBe(1);
  done(m, 'a-royal-bounty');
});

test('Royal Bounty: a goal win in the middle of the sequence ends the game with nothing in limbo', () => {
  const s = scenario({
    goals: ['g-sword-and-shield'], hands: { a: ['a-royal-bounty'] }, inPlay: { a: ['k-sword'] },
    deckTop: ['k-shield', 'k-gold', 'k-ale'],
  });
  const n = play(s, 'a-royal-bounty');
  const m = answer(n, ['k-shield', 'k-gold']); // the first play wins; the second never happens
  expect(m.ended).toBe('win');
  expect(m.winner).toBe('a');
  expect(m.staging).toEqual([]);
  expect(m.resolving).toEqual([]);
  expect(m.stack).toEqual([]);
  expect(m.pending).toEqual([]);
  expect(P(m, 'a').inPlay).toEqual(['k-sword', 'k-shield']);
  expect(m.discard).toEqual(expect.arrayContaining(['a-royal-bounty', 'k-gold', 'k-ale']));
  expect(countAllCards(m)).toBe(101);
});

test('Scouting Party: draw 2 and play both in the chosen order', () => {
  const s = scenario({ hands: { a: ['a-scouting-party'] }, deckTop: ['k-sword', 'k-shield'] });
  const n = play(s, 'a-scouting-party');
  expectPrompt(n, 'choose-cards', ['k-sword', 'k-shield'], 2);
  const m = answer(n, ['k-shield', 'k-sword']);
  expect(P(m, 'a').inPlay).toEqual(['k-shield', 'k-sword']);
  done(m, 'a-scouting-party');
});

test('Lucky Find: draw 3 to hand', () => {
  const s = scenario({ hands: { a: ['a-lucky-find'] }, deckTop: ['k-sword', 'k-shield', 'k-ale', 'k-lute'] });
  const n = play(s, 'a-lucky-find');
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-shield', 'k-ale']);
  expect(n.deck[0]).toBe('k-lute');
  done(n, 'a-lucky-find');
});

test('Lucky Find: a drawn Creeper goes in front of the actor and is replaced', () => {
  const s = scenario({ hands: { a: ['a-lucky-find'] }, deckTop: ['k-sword', 'c-dragon', 'k-shield', 'k-ale'] });
  const n = play(s, 'a-lucky-find');
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-shield', 'k-ale']);
  expect(P(n, 'a').inPlay).toEqual(['c-dragon']);
  done(n, 'a-lucky-find');
});

test('Encore!: play an Action or New Rule from the discard pile; it does not count', () => {
  const s = scenario({ hands: { a: ['a-encore', 'k-sword'] }, discard: ['r-barter', 'a-holy-water', 'k-ale', 'g-charge'] });
  const n = play(s, 'a-encore');
  expectPrompt(n, 'choose-cards', ['r-barter', 'a-holy-water']);
  expect(n.resolving).toEqual(['a-encore']);
  expect(n.pending[0]!.options).not.toContain('a-encore');
  const m = answer(n, ['r-barter']);
  expect(m.rules).toEqual(['r-barter']);
  expect(m.discard).not.toContain('r-barter');
  expect(m.turn.plays).toBe(1);
  done(m, 'a-encore');
});

test('Encore! never offers its own card: it is in resolving, not the discard pile, during its prompt', () => {
  const s = scenario({ hands: { a: ['a-encore'] }, discard: ['a-second-wind'] });
  const n = play(s, 'a-encore');
  expect(n.discard).not.toContain('a-encore');
  expectPrompt(n, 'choose-cards', ['a-second-wind']);
});

test('Clean Slate: discard the hand, draw the same number', () => {
  const s = scenario({ hands: { a: ['a-clean-slate', 'k-sword', 'k-shield'] }, deckTop: ['k-ale', 'k-lute', 'k-bread'] });
  const n = play(s, 'a-clean-slate');
  expect(P(n, 'a').hand).toEqual(['k-ale', 'k-lute']);
  expect(n.discard).toEqual(expect.arrayContaining(['k-sword', 'k-shield']));
  done(n, 'a-clean-slate');
});

test('Pickpocket: take a random card from another player and play it; it does not count', () => {
  const s = scenario({ hands: { a: ['a-pickpocket'], b: ['k-gold'], c: ['k-ale'] } });
  const n = play(s, 'a-pickpocket');
  expectPrompt(n, 'choose-player', ['b', 'c']);
  const m = answer(n, ['b']);
  expect(P(m, 'b').hand).toEqual([]);
  expect(P(m, 'a').inPlay).toEqual(['k-gold']);
  expect(P(m, 'c').hand).toEqual(['k-ale']);
  expect(m.turn.plays).toBe(1);
  done(m, 'a-pickpocket');
});

test('Pickpocket: the taken card is one of the target\'s hand cards, chosen with the seeded RNG', () => {
  const hand = ['k-gold', 'k-sword', 'k-shield', 'k-ale'];
  const seen = new Set<string>();
  for (let seed = 1; seed <= 20; seed++) {
    const s = scenario({ seed, hands: { a: ['a-pickpocket'], b: [...hand] } });
    const m = answer(play(s, 'a-pickpocket'), ['b']);
    expect(P(m, 'a').inPlay).toHaveLength(1);
    const got = P(m, 'a').inPlay[0]!;
    expect(hand).toContain(got);
    expect(P(m, 'b').hand).toEqual(hand.filter(id => id !== got));
    seen.add(got);
    // Same seed, same card.
    expect(answer(play(scenario({ seed, hands: { a: ['a-pickpocket'], b: [...hand] } }), 'a-pickpocket'), ['b']))
      .toEqual(m);
  }
  expect(seen.size).toBeGreaterThan(1);
});

test('Clean the Stables: discard shuffled into the deck; only the Action itself is left in the discard pile', () => {
  const s = scenario({ hands: { a: ['a-clean-the-stables'] }, discard: ['k-sword', 'k-shield', 'g-charge'] });
  const before = s.deck.length;
  const n = play(s, 'a-clean-the-stables');
  expect(n.discard).toEqual(['a-clean-the-stables']);
  expect(n.deck).toHaveLength(before + 3);
  expect(n.deck).toEqual(expect.arrayContaining(['k-sword', 'k-shield', 'g-charge']));
  // Seeded: same seed, same order.
  expect(play(scenario({ hands: { a: ['a-clean-the-stables'] }, discard: ['k-sword', 'k-shield', 'g-charge'] }), 'a-clean-the-stables').deck)
    .toEqual(n.deck);
  done(n, 'a-clean-the-stables');
});

// --- brief extras ----------------------------------------------------------------

test('Royal Bounty with Fortune\'s Wheel draws 4, plays 3', () => {
  const s = scenario({
    rules: ['r-fortunes-wheel'], hands: { a: ['a-royal-bounty'] }, deckTop: ['k-sword', 'k-shield', 'k-ale', 'k-lute'],
  });
  const n = play(s, 'a-royal-bounty');
  expectPrompt(n, 'choose-cards', ['k-sword', 'k-shield', 'k-ale', 'k-lute'], 3);
  const m = answer(n, ['k-lute', 'k-sword', 'k-ale']);
  expect(P(m, 'a').inPlay).toEqual(['k-lute', 'k-sword', 'k-ale']);
  expect(m.discard).toContain('k-shield');
  done(m, 'a-royal-bounty');
});

test('Royal Bounty with only 1 card left in deck and discard: plays it, no prompt', () => {
  const s = noDiscard({ hands: { a: ['a-royal-bounty'] }, deck: ['k-sword'] });
  const n = play(s, 'a-royal-bounty');
  expect(P(n, 'a').inPlay).toEqual(['k-sword']);
  expect(n.deck).toEqual([]);
  expect(n.discard).toEqual(['a-royal-bounty']);
  expect(n.turn.plays).toBe(1);
  done(n, 'a-royal-bounty');
});

test('Royal Bounty with 2 cards left: both played in the chosen order', () => {
  const s = noDiscard({ hands: { a: ['a-royal-bounty'] }, deck: ['k-sword', 'k-shield'] });
  const n = play(s, 'a-royal-bounty');
  expectPrompt(n, 'choose-cards', ['k-sword', 'k-shield'], 2);
  const m = answer(n, ['k-shield', 'k-sword']);
  expect(P(m, 'a').inPlay).toEqual(['k-shield', 'k-sword']);
  done(m, 'a-royal-bounty');
});

test('Royal Bounty with nothing to draw: nothing', () => {
  const s = noDiscard({ hands: { a: ['a-royal-bounty'] }, deck: [] });
  const n = play(s, 'a-royal-bounty');
  expect(P(n, 'a').inPlay).toEqual([]);
  done(n, 'a-royal-bounty');
});

test('Royal Bounty: a played Action resolves fully before the next chosen card; unchosen card discarded at choose time', () => {
  const s = scenario({
    rules: ['r-barter'], hands: { a: ['a-royal-bounty'] }, deckTop: ['a-jesters-prank', 'k-sword', 'k-shield'],
  });
  const n = play(s, 'a-royal-bounty');
  const m = answer(n, ['a-jesters-prank', 'k-sword']);
  // Jester's Prank is waiting for its choice; Sword is still staged; Shield is already discarded.
  expectPrompt(m, 'choose-cards', ['r-barter']);
  expect(m.staging).toEqual(['k-sword']);
  expect(m.discard).toContain('k-shield');
  expect(m.resolving).toEqual(['a-royal-bounty', 'a-jesters-prank']);
  expect(P(m, 'a').inPlay).toEqual([]);
  const z = answer(m, ['r-barter']);
  expect(z.rules).toEqual([]);
  expect(P(z, 'a').inPlay).toEqual(['k-sword']);
  expect(z.turn.plays).toBe(1);
  done(z, 'a-royal-bounty');
  expect(z.discard).toContain('a-jesters-prank');
});

test('Royal Bounty playing Scouting Party: each Action only uses its own drawn cards', () => {
  const s = scenario({
    hands: { a: ['a-royal-bounty'] }, deckTop: ['a-scouting-party', 'k-sword', 'k-shield', 'k-ale', 'k-lute'],
  });
  const n = play(s, 'a-royal-bounty');
  const m = answer(n, ['a-scouting-party', 'k-sword']);
  expect(m.discard).toContain('k-shield');
  expectPrompt(m, 'choose-cards', ['k-ale', 'k-lute'], 2);
  expect([...m.staging].sort()).toEqual(['k-ale', 'k-lute', 'k-sword']);
  const z = answer(m, ['k-lute', 'k-ale']);
  expect(P(z, 'a').inPlay).toEqual(['k-lute', 'k-ale', 'k-sword']);
  done(z, 'a-royal-bounty');
});

test('Feast for All with fewer cards than players gives in seat order from actor', () => {
  const s = noDiscard({ turn: 'b', hands: { b: ['a-feast-for-all'] }, deck: ['k-sword', 'k-shield'] });
  const n = play(s, 'a-feast-for-all', 'b');
  const pr = expectPrompt(n, 'assign-cards', ['k-sword', 'k-shield'], 2, 'b');
  expect(pr.targets).toEqual(['b', 'c']);
  const handB = P(n, 'b').hand.length;
  const m = answer(n, ['k-shield', 'k-sword'], 'b');
  expect(P(m, 'b').hand).toHaveLength(handB + 1);
  expect(P(m, 'b').hand).toContain('k-shield');
  expect(P(m, 'c').hand).toEqual(['k-sword']);
  expect(P(m, 'a').hand).toEqual([]);
  done(m, 'a-feast-for-all');
});

test('Feast for All with 1 card: it goes to the actor with no prompt', () => {
  const s = noDiscard({ hands: { a: ['a-feast-for-all'] }, deck: ['k-sword'] });
  const n = play(s, 'a-feast-for-all');
  expect(P(n, 'a').hand).toEqual(['k-sword']);
  done(n, 'a-feast-for-all');
});

test('Feast for All: drawn creeper goes in front of actor, replacement drawn', () => {
  const s = scenario({ hands: { a: ['a-feast-for-all'] }, deckTop: ['c-dragon', 'k-sword', 'k-shield', 'k-ale', 'k-lute'] });
  const n = play(s, 'a-feast-for-all');
  expect(P(n, 'a').inPlay).toEqual(['c-dragon']);
  expect(n.staging).toEqual(['k-sword', 'k-shield', 'k-ale']);
  const pr = expectPrompt(n, 'assign-cards', ['k-sword', 'k-shield', 'k-ale'], 3);
  expect(pr.targets).toEqual(['a', 'b', 'c']);
  const m = answer(n, ['k-sword', 'k-shield', 'k-ale']);
  expect(P(m, 'b').hand).toEqual(['k-shield']);
  done(m, 'a-feast-for-all');
});

test('Feast for All skips removed players', () => {
  const s = scenario({ removed: ['b'], hands: { a: ['a-feast-for-all'] }, deckTop: ['k-sword', 'k-shield', 'k-ale'] });
  const n = play(s, 'a-feast-for-all');
  const pr = expectPrompt(n, 'assign-cards', ['k-sword', 'k-shield'], 2);
  expect(pr.targets).toEqual(['a', 'c']);
  expect(n.deck[0]).toBe('k-ale');
});

test('Scouting Party cards do not count as plays', () => {
  const s = scenario({ rules: ['r-two-deeds'], hands: { a: ['a-scouting-party', 'k-goose'] }, deckTop: ['k-sword', 'r-barter'] });
  const n = answer(play(s, 'a-scouting-party'), ['r-barter', 'k-sword']);
  expect(n.turn.plays).toBe(1);
  expect(n.rules).toContain('r-barter');
  expect(P(n, 'a').inPlay).toEqual(['k-sword']);
  done(n, 'a-scouting-party');
  // The second normal play is still available.
  const m = play(n, 'k-goose');
  expect(m.turn.plays).toBe(2);
});

test('Scouting Party with 1 card left: plays it, no prompt', () => {
  const s = noDiscard({ hands: { a: ['a-scouting-party'] }, deck: ['k-sword'] });
  const n = play(s, 'a-scouting-party');
  expect(P(n, 'a').inPlay).toEqual(['k-sword']);
  done(n, 'a-scouting-party');
});

test('Second Wind twice (one direct, one via Encore!) gives two extra turns in a row', () => {
  const s = scenario({
    rules: ['r-two-deeds'], hands: { a: ['a-second-wind', 'a-encore'] }, deck: ['k-sword', 'k-shield', 'k-ale', 'k-lute'],
  });
  let n = play(s, 'a-second-wind');
  n = play(n, 'a-encore');
  expectPrompt(n, 'choose-cards', ['a-second-wind', ...n.discard.filter(id => id !== 'a-second-wind' && (isType(id, 'action') || isType(id, 'rule')))]);
  n = answer(n, ['a-second-wind']);
  expect(n.turn.extraTurns).toBe(2);
  expect(n.turn.plays).toBe(2);
  done(n, 'a-encore');

  n = ok(applyMove(n, 'a', { type: 'end-turn' }, 0));
  expect(n.turn.player).toBe('a');
  expect(n.turn.extraTurns).toBe(1);
  expect(P(n, 'a').hand).toEqual(['k-sword']);

  n = play(n, 'k-sword');
  n = ok(applyMove(n, 'a', { type: 'end-turn' }, 0));
  expect(n.turn.player).toBe('a');
  expect(n.turn.extraTurns).toBe(0);

  n = play(n, 'k-shield');
  n = ok(applyMove(n, 'a', { type: 'end-turn' }, 0));
  expect(n.turn.player).toBe('b');
  expect(n.turn.extraTurns).toBe(0);
});

test('Encore! with no Action or New Rule in discard: nothing', () => {
  const s = scenario({ hands: { a: ['a-encore'] }, discard: ['k-sword', 'g-charge'] });
  const n = play(s, 'a-encore');
  expect(n.discard).toEqual(['k-sword', 'g-charge', 'a-encore']);
  done(n, 'a-encore');
});

test('Encore! replaying a prompting Action: the replayed Action resolves and is discarded', () => {
  const s = scenario({ rules: ['r-barter'], hands: { a: ['a-encore'] }, discard: ['a-jesters-prank'] });
  const n = answer(play(s, 'a-encore'), ['a-jesters-prank']);
  expectPrompt(n, 'choose-cards', ['r-barter']);
  expect(n.resolving).toEqual(['a-encore', 'a-jesters-prank']);
  const m = answer(n, ['r-barter']);
  expect(m.rules).toEqual([]);
  expect(m.discard).toEqual(expect.arrayContaining(['a-jesters-prank', 'a-encore', 'r-barter']));
  expect(m.turn.plays).toBe(1);
  done(m, 'a-encore');
});

test('Pickpocket from a player with an empty hand is not offered', () => {
  const s = scenario({ hands: { a: ['a-pickpocket'], b: [], c: ['k-ale'] } });
  const n = play(s, 'a-pickpocket');
  expectPrompt(n, 'choose-player', ['c']);
  expect(err(applyMove(n, 'a', { type: 'answer', promptId: n.pending[0]!.id, choice: ['b'] }, 0))).toBe('invalid-choice');
});

test('Pickpocket with no other player holding cards: nothing', () => {
  const s = scenario({ hands: { a: ['a-pickpocket', 'k-sword'], b: [], c: [] } });
  const n = play(s, 'a-pickpocket');
  expect(P(n, 'a').hand).toEqual(['k-sword']);
  done(n, 'a-pickpocket');
});

test('Pickpocket a removed player is not offered', () => {
  const s = scenario({ removed: ['b'], hands: { a: ['a-pickpocket'], b: ['k-gold'], c: ['k-ale'] } });
  expectPrompt(play(s, 'a-pickpocket'), 'choose-player', ['c']);
});

test('Pickpocket: the target\'s hand emptied before the answer: nothing', () => {
  const s = scenario({ hands: { a: ['a-pickpocket'], b: ['k-gold'] } });
  const n = play(s, 'a-pickpocket');
  P(n, 'b').hand = [];
  n.discard.push('k-gold');
  const m = answer(n, ['b']);
  expect(P(m, 'a').inPlay).toEqual([]);
  done(m, 'a-pickpocket');
});

test('Pickpocket taking an Action: it resolves with its own prompt', () => {
  const s = scenario({ rules: ['r-barter'], hands: { a: ['a-pickpocket'], b: ['a-jesters-prank'] } });
  const n = answer(play(s, 'a-pickpocket'), ['b']);
  expectPrompt(n, 'choose-cards', ['r-barter']);
  const m = answer(n, ['r-barter']);
  expect(m.turn.plays).toBe(1);
  done(m, 'a-pickpocket');
});

test('Royal Bounty: a stale choice (card no longer staged) is skipped', () => {
  const s = scenario({ hands: { a: ['a-royal-bounty'] }, deckTop: ['k-sword', 'k-shield', 'k-ale'] });
  const n = play(s, 'a-royal-bounty');
  n.staging = n.staging.filter(id => id !== 'k-sword');
  n.discard.push('k-sword');
  const m = answer(n, ['k-sword', 'k-ale']);
  expect(P(m, 'a').inPlay).toEqual(['k-ale']);
  done(m, 'a-royal-bounty');
});

// --- staging invariant -------------------------------------------------------------

/** Answers every pending prompt at random until none is left. */
function settleRandomly(s: GameState): GameState {
  let n = s;
  for (let i = 0; i < 50 && n.pending.length > 0; i++) {
    const pr = n.pending[0]!;
    const probe: GameState = JSON.parse(JSON.stringify(n));
    const choice = randomAnswer(probe, pr);
    n = ok(applyMove(n, pr.player, { type: 'answer', promptId: pr.id, choice }, 0));
  }
  expect(n.pending).toEqual([]);
  return n;
}

function richScenario(action: CardId, seed: number): GameState {
  const pool = ['a-holy-water', 'a-jesters-prank', 'r-barter', 'r-two-deeds', 'k-sword', 'a-scouting-party',
    'a-royal-bounty', 'a-feast-for-all', 'a-encore', 'a-second-wind', 'a-pickpocket', 'a-lucky-find'].filter(id => id !== action);
  return scenario({
    seed,
    rules: ['r-muster-two'],
    hands: { a: [action, 'k-goose'], b: action === 'a-clean-slate' ? ['k-gold'] : ['k-gold', 'a-clean-slate'], c: ['k-ale'] },
    inPlay: { b: ['c-dragon'] },
    deckTop: pool.slice(0, 6),
    discard: pool.slice(6),
  });
}

test('staging is empty after every action resolves', () => {
  for (const id of DRAW_ACTIONS) {
    for (let seed = 1; seed <= 15; seed++) {
      const n = settleRandomly(play(richScenario(id, seed), id));
      expect(n.stack).toEqual([]);
      expect(n.staging).toEqual([]);
      expect(n.resolving).toEqual([]);
      expect(JSON.parse(JSON.stringify(n))).toEqual(n);
    }
  }
});

test('playing any Action no longer throws', () => {
  for (const id of ALL_CARD_IDS.filter(x => isType(x, 'action'))) {
    for (let seed = 1; seed <= 5; seed++) {
      const n = settleRandomly(play(richScenario(id, seed), id));
      expect(n.staging).toEqual([]);
      expect(n.resolving).toEqual([]);
    }
  }
});
