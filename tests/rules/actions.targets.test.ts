import { expect, test } from 'vitest';
import type { GameState, Move, Prompt } from '../../supabase/functions/_shared/rules/index.ts';
import { ACTION_HANDLERS, applyMove, isType } from '../../supabase/functions/_shared/rules/internal.ts';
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
/** The prompt is the actor's and never offers the resolving Action card. */
const expectPrompt = (s: GameState, kind: Prompt['kind'], options: string[], actor = 'a'): Prompt => {
  const pr = only(s);
  expect(pr.player).toBe(actor);
  expect(pr.kind).toBe(kind);
  expect([...pr.options].sort()).toEqual([...options].sort());
  for (const id of s.resolving) expect(pr.options).not.toContain(id);
  expect(pr.min).toBe(1);
  expect(pr.max).toBe(1);
  return pr;
};
const done = (s: GameState, action: string) => {
  expect(s.pending).toEqual([]);
  expect(s.resolving).toEqual([]);
  expect(s.discard).toContain(action);
};

test('the 9 target actions are registered', () => {
  for (const id of ['a-peasant-revolt', 'a-pillage', 'a-fair-trade', 'a-burn-it-down', 'a-changing-of-the-guard',
    'a-sleight-of-hand', 'a-redistribute-the-riches', 'a-holy-water', 'a-pass-the-plague']) {
    expect(Object.hasOwn(ACTION_HANDLERS, id)).toBe(true);
  }
});

// --- normal cases (one per card) --------------------------------------------------

test('Peasant Revolt: choose another player, swap hands', () => {
  const s = scenario({ hands: { a: ['a-peasant-revolt', 'k-sword'], b: ['k-gold', 'k-ale'], c: ['k-lute'] } });
  const n = play(s, 'a-peasant-revolt');
  expectPrompt(n, 'choose-player', ['b', 'c']);
  const m = answer(n, ['b']);
  expect(P(m, 'a').hand).toEqual(['k-gold', 'k-ale']);
  expect(P(m, 'b').hand).toEqual(['k-sword']);
  expect(P(m, 'c').hand).toEqual(['k-lute']);
  done(m, 'a-peasant-revolt');
  expect(m.turn.plays).toBe(1);
});

test('Pillage: take a Keeper from another player', () => {
  const s = scenario({
    hands: { a: ['a-pillage'] },
    inPlay: { a: ['k-goose'], b: ['k-sword', 'c-dragon'], c: ['k-shield'] },
  });
  const n = play(s, 'a-pillage');
  expectPrompt(n, 'choose-cards', ['k-sword', 'k-shield']);
  // Own Keepers and Creepers are not options.
  expect(err(applyMove(n, 'a', { type: 'answer', promptId: n.pending[0]!.id, choice: ['k-goose'] }, 0))).toBe('invalid-choice');
  expect(err(applyMove(n, 'a', { type: 'answer', promptId: n.pending[0]!.id, choice: ['c-dragon'] }, 0))).toBe('invalid-choice');
  const m = answer(n, ['k-sword']);
  expect(P(m, 'a').inPlay).toEqual(['k-goose', 'k-sword']);
  expect(P(m, 'b').inPlay).toEqual(['c-dragon']);
  done(m, 'a-pillage');
});

test('Fair Trade: choose own Keeper, then another player\'s Keeper; they swap', () => {
  const s = scenario({
    hands: { a: ['a-fair-trade'] },
    inPlay: { a: ['k-sword', 'k-shield', 'c-curse'], b: ['k-gold', 'c-dragon'], c: ['k-ale'] },
  });
  const n = play(s, 'a-fair-trade');
  const p1 = expectPrompt(n, 'choose-cards', ['k-sword', 'k-shield']);
  expect(p1.resume.handler).toBe('a-fair-trade:1');
  const n2 = answer(n, ['k-shield']);
  const p2 = expectPrompt(n2, 'choose-cards', ['k-gold', 'k-ale']);
  expect(p2.resume.handler).toBe('a-fair-trade:2');
  expect(n2.resolving).toEqual(['a-fair-trade']);
  const m = answer(n2, ['k-gold']);
  expect(P(m, 'a').inPlay).toEqual(['k-sword', 'c-curse', 'k-gold']);
  expect(P(m, 'b').inPlay).toEqual(['c-dragon', 'k-shield']);
  done(m, 'a-fair-trade');
});

test('Burn It Down: discard any Keeper in play, own included', () => {
  const s = scenario({ hands: { a: ['a-burn-it-down'] }, inPlay: { a: ['k-goose'], b: ['k-sword', 'c-dragon'] } });
  const n = play(s, 'a-burn-it-down');
  expectPrompt(n, 'choose-cards', ['k-goose', 'k-sword']);
  const m = answer(n, ['k-sword']);
  expect(P(m, 'b').inPlay).toEqual(['c-dragon']);
  expect(m.discard).toContain('k-sword');
  done(m, 'a-burn-it-down');
});

test('Changing of the Guard: left passes every hand to the next seat clockwise', () => {
  const s = scenario({ hands: { a: ['a-changing-of-the-guard', 'k-sword'], b: ['k-gold'], c: ['k-ale', 'k-lute'] } });
  const n = play(s, 'a-changing-of-the-guard');
  expectPrompt(n, 'choose-direction', ['left', 'right']);
  const m = answer(n, ['left']);
  expect(P(m, 'b').hand).toEqual(['k-sword']);
  expect(P(m, 'c').hand).toEqual(['k-gold']);
  expect(P(m, 'a').hand).toEqual(['k-ale', 'k-lute']);
  done(m, 'a-changing-of-the-guard');
});

test('Changing of the Guard: right passes the other way and skips removed players', () => {
  const s = scenario({
    players: ['a', 'b', 'c', 'd'], removed: ['c'],
    hands: { a: ['a-changing-of-the-guard', 'k-sword'], b: ['k-gold'], c: ['k-bread'], d: ['k-ale'] },
  });
  const m = answer(play(s, 'a-changing-of-the-guard'), ['right']);
  expect(P(m, 'd').hand).toEqual(['k-sword']);
  expect(P(m, 'a').hand).toEqual(['k-gold']);
  expect(P(m, 'b').hand).toEqual(['k-ale']);
  expect(P(m, 'c').hand).toEqual(['k-bread']);
});

test('Sleight of Hand: options are every Keeper, Creeper, Goal, and New Rule in play; a rule goes to hand', () => {
  const s = scenario({
    hands: { a: ['a-sleight-of-hand'] },
    inPlay: { a: ['k-goose'], b: ['k-sword', 'c-dragon'] },
    rules: ['r-barter'], goals: ['g-charge'],
  });
  const n = play(s, 'a-sleight-of-hand');
  expectPrompt(n, 'choose-cards', ['k-goose', 'k-sword', 'c-dragon', 'r-barter', 'g-charge']);
  expect(n.pending[0]!.options).not.toContain('basic-rules');
  const m = answer(n, ['r-barter']);
  expect(m.rules).toEqual([]);
  expect(P(m, 'a').hand).toEqual(['r-barter']);
  expect(m.discard).not.toContain('r-barter');
  done(m, 'a-sleight-of-hand');
});

test('Sleight of Hand: a Keeper or a Goal goes to the actor\'s hand', () => {
  const s = scenario({ hands: { a: ['a-sleight-of-hand'] }, inPlay: { b: ['k-sword'] }, goals: ['g-charge'] });
  const k = answer(play(s, 'a-sleight-of-hand'), ['k-sword']);
  expect(P(k, 'a').hand).toEqual(['k-sword']);
  expect(P(k, 'b').inPlay).toEqual([]);
  const g = answer(play(s, 'a-sleight-of-hand'), ['g-charge']);
  expect(P(g, 'a').hand).toEqual(['g-charge']);
  expect(g.goals).toEqual([]);
  done(g, 'a-sleight-of-hand');
});

test('Redistribute the Riches: Keepers only, shuffled, dealt one at a time from the actor clockwise', () => {
  const s = scenario({
    seed: 7,
    hands: { a: ['a-redistribute-the-riches'] },
    inPlay: { a: ['k-sword', 'c-dragon'], b: ['k-gold', 'k-ale'], c: ['k-shield', 'c-curse'] },
  });
  const m = play(s, 'a-redistribute-the-riches');
  done(m, 'a-redistribute-the-riches');
  expect(m.rng).not.toEqual(s.rng);
  const keepers = (p: string) => P(m, p).inPlay.filter(id => isType(id, 'keeper'));
  // 4 Keepers over 3 players starting with a: a gets 2, b 1, c 1.
  expect(keepers('a')).toHaveLength(2);
  expect(keepers('b')).toHaveLength(1);
  expect(keepers('c')).toHaveLength(1);
  expect([...keepers('a'), ...keepers('b'), ...keepers('c')].sort()).toEqual(['k-ale', 'k-gold', 'k-shield', 'k-sword']);
  // Creepers stay where they were.
  expect(P(m, 'a').inPlay).toContain('c-dragon');
  expect(P(m, 'c').inPlay).toContain('c-curse');
  // Deterministic with the seeded RNG.
  expect(play(s, 'a-redistribute-the-riches')).toEqual(m);
});

test('Holy Water: discard any Creeper in play', () => {
  const s = scenario({ hands: { a: ['a-holy-water'] }, inPlay: { a: ['c-curse'], b: ['k-sword', 'c-taxes'] } });
  const n = play(s, 'a-holy-water');
  expectPrompt(n, 'choose-cards', ['c-curse', 'c-taxes']);
  const m = answer(n, ['c-taxes']);
  expect(P(m, 'b').inPlay).toEqual(['k-sword']);
  expect(m.discard).toContain('c-taxes');
  done(m, 'a-holy-water');
});

test('Pass the Plague: choose own Creeper, then another player', () => {
  const s = scenario({ hands: { a: ['a-pass-the-plague'] }, inPlay: { a: ['k-sword', 'c-plague', 'c-dragon'], b: ['c-curse'] } });
  const n = play(s, 'a-pass-the-plague');
  const p1 = expectPrompt(n, 'choose-cards', ['c-plague', 'c-dragon']);
  expect(p1.resume.handler).toBe('a-pass-the-plague:1');
  const n2 = answer(n, ['c-plague']);
  const p2 = expectPrompt(n2, 'choose-player', ['b', 'c']);
  expect(p2.resume.handler).toBe('a-pass-the-plague:2');
  const m = answer(n2, ['c']);
  expect(P(m, 'a').inPlay).toEqual(['k-sword', 'c-dragon']);
  expect(P(m, 'c').inPlay).toEqual(['c-plague']);
  done(m, 'a-pass-the-plague');
});

// --- no valid target -----------------------------------------------------------

test.each(['a-pillage', 'a-fair-trade', 'a-burn-it-down', 'a-holy-water', 'a-pass-the-plague'])(
  '%s with no valid target: discarded, no prompt', (id) => {
    const s = scenario({ hands: { a: [id] } });
    const r = applyMove(s, 'a', { type: 'play', card: id }, 0);
    expect(r.ok && r.state.pending).toEqual([]);
    expect(r.ok && r.state.discard).toContain(id);
    expect(r.ok && countAllCards(r.state)).toBe(101);
  });

test('Fair Trade with own Keepers but none elsewhere does nothing (decided at start)', () => {
  const s = scenario({ hands: { a: ['a-fair-trade'] }, inPlay: { a: ['k-sword'], b: ['c-dragon'] } });
  const m = play(s, 'a-fair-trade');
  done(m, 'a-fair-trade');
  expect(P(m, 'a').inPlay).toEqual(['k-sword']);
  // And the other way round: others have Keepers, the actor has none.
  const t = play(scenario({ hands: { a: ['a-fair-trade'] }, inPlay: { b: ['k-sword'] } }), 'a-fair-trade');
  done(t, 'a-fair-trade');
  expect(P(t, 'b').inPlay).toEqual(['k-sword']);
});

test('Pillage ignores Keepers of removed players and own Keepers', () => {
  const s = scenario({ hands: { a: ['a-pillage'] }, inPlay: { a: ['k-goose'], c: ['k-sword'] }, removed: ['c'] });
  done(play(s, 'a-pillage'), 'a-pillage');
});

test('"another player" excludes removed players', () => {
  const s = scenario({ hands: { a: ['a-peasant-revolt'] }, removed: ['c'] });
  expectPrompt(play(s, 'a-peasant-revolt'), 'choose-player', ['b']);
});

test('Sleight of Hand with nothing in play does nothing', () => {
  done(play(scenario({ hands: { a: ['a-sleight-of-hand'] } }), 'a-sleight-of-hand'), 'a-sleight-of-hand');
});

// --- extras from the brief -----------------------------------------------------------

test('Peasant Revolt and Changing of the Guard with empty hands', () => {
  // Peasant Revolt: b's hand is empty, the swap still happens.
  const s = scenario({ hands: { a: ['a-peasant-revolt', 'k-sword', 'k-shield'] } });
  const m = answer(play(s, 'a-peasant-revolt'), ['b']);
  expect(P(m, 'a').hand).toEqual([]);
  expect(P(m, 'b').hand).toEqual(['k-sword', 'k-shield']);
  // Changing of the Guard: the actor's hand is empty after playing it; empty hands pass too.
  const g = scenario({ hands: { a: ['a-changing-of-the-guard'], c: ['k-gold'] } });
  const n = answer(play(g, 'a-changing-of-the-guard'), ['left']);
  expect(P(n, 'a').hand).toEqual(['k-gold']);
  expect(P(n, 'b').hand).toEqual([]);
  expect(P(n, 'c').hand).toEqual([]);
});

test('Sleight of Hand on a creeper puts it in front of actor', () => {
  const s = scenario({ hands: { a: ['a-sleight-of-hand'] }, inPlay: { b: ['k-sword', 'c-dragon'] } });
  const m = answer(play(s, 'a-sleight-of-hand'), ['c-dragon']);
  expect(P(m, 'a').inPlay).toEqual(['c-dragon']);
  expect(P(m, 'a').hand).toEqual([]);
  expect(P(m, 'b').inPlay).toEqual(['k-sword']);
  done(m, 'a-sleight-of-hand');
});

test('Sleight of Hand on Double Quest with 2 goals prompts actor to keep one', () => {
  const s = scenario({
    hands: { a: ['a-sleight-of-hand'] }, rules: ['r-double-quest'], goals: ['g-charge', 'g-the-feast'],
  });
  const n = answer(play(s, 'a-sleight-of-hand'), ['r-double-quest']);
  expect(P(n, 'a').hand).toEqual(['r-double-quest']);
  expect(n.rules).toEqual([]);
  expect(n.discard).not.toContain('r-double-quest');
  expectPrompt(n, 'choose-goal-to-keep', ['g-charge', 'g-the-feast']);
  // The action waits until the goal choice is made.
  expect(n.resolving).toEqual(['a-sleight-of-hand']);
  const m = answer(n, ['g-the-feast']);
  expect(m.goals).toEqual(['g-the-feast']);
  expect(m.discard).toContain('g-charge');
  done(m, 'a-sleight-of-hand');
});

test('Pillage that completes a goal for the actor wins at once', () => {
  const s = scenario({ hands: { a: ['a-pillage'] }, goals: ['g-charge'], inPlay: { a: ['k-sword'], b: ['k-chariot'] } });
  const m = answer(play(s, 'a-pillage'), ['k-chariot']);
  expect(m.winner).toBe('a');
  expect(m.ended).toBe('win');
  expect(m.discard).toContain('a-pillage');
  expect(m.resolving).toEqual([]);
});

test('Fair Trade giving Gold to a player with Taxes discards both', () => {
  const s = scenario({ hands: { a: ['a-fair-trade'] }, inPlay: { a: ['k-gold'], b: ['k-sword', 'c-taxes'] } });
  const m = answer(answer(play(s, 'a-fair-trade'), ['k-gold']), ['k-sword']);
  expect(P(m, 'a').inPlay).toEqual(['k-sword']);
  expect(P(m, 'b').inPlay).toEqual([]);
  expect(m.discard).toEqual(expect.arrayContaining(['k-gold', 'c-taxes', 'a-fair-trade']));
  done(m, 'a-fair-trade');
});

test('Fortune Teller can draw an Action and plays it as a free play', () => {
  const s = scenario({
    rules: ['r-fortune-teller'], inPlay: { b: ['c-dragon'] }, deck: ['a-holy-water', 'k-sword'],
  });
  const use: Move = { type: 'use', rule: 'fortune-teller' };
  const n = ok(applyMove(s, 'a', use, 0));
  expect(n.resolving).toEqual(['a-holy-water']);
  expectPrompt(n, 'choose-cards', ['c-dragon']);
  const m = answer(n, ['c-dragon']);
  expect(m.discard).toEqual(expect.arrayContaining(['a-holy-water', 'c-dragon']));
  expect(m.resolving).toEqual([]);
  expect(m.staging).toEqual([]);
  expect(m.turn.plays).toBe(0);
});
