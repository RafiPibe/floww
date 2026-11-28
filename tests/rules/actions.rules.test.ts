import { expect, test } from 'vitest';
import type { GameState, Prompt } from '../../supabase/functions/_shared/rules/index.ts';
import { ACTION_HANDLERS, applyMove, drawCount, playLimit } from '../../supabase/functions/_shared/rules/internal.ts';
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
  expect(pr.min).toBe(n);
  expect(pr.max).toBe(n);
  return pr;
};
const done = (s: GameState, action: string) => {
  expect(s.pending).toEqual([]);
  expect(s.resolving).toEqual([]);
  expect(s.discard).toContain(action);
};

test('the 4 rule actions are registered', () => {
  for (const id of ['a-royal-edict', 'a-jesters-prank', 'a-lift-the-embargo', 'a-cut-the-red-tape']) {
    expect(Object.hasOwn(ACTION_HANDLERS, id)).toBe(true);
  }
});

// --- normal cases (one per card) --------------------------------------------------

test('Royal Edict: every New Rule goes to the discard pile', () => {
  const s = scenario({ rules: ['r-muster-two', 'r-barter', 'r-small-keep'], hands: { a: ['a-royal-edict', 'k-sword'] } });
  const n = play(s, 'a-royal-edict');
  expect(n.rules).toEqual([]);
  expect(n.discard).toEqual(expect.arrayContaining(['r-muster-two', 'r-barter', 'r-small-keep']));
  done(n, 'a-royal-edict');
  expect(n.turn.player).toBe('a');
  expect(n.turn.plays).toBe(1);
});

test('Jester\'s Prank: choose one New Rule to discard', () => {
  const s = scenario({ rules: ['r-muster-two', 'r-barter'], hands: { a: ['a-jesters-prank'] } });
  const n = play(s, 'a-jesters-prank');
  expectPrompt(n, 'choose-cards', ['r-muster-two', 'r-barter']);
  expect(err(applyMove(n, 'a', { type: 'answer', promptId: n.pending[0]!.id, choice: ['r-muster-two', 'r-barter'] }, 0)))
    .toBe('invalid-choice');
  const m = answer(n, ['r-barter']);
  expect(m.rules).toEqual(['r-muster-two']);
  expect(m.discard).toContain('r-barter');
  done(m, 'a-jesters-prank');
});

test('Lift the Embargo: discards every Hand Limit and Keeper Limit rule, nothing else', () => {
  const s = scenario({ rules: ['r-lean-winter', 'r-barter', 'r-small-keep', 'r-muster-two'], hands: { a: ['a-lift-the-embargo'] } });
  const n = play(s, 'a-lift-the-embargo');
  expect(n.rules).toEqual(['r-barter', 'r-muster-two']);
  expect(n.discard).toEqual(expect.arrayContaining(['r-lean-winter', 'r-small-keep']));
  done(n, 'a-lift-the-embargo');

  // No limit rules: nothing happens.
  const t = scenario({ rules: ['r-barter'], hands: { a: ['a-lift-the-embargo'] } });
  const m = play(t, 'a-lift-the-embargo');
  expect(m.rules).toEqual(['r-barter']);
  done(m, 'a-lift-the-embargo');
});

test('Cut the Red Tape: choose half the New Rules, rounded down', () => {
  const rules = ['r-muster-two', 'r-barter', 'r-small-keep', 'r-wandering-bard', 'r-fortune-teller'];
  const s = scenario({ rules, hands: { a: ['a-cut-the-red-tape'] } });
  const n = play(s, 'a-cut-the-red-tape');
  expectPrompt(n, 'choose-cards', rules, 2);
  expect(err(applyMove(n, 'a', { type: 'answer', promptId: n.pending[0]!.id, choice: ['r-barter'] }, 0))).toBe('invalid-choice');
  const m = answer(n, ['r-barter', 'r-small-keep']);
  expect(m.rules).toEqual(['r-muster-two', 'r-wandering-bard', 'r-fortune-teller']);
  expect(m.discard).toEqual(expect.arrayContaining(['r-barter', 'r-small-keep']));
  done(m, 'a-cut-the-red-tape');
});

// --- edge cases -------------------------------------------------------------------

test('Jester\'s Prank on the Play rule that drops limit below plays ends the turn', () => {
  const s = scenario({ rules: ['r-four-deeds'], plays: 2, hands: { a: ['a-jesters-prank', 'k-sword'] }, deck: ['k-gold', 'k-ale'] });
  s.turn.drawnFromRule = 1;
  const n = play(s, 'a-jesters-prank');
  expect(n.turn.plays).toBe(3);
  const m = answer(n, ['r-four-deeds']);
  expect(m.rules).toEqual([]);
  expect(m.discard).toEqual(expect.arrayContaining(['r-four-deeds', 'a-jesters-prank']));
  expect(m.resolving).toEqual([]);
  expect(m.turn.player).toBe('b');
  expect(m.turn.plays).toBe(0);
  expect(P(m, 'b').hand).toEqual(['k-gold']);
  expect(P(m, 'a').hand).toEqual(['k-sword']);
});

test('Cut the Red Tape with 1 rule does nothing', () => {
  const s = scenario({ rules: ['r-barter'], hands: { a: ['a-cut-the-red-tape'] } });
  const n = play(s, 'a-cut-the-red-tape');
  expect(n.rules).toEqual(['r-barter']);
  done(n, 'a-cut-the-red-tape');

  const e = play(scenario({ hands: { a: ['a-cut-the-red-tape'] } }), 'a-cut-the-red-tape');
  done(e, 'a-cut-the-red-tape');
});

test('Royal Edict removes Fortune\'s Wheel, numbers drop at once', () => {
  // Wheel + Two Deeds = 3 plays; Wheel + Muster Two = 3 draws. After the Edict both are basic 1.
  const s = scenario({ rules: ['r-fortunes-wheel', 'r-two-deeds', 'r-muster-two'], hands: { a: ['a-royal-edict', 'k-sword'] } });
  expect(playLimit(s, 'a')).toBe(3);
  expect(drawCount(s, 'a')).toBe(3);
  const n = play(s, 'a-royal-edict');
  expect(n.rules).toEqual([]);
  expect(playLimit(n, 'a')).toBe(1);
  expect(drawCount(n, 'a')).toBe(1);
  // plays (1) equals the new limit: the turn goes on, with no plays left.
  expect(n.turn.player).toBe('a');
  expect(err(applyMove(n, 'a', { type: 'play', card: 'k-sword' }, 0))).toBe('no-plays-left');
  done(n, 'a-royal-edict');

  // With 1 play already made, the dropped limit ends the turn.
  const t = scenario({ rules: ['r-fortunes-wheel', 'r-two-deeds'], plays: 1, hands: { a: ['a-royal-edict'] }, deck: ['k-gold'] });
  t.turn.drawnFromRule = 1;
  const m = play(t, 'a-royal-edict');
  expect(m.rules).toEqual([]);
  expect(m.turn.player).toBe('b');
  expect(m.discard).toContain('a-royal-edict');
});

test('Jester\'s Prank with no New Rules: discarded, no prompt', () => {
  const s = scenario({ hands: { a: ['a-jesters-prank'] } });
  const n = play(s, 'a-jesters-prank');
  done(n, 'a-jesters-prank');
  expect(n.turn.plays).toBe(1);
});

test('Royal Edict with Double Quest and 2 Goals: the actor keeps one Goal, all rules go', () => {
  const s = scenario({
    rules: ['r-muster-two', 'r-double-quest', 'r-barter'],
    goals: ['g-charge', 'g-the-feast'],
    hands: { a: ['a-royal-edict'] },
  });
  const n = play(s, 'a-royal-edict');
  expect(n.rules).toEqual([]);
  expectPrompt(n, 'choose-goal-to-keep', ['g-charge', 'g-the-feast']);
  const m = answer(n, ['g-the-feast']);
  expect(m.goals).toEqual(['g-the-feast']);
  expect(m.discard).toContain('g-charge');
  done(m, 'a-royal-edict');
});

test('Cut the Red Tape: removing Double Quest with 2 Goals prompts the actor for the Goal to keep', () => {
  const s = scenario({
    rules: ['r-double-quest', 'r-barter'],
    goals: ['g-charge', 'g-the-feast'],
    hands: { a: ['a-cut-the-red-tape'] },
  });
  const n = answer(play(s, 'a-cut-the-red-tape'), ['r-double-quest']);
  expect(n.rules).toEqual(['r-barter']);
  expectPrompt(n, 'choose-goal-to-keep', ['g-charge', 'g-the-feast']);
  const m = answer(n, ['g-charge']);
  expect(m.goals).toEqual(['g-charge']);
  done(m, 'a-cut-the-red-tape');
});
