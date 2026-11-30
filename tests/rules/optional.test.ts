import { expect, test } from 'vitest';
import type { GameState, Move } from '../../supabase/functions/_shared/rules/index.ts';
import { applyMove, isType, legalMoves } from '../../supabase/functions/_shared/rules/internal.ts';
import { countAllCards, scenario } from './helpers.ts';

const P = (s: GameState, id: string) => s.players.find(p => p.id === id)!;
const ok = (r: ReturnType<typeof applyMove>): GameState => {
  if (!r.ok) throw new Error(`move failed: ${r.error}`);
  return r.state;
};
const err = (r: ReturnType<typeof applyMove>) => (r.ok ? 'ok' : r.error);
const use = (rule: 'barter' | 'wandering-bard' | 'fortune-teller'): Move => ({ type: 'use', rule });

// --- Blindfolded Joust ---------------------------------------------------------

test('Blindfolded Joust: first play must be random; play-random plays a card from hand', () => {
  const hand = ['k-sword', 'k-shield', 'k-chariot'];
  const s = scenario({ rules: ['r-blindfolded-joust'], hands: { a: hand }, deck: ['k-gold', 'k-ale', 'k-lute'] });
  expect(err(applyMove(s, 'a', { type: 'play', card: 'k-sword' }, 0))).toBe('must-play-random');
  const n = ok(applyMove(s, 'a', { type: 'play-random' }, 0));
  expect(n.turn.plays).toBe(1);
  expect(P(n, 'a').hand).toHaveLength(2);
  expect(P(n, 'a').inPlay).toHaveLength(1);
  expect(hand).toContain(P(n, 'a').inPlay[0]);
  expect(n.rng).not.toEqual(s.rng);
  expect(countAllCards(n)).toBe(101);
});

test('Blindfolded Joust only affects the first normal play', () => {
  const s = scenario({
    rules: ['r-blindfolded-joust', 'r-two-deeds', 'r-fortune-teller'],
    hands: { a: ['k-sword', 'k-shield', 'k-chariot'] }, deck: ['k-gold', 'k-ale', 'k-lute'],
  });
  // A forced play (Fortune Teller) does not count: the next normal play is still the first one.
  const f = ok(applyMove(s, 'a', use('fortune-teller'), 0));
  expect(P(f, 'a').inPlay).toEqual(['k-gold']);
  expect(f.turn.plays).toBe(0);
  expect(err(applyMove(f, 'a', { type: 'play', card: 'k-sword' }, 0))).toBe('must-play-random');
  const r = ok(applyMove(f, 'a', { type: 'play-random' }, 0));
  expect(r.turn.plays).toBe(1);
  // Second normal play: free choice; play-random is no longer legal.
  const left = P(r, 'a').hand[0]!;
  expect(err(applyMove(r, 'a', { type: 'play-random' }, 0))).toBe('invalid-choice');
  const n = ok(applyMove(r, 'a', { type: 'play', card: left }, 0));
  expect(n.turn.plays).toBe(2);
  expect(P(n, 'a').inPlay).toContain(left);
});

test('play-random errors: rule not in play, wrong phase, empty hand', () => {
  const none = scenario({ hands: { a: ['k-sword'] } });
  expect(err(applyMove(none, 'a', { type: 'play-random' }, 0))).toBe('rule-not-in-play');
  const start = scenario({ rules: ['r-blindfolded-joust'], hands: { a: ['k-sword'] }, phase: 'start' });
  expect(err(applyMove(start, 'a', { type: 'play-random' }, 0))).toBe('wrong-phase');
  const empty = scenario({ rules: ['r-blindfolded-joust'] });
  expect(err(applyMove(empty, 'a', { type: 'play-random' }, 0))).toBe('card-not-in-hand');
});

// --- Barter ----------------------------------------------------------------------

test('Barter draws one card per play left, then ends the turn', () => {
  const s = scenario({
    rules: ['r-barter', 'r-three-deeds'], plays: 1,
    hands: { a: ['k-sword', 'k-shield'] }, deck: ['k-gold', 'k-ale', 'k-lute', 'k-bread'],
  });
  const n = ok(applyMove(s, 'a', use('barter'), 0));
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-shield', 'k-gold', 'k-ale']);
  expect(n.turn.player).toBe('b');
  expect(n.turn.phase).toBe('play');
  expect(P(n, 'b').hand).toEqual(['k-lute']);
  expect(countAllCards(n)).toBe(101);
});

test('Barter under Deeds Unbound draws hand-size cards', () => {
  const s = scenario({
    rules: ['r-barter', 'r-deeds-unbound'], plays: 2,
    hands: { a: ['k-sword', 'k-shield', 'k-chariot'] }, deck: ['k-gold', 'k-ale', 'k-lute', 'k-bread'],
  });
  const n = ok(applyMove(s, 'a', use('barter'), 0));
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-shield', 'k-chariot', 'k-gold', 'k-ale', 'k-lute']);
  expect(n.turn.player).toBe('b');
});

test('Barter with no plays left draws nothing and still ends the turn; Fortune\'s Wheel does not change it', () => {
  const s = scenario({
    rules: ['r-barter', 'r-fortunes-wheel'], plays: 2,
    hands: { a: ['k-sword'] }, deck: ['k-gold', 'k-ale'],
  });
  // Basic Play 1 + Wheel = 2 plays allowed, 2 made: 0 left.
  const n = ok(applyMove(s, 'a', use('barter'), 0));
  expect(P(n, 'a').hand).toEqual(['k-sword']);
  expect(n.turn.player).toBe('b');
});

test('Barter errors: rule not in play, wrong phase', () => {
  expect(err(applyMove(scenario({ hands: { a: ['k-sword'] } }), 'a', use('barter'), 0))).toBe('rule-not-in-play');
  const s = scenario({ rules: ['r-barter'], hands: { a: ['k-sword'] }, phase: 'start' });
  expect(err(applyMove(s, 'a', use('barter'), 0))).toBe('wrong-phase');
});

// --- Wandering Bard ------------------------------------------------------------

test('Wandering Bard: discard chosen Goals from hand and draw that many', () => {
  const s = scenario({
    rules: ['r-wandering-bard'],
    hands: { a: ['g-charge', 'k-sword', 'g-goose-knight'] }, deck: ['k-gold', 'k-ale', 'k-lute'],
  });
  const p = ok(applyMove(s, 'a', use('wandering-bard'), 0));
  expect(p.pending).toHaveLength(1);
  const pr = p.pending[0]!;
  expect(pr).toMatchObject({ player: 'a', kind: 'choose-cards', options: ['g-charge', 'g-goose-knight'], min: 1, max: 2 });
  // Choosing nothing would waste the use: it must be at least one Goal.
  expect(err(applyMove(p, 'a', { type: 'answer', promptId: pr.id, choice: [] }, 0))).toBe('invalid-choice');
  expect(p.turn.usedOnce).toEqual(['wandering-bard']);
  const n = ok(applyMove(p, 'a', { type: 'answer', promptId: pr.id, choice: ['g-charge', 'g-goose-knight'] }, 0));
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-gold', 'k-ale']);
  expect(n.discard).toEqual(expect.arrayContaining(['g-charge', 'g-goose-knight']));
  expect(n.turn.plays).toBe(0);
  expect(countAllCards(n)).toBe(101);
});

test('Wandering Bard twice in a turn is rejected', () => {
  const s = scenario({ rules: ['r-wandering-bard'], hands: { a: ['g-charge', 'k-sword'] }, deck: ['k-gold', 'k-ale'] });
  const p = ok(applyMove(s, 'a', use('wandering-bard'), 0));
  const n = ok(applyMove(p, 'a', { type: 'answer', promptId: p.pending[0]!.id, choice: ['g-charge'] }, 0));
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-gold']);
  expect(err(applyMove(n, 'a', use('wandering-bard'), 0))).toBe('once-per-turn-used');
});

test('Wandering Bard with no Goals in hand is rejected and not offered; the use is not spent', () => {
  const s = scenario({ rules: ['r-wandering-bard'], hands: { a: ['k-sword'] }, deck: ['k-gold'] });
  expect(applyMove(s, 'a', use('wandering-bard'), 0)).toEqual({ ok: false, error: 'invalid-choice' });
  expect(legalMoves(s, 'a')).not.toContainEqual(use('wandering-bard'));
  expect(s.turn.usedOnce).toEqual([]);
  const withGoal = scenario({ rules: ['r-wandering-bard'], hands: { a: ['k-sword', 'g-charge'] }, deck: ['k-gold'] });
  expect(legalMoves(withGoal, 'a')).toContainEqual(use('wandering-bard'));
  expect(err(applyMove(scenario({ hands: { a: ['g-charge'] } }), 'a', use('wandering-bard'), 0))).toBe('rule-not-in-play');
});

test('Wandering Bard answer discards only chosen Goals still in the hand', () => {
  const s = scenario({ rules: ['r-wandering-bard'], hands: { a: ['g-charge', 'g-the-feast', 'k-sword'] }, deck: ['k-gold', 'k-ale'] });
  const p = ok(applyMove(s, 'a', use('wandering-bard'), 0));
  // Simulate the card leaving the hand while the prompt is open.
  P(p, 'a').hand = P(p, 'a').hand.filter(id => id !== 'g-charge');
  P(p, 'b').hand.push('g-charge');
  const n = ok(applyMove(p, 'a', { type: 'answer', promptId: p.pending[0]!.id, choice: ['g-charge', 'g-the-feast'] }, 0));
  expect(P(n, 'b').hand).toContain('g-charge');
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-gold']);
  expect(countAllCards(n)).toBe(101);
});

// --- Fortune Teller --------------------------------------------------------------

test('Fortune Teller plays the top card of the deck', () => {
  const s = scenario({ rules: ['r-fortune-teller'], hands: { a: ['k-sword'] }, deck: ['r-muster-two', 'k-gold', 'k-ale'] });
  const n = ok(applyMove(s, 'a', use('fortune-teller'), 0));
  expect(n.rules).toContain('r-muster-two');
  expect(n.staging).toEqual([]);
  expect(n.turn.usedOnce).toEqual(['fortune-teller']);
  // Muster Two raises the Draw number mid-turn: the draw-raise hook draws 1.
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-gold']);
  expect(err(applyMove(n, 'a', use('fortune-teller'), 0))).toBe('once-per-turn-used');
  expect(countAllCards(n)).toBe(101);
});

test('Fortune Teller draws a creeper: placed, use spent, nothing played', () => {
  const s = scenario({ rules: ['r-fortune-teller'], hands: { a: ['k-sword'] }, deck: ['c-dragon', 'k-gold', 'k-ale'] });
  const n = ok(applyMove(s, 'a', use('fortune-teller'), 0));
  expect(P(n, 'a').inPlay).toEqual(['c-dragon']);
  expect(P(n, 'a').hand).toEqual(['k-sword']);
  expect(n.deck).toEqual(['k-gold', 'k-ale']);
  expect(n.staging).toEqual([]);
  expect(n.turn.plays).toBe(0);
  expect(n.turn.usedOnce).toEqual(['fortune-teller']);
  expect(err(applyMove(n, 'a', use('fortune-teller'), 0))).toBe('once-per-turn-used');
  expect(countAllCards(n)).toBe(101);
});

test('Fortune Teller play does not count toward plays', () => {
  const s = scenario({ rules: ['r-fortune-teller'], hands: { a: ['k-sword'] }, deck: ['k-gold', 'k-ale'] });
  const n = ok(applyMove(s, 'a', use('fortune-teller'), 0));
  expect(P(n, 'a').inPlay).toEqual(['k-gold']);
  expect(n.turn.plays).toBe(0);
  expect(err(applyMove(n, 'a', { type: 'end-turn' }, 0))).toBe('plays-remaining');
  const m = ok(applyMove(n, 'a', { type: 'play', card: 'k-sword' }, 0));
  expect(m.turn.plays).toBe(1);
});

test('Fortune Teller with deck and discard empty spends the use and does nothing', () => {
  const s = scenario({ rules: ['r-fortune-teller'], hands: { a: ['k-sword'] }, deck: [] });
  // Move the whole discard pile to b, so there is nothing to draw.
  for (const id of s.discard) (isType(id, 'creeper') ? P(s, 'b').inPlay : P(s, 'b').hand).push(id);
  s.discard = [];
  const n = ok(applyMove(s, 'a', use('fortune-teller'), 0));
  expect(n.turn.usedOnce).toEqual(['fortune-teller']);
  expect(P(n, 'a').inPlay).toEqual([]);
  expect(n.staging).toEqual([]);
  expect(countAllCards(n)).toBe(101);
});

test('use errors: wrong phase, rule not in play, unknown rule', () => {
  const s = scenario({ rules: ['r-fortune-teller'], hands: { a: ['k-sword'] }, phase: 'start' });
  expect(err(applyMove(s, 'a', use('fortune-teller'), 0))).toBe('wrong-phase');
  expect(err(applyMove(scenario({}), 'a', use('fortune-teller'), 0))).toBe('rule-not-in-play');
  expect(err(applyMove(scenario({ rules: ['r-barter'] }), 'a', { type: 'use', rule: 'nope' } as unknown as Move, 0))).toBe('invalid-choice');
  expect(err(applyMove(scenario({ rules: ['r-barter'] }), 'b', use('barter'), 0))).toBe('not-your-turn');
});

test('use rejects a non-string rule (client input)', () => {
  const asRule = (v: unknown) => ({ type: 'use', rule: v }) as unknown as Move;
  const s = scenario({ rules: ['r-fortune-teller', 'r-barter', 'r-wandering-bard'], hands: { a: ['k-sword'] }, deck: ['k-gold', 'k-ale'] });
  for (const v of [['fortune-teller'], ['barter'], ['wandering-bard'], 1, null, { toString: () => 'barter' }]) {
    expect(applyMove(s, 'a', asRule(v), 0)).toEqual({ ok: false, error: 'invalid-choice' });
  }
  // Fortune Teller not in play: an array rule must not fall through to it.
  const b = scenario({ rules: ['r-barter'], hands: { a: ['k-sword'] } });
  expect(applyMove(b, 'a', asRule(['barter']), 0)).toEqual({ ok: false, error: 'invalid-choice' });
  // After a real use, an array rule cannot sneak a second one.
  const n = ok(applyMove(s, 'a', use('fortune-teller'), 0));
  expect(applyMove(n, 'a', asRule(['fortune-teller']), 0)).toEqual({ ok: false, error: 'invalid-choice' });
  expect(n.turn.usedOnce).toEqual(['fortune-teller']);
});

test('use while the Wandering Bard prompt is pending is rejected', () => {
  const s = scenario({ rules: ['r-wandering-bard', 'r-fortune-teller'], hands: { a: ['g-charge', 'k-sword'] }, deck: ['k-gold'] });
  const p = ok(applyMove(s, 'a', use('wandering-bard'), 0));
  expect(err(applyMove(p, 'a', use('fortune-teller'), 0))).toBe('must-answer-prompt');
});
