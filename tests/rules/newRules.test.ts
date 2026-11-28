import { expect, test } from 'vitest';
import type { GameState } from '../../supabase/functions/_shared/rules/index.ts';
import { addLog, applyMove, findCard, getPlayer, registerEffect, removeRule, runStack } from '../../supabase/functions/_shared/rules/index.ts';
import { countAllCards, scenario } from './helpers.ts';

const P = (s: GameState, id: string) => s.players.find(p => p.id === id)!;
const ok = (r: ReturnType<typeof applyMove>): GameState => {
  if (!r.ok) throw new Error(`move failed: ${r.error}`);
  return r.state;
};

// Test effects: move a card from a's hand to b's hand; record whose turn it is.
registerEffect('test-give', (s, e) => {
  const id = e.card as string;
  const a = getPlayer(s, 'a');
  a.hand.splice(a.hand.indexOf(id), 1);
  getPlayer(s, 'b').hand.push(id);
});
registerEffect('test-mark', s => { addLog(s, `mark: turn ${s.turn.player}, phase ${s.turn.phase}`); });

test('same group replaces old rule', () => {
  const s = scenario({ rules: ['r-muster-two', 'r-barter'], hands: { a: ['r-muster-three'] } });
  s.turn.drawnFromRule = 2;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-muster-three' }, 0));
  expect(n.rules).toEqual(['r-barter', 'r-muster-three']);
  expect(n.discard).toContain('r-muster-two');
  expect(n.turn.plays).toBe(1);
  expect(countAllCards(n)).toBe(101);
});

test('a rule with no group is added beside the others', () => {
  const s = scenario({ rules: ['r-muster-two'], hands: { a: ['r-barter'] } });
  expect(ok(applyMove(s, 'a', { type: 'play', card: 'r-barter' }, 0)).rules).toEqual(['r-muster-two', 'r-barter']);
});

test('Draw rule raised mid-turn draws the difference', () => {
  const s = scenario({ hands: { a: ['r-muster-three', 'k-sword'] }, deck: ['k-gold', 'k-ale', 'k-bread'] });
  s.turn.drawnFromRule = 1;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-muster-three' }, 0));
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-gold', 'k-ale']);
  expect(n.turn.drawnFromRule).toBe(3);

  // Fortune's Wheel raises the Draw number too.
  const w = scenario({ rules: ['r-muster-two'], hands: { a: ['r-fortunes-wheel'] }, deck: ['k-gold', 'k-ale'] });
  w.turn.drawnFromRule = 2;
  const m = ok(applyMove(w, 'a', { type: 'play', card: 'r-fortunes-wheel' }, 0));
  expect(P(m, 'a').hand).toEqual(['k-gold']);
  expect(m.turn.drawnFromRule).toBe(3);
});

test('Draw rule lowered mid-turn does nothing', () => {
  const s = scenario({ rules: ['r-muster-three'], hands: { a: ['r-muster-two', 'k-sword'] }, deck: ['k-gold'] });
  s.turn.drawnFromRule = 3;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-muster-two' }, 0));
  expect(P(n, 'a').hand).toEqual(['k-sword']);
  expect(n.turn.drawnFromRule).toBe(3);
  expect(n.deck).toEqual(['k-gold']);
});

test('Play limit dropping below plays ends the turn', () => {
  const s = scenario({ rules: ['r-four-deeds'], plays: 3, hands: { a: ['r-two-deeds', 'k-sword'] }, deck: ['k-gold', 'k-ale'] });
  s.turn.drawnFromRule = 1;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-two-deeds' }, 0));
  expect(n.rules).toEqual(['r-two-deeds']);
  expect(n.discard).toContain('r-four-deeds');
  expect(n.turn.player).toBe('b');
  expect(P(n, 'b').hand).toEqual(['k-gold']);
  expect(n.turn.plays).toBe(0);
  expect(P(n, 'a').hand).toEqual(['k-sword']);
});

test('Play limit dropping to exactly plays does not end the turn', () => {
  const s = scenario({ rules: ['r-four-deeds'], plays: 1, hands: { a: ['r-two-deeds', 'k-sword'] } });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-two-deeds' }, 0));
  expect(n.turn.player).toBe('a');
  expect(n.turn.plays).toBe(2);
  expect(applyMove(n, 'a', { type: 'play', card: 'k-sword' }, 0)).toEqual({ ok: false, error: 'no-plays-left' });
});

test('turn end from a dropped Play limit waits for effects already on the stack', () => {
  const s = scenario({ rules: ['r-four-deeds'], plays: 3, hands: { a: ['r-two-deeds'] }, deck: ['k-gold'] });
  s.stack.push({ t: 'test-mark' });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-two-deeds' }, 0));
  expect(n.log.map(l => l.text)).toContain('mark: turn a, phase play');
  expect(n.turn.player).toBe('b');
});

test('new hand limit: other players get parallel discard prompts at once', () => {
  const s = scenario({
    timer: 60000,
    hands: { a: ['r-paupers-purse', 'k-sword', 'k-shield', 'k-gold'], b: ['k-ale', 'k-bread', 'k-lute', 'k-crown'], c: ['k-map', 'k-horse', 'k-torch'] },
  });
  s.turn.drawnFromRule = 1;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-paupers-purse' }, 1000));
  expect(n.pending).toHaveLength(2);
  const pb = n.pending.find(p => p.player === 'b')!;
  const pc = n.pending.find(p => p.player === 'c')!;
  expect(pb).toMatchObject({ kind: 'discard-to-limit', options: ['k-ale', 'k-bread', 'k-lute', 'k-crown'], min: 3, max: 3, deadline: 61000 });
  expect(pc).toMatchObject({ kind: 'discard-to-limit', options: ['k-map', 'k-horse', 'k-torch'], min: 2, max: 2, deadline: 61000 });
  expect(n.pending.some(p => p.player === 'a')).toBe(false);

  // Parallel: c may answer first.
  const m = ok(applyMove(n, 'c', { type: 'answer', promptId: pc.id, choice: ['k-map', 'k-torch'] }, 2000));
  expect(m.pending.map(p => p.id)).toEqual([pb.id]);
  expect(P(m, 'c').hand).toEqual(['k-horse']);
  const o = ok(applyMove(m, 'b', { type: 'answer', promptId: pb.id, choice: ['k-ale', 'k-bread', 'k-crown'] }, 3000));
  expect(o.pending).toEqual([]);
  expect(P(o, 'b').hand).toEqual(['k-lute']);
  expect(P(o, 'a').hand).toEqual(['k-sword', 'k-shield', 'k-gold']);
  expect(o.turn.player).toBe('a');
  expect(countAllCards(o)).toBe(101);
});

test('new keeper limit: other players discard Keepers at once, Creepers do not count', () => {
  const s = scenario({ hands: { a: ['r-small-keep'] }, inPlay: { b: ['k-ale', 'k-bread', 'k-lute', 'c-dragon'], c: ['k-map', 'k-horse', 'c-curse'] } });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-small-keep' }, 0));
  expect(n.pending).toHaveLength(1);
  expect(n.pending[0]).toMatchObject({ player: 'b', kind: 'discard-to-limit', options: ['k-ale', 'k-bread', 'k-lute'], min: 1, max: 1 });
});

test('cards given to another player over the limit create a prompt', () => {
  const s = scenario({ rules: ['r-paupers-purse'], hands: { a: ['k-sword', 'k-shield'], b: ['k-gold'] } });
  s.stack.push({ t: 'test-give', card: 'k-sword' });
  runStack(s, 0);
  expect(s.pending).toHaveLength(1);
  expect(s.pending[0]).toMatchObject({ player: 'b', kind: 'discard-to-limit', options: ['k-gold', 'k-sword'], min: 1, max: 1 });
});

test('Double Quest: third goal asks which old goal to discard', () => {
  const s = scenario({ rules: ['r-double-quest'], goals: ['g-charge', 'g-the-feast'], hands: { a: ['g-fortress', 'k-sword'] } });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'g-fortress' }, 0));
  expect(n.pending).toHaveLength(1);
  const pr = n.pending[0]!;
  expect(pr).toMatchObject({ player: 'a', kind: 'choose-cards', options: ['g-charge', 'g-the-feast'], min: 1, max: 1 });
  expect(n.goals).toEqual(['g-charge', 'g-the-feast']);
  expect(findCard(n, 'g-fortress')).toEqual({ zone: 'resolving' });
  expect(countAllCards(n)).toBe(101);
  const m = ok(applyMove(n, 'a', { type: 'answer', promptId: pr.id, choice: ['g-the-feast'] }, 0));
  expect(m.goals).toEqual(['g-charge', 'g-fortress']);
  expect(m.discard).toContain('g-the-feast');
  expect(m.resolving).toEqual([]);
  expect(countAllCards(m)).toBe(101);
});

test('Double Quest with 0 or 1 goals just adds the new goal', () => {
  const one = scenario({ rules: ['r-double-quest'], goals: ['g-charge'], hands: { a: ['g-fortress'] } });
  expect(ok(applyMove(one, 'a', { type: 'play', card: 'g-fortress' }, 0)).goals).toEqual(['g-charge', 'g-fortress']);
  const none = scenario({ rules: ['r-double-quest'], hands: { a: ['g-fortress'] } });
  expect(ok(applyMove(none, 'a', { type: 'play', card: 'g-fortress' }, 0)).goals).toEqual(['g-fortress']);
  // Without Double Quest the single slot still replaces.
  const single = scenario({ goals: ['g-charge'], hands: { a: ['g-fortress'] } });
  expect(ok(applyMove(single, 'a', { type: 'play', card: 'g-fortress' }, 0)).goals).toEqual(['g-fortress']);
});

test('Double Quest removed with 2 goals: chooser keeps one', () => {
  const s = scenario({ rules: ['r-double-quest', 'r-barter'], goals: ['g-charge', 'g-the-feast'] });
  removeRule(s, 'r-double-quest', 'b', 0);
  expect(s.rules).toEqual(['r-barter']);
  expect(s.discard).toContain('r-double-quest');
  expect(s.pending).toHaveLength(1);
  const pr = s.pending[0]!;
  expect(pr).toMatchObject({ player: 'b', kind: 'choose-goal-to-keep', options: ['g-charge', 'g-the-feast'], min: 1, max: 1 });
  const n = ok(applyMove(s, 'b', { type: 'answer', promptId: pr.id, choice: ['g-the-feast'] }, 0));
  expect(n.goals).toEqual(['g-the-feast']);
  expect(n.discard).toContain('g-charge');
  expect(countAllCards(n)).toBe(101);

  const one = scenario({ rules: ['r-double-quest'], goals: ['g-charge'] });
  removeRule(one, 'r-double-quest', 'b', 0);
  expect(one.pending).toEqual([]);
  expect(one.goals).toEqual(['g-charge']);
});

test('removeRule with a lower Draw number does nothing more', () => {
  const s = scenario({ rules: ['r-muster-three'], deck: ['k-gold'] });
  s.turn.drawnFromRule = 3;
  removeRule(s, 'r-muster-three', 'a', 0);
  expect(s.rules).toEqual([]);
  expect(s.turn.drawnFromRule).toBe(3);
  expect(P(s, 'a').hand).toEqual([]);
});

test('Deeds Unbound: must play whole hand, including cards drawn mid-turn', () => {
  const s = scenario({ rules: ['r-deeds-unbound'], hands: { a: ['k-sword', 'k-shield', 'r-muster-two'] }, deck: ['k-gold', 'k-ale'] });
  s.turn.drawnFromRule = 1;
  let n = ok(applyMove(s, 'a', { type: 'play', card: 'k-sword' }, 0));
  n = ok(applyMove(n, 'a', { type: 'play', card: 'k-shield' }, 0));
  expect(applyMove(n, 'a', { type: 'end-turn' }, 0)).toEqual({ ok: false, error: 'plays-remaining' });
  n = ok(applyMove(n, 'a', { type: 'play', card: 'r-muster-two' }, 0));
  expect(P(n, 'a').hand).toEqual(['k-gold']);
  expect(n.turn.plays).toBe(3);
  expect(applyMove(n, 'a', { type: 'end-turn' }, 0)).toEqual({ ok: false, error: 'plays-remaining' });
  n = ok(applyMove(n, 'a', { type: 'play', card: 'k-gold' }, 0));
  expect(n.turn.player).toBe('a');
  n = ok(applyMove(n, 'a', { type: 'end-turn' }, 0));
  expect(n.turn.player).toBe('b');
});
