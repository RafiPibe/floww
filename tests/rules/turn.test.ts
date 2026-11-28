import { expect, test } from 'vitest';
import type { GameState } from '../../supabase/functions/_shared/rules/index.ts';
import { applyMove, emptyPocketsCount, enforceOffTurnLimits, registerAfterStep, runStack } from '../../supabase/functions/_shared/rules/internal.ts';
import { countAllCards, scenario } from './helpers.ts';

const P = (s: GameState, id: string) => s.players.find(p => p.id === id)!;
const ok = (r: ReturnType<typeof applyMove>): GameState => {
  if (!r.ok) throw new Error(`move failed: ${r.error}`);
  return r.state;
};
const start = (s: GameState, now = 0): GameState => {
  s.turn.phase = 'start';
  s.stack.push({ t: 'start-turn' });
  runStack(s, now);
  return s;
};

test('turn start: draw 1 with basic rules', () => {
  const s = start(scenario({ hands: { a: ['k-sword'] }, deck: ['k-shield', 'k-gold'], plays: 3 }));
  expect(P(s, 'a').hand).toEqual(['k-sword', 'k-shield']);
  expect(s.turn.phase).toBe('play');
  expect(s.turn.plays).toBe(0);
  expect(s.turn.drawnFromRule).toBe(1);
  expect(s.turn.deadline).toBeNull();
  expect(countAllCards(s)).toBe(101);
});

test('turn start resets the turn state and the step count, keeps extraTurns, sets the deadline', () => {
  const s = scenario({ hands: { a: ['k-sword'] }, timer: 60000 });
  s.turn.steps = 150; s.turn.usedOnce = ['fortune-teller']; s.turn.firstPlayDone = true; s.turn.extraTurns = 2;
  s.turn.pausedRemainingMs = 5;
  start(s, 1000);
  expect(s.turn.steps).toBeLessThan(5);
  expect(s.turn.usedOnce).toEqual([]);
  expect(s.turn.firstPlayDone).toBe(false);
  expect(s.turn.extraTurns).toBe(2);
  expect(s.turn.deadline).toBe(61000);
  expect(s.turn.pausedRemainingMs).toBeNull();
});

test('Plague at start prompts discard of another card; with none, plague is discarded', () => {
  const s = start(scenario({ inPlay: { a: ['c-plague', 'k-sword', 'k-shield'] }, deck: ['k-gold', 'k-ale'] }));
  expect(s.pending).toHaveLength(1);
  const pr = s.pending[0]!;
  expect(pr).toMatchObject({ player: 'a', kind: 'plague-discard', options: ['k-sword', 'k-shield'], min: 1, max: 1 });
  expect(P(s, 'a').hand).toEqual([]); // the draw waits for the prompt
  const n = ok(applyMove(s, 'a', { type: 'answer', promptId: pr.id, choice: ['k-shield'] }, 0));
  expect(P(n, 'a').inPlay).toEqual(['c-plague', 'k-sword']);
  expect(n.discard).toContain('k-shield');
  expect(P(n, 'a').hand).toEqual(['k-gold']);
  expect(n.turn.phase).toBe('play');
  expect(countAllCards(n)).toBe(101);

  const alone = start(scenario({ inPlay: { a: ['c-plague'] }, deck: ['k-gold'] }));
  expect(alone.pending).toEqual([]);
  expect(P(alone, 'a').inPlay).toEqual([]);
  expect(alone.discard).toContain('c-plague');
  expect(P(alone, 'a').hand).toEqual(['k-gold']);
});

test('Plague answer discards only a chosen card still in front of the player', () => {
  const s = start(scenario({ inPlay: { a: ['c-plague', 'k-sword', 'k-shield'] }, deck: ['k-gold', 'k-ale'] }));
  // Simulate the chosen card moving while the prompt is open.
  P(s, 'a').inPlay = P(s, 'a').inPlay.filter(id => id !== 'k-shield');
  P(s, 'b').inPlay.push('k-shield');
  const n = ok(applyMove(s, 'a', { type: 'answer', promptId: s.pending[0]!.id, choice: ['k-shield'] }, 0));
  expect(P(n, 'b').inPlay).toContain('k-shield');
  expect(P(n, 'a').inPlay).toEqual(['c-plague', 'k-sword']);
  expect(countAllCards(n)).toBe(101);
});

test('order: Plague, then Empty Pockets, then draw', () => {
  const deck = ['k-gold', 'k-ale', 'k-bread', 'k-lute', 'k-crown'];
  const s = start(scenario({ rules: ['r-empty-pockets'], inPlay: { a: ['c-plague', 'k-sword'] }, deck }));
  expect(s.pending[0]!.kind).toBe('plague-discard');
  expect(P(s, 'a').hand).toEqual([]);
  const n = ok(applyMove(s, 'a', { type: 'answer', promptId: s.pending[0]!.id, choice: ['k-sword'] }, 0));
  expect(P(n, 'a').hand).toEqual(['k-gold', 'k-ale', 'k-bread', 'k-lute']);
  expect(n.turn.drawnFromRule).toBe(1);

  // Without the rule, an empty hand draws only the normal 1.
  const plain = start(scenario({ deck }));
  expect(P(plain, 'a').hand).toEqual(['k-gold']);
  // With the rule but a non-empty hand, no Empty Pockets draw.
  const held = start(scenario({ rules: ['r-empty-pockets'], hands: { a: ['k-sword'] }, deck }));
  expect(P(held, 'a').hand).toEqual(['k-sword', 'k-gold']);
});

test('emptyPocketsCount is 0 unless Empty Pockets is in play', () => {
  expect(emptyPocketsCount(scenario({}))).toBe(0);
  expect(emptyPocketsCount(scenario({ rules: ['r-fortunes-wheel'] }))).toBe(0);
  expect(emptyPocketsCount(scenario({ rules: ['r-empty-pockets'] }))).toBe(3);
});

test('end-turn rejected while plays remain and hand not empty', () => {
  const s = scenario({ hands: { a: ['k-sword'] } });
  expect(applyMove(s, 'a', { type: 'end-turn' }, 0)).toEqual({ ok: false, error: 'plays-remaining' });
  const two = scenario({ rules: ['r-two-deeds'], hands: { a: ['k-sword', 'k-shield'] }, plays: 1 });
  expect(applyMove(two, 'a', { type: 'end-turn' }, 0)).toEqual({ ok: false, error: 'plays-remaining' });
  expect(applyMove(scenario({ hands: { b: ['k-sword'] } }), 'b', { type: 'end-turn' }, 0)).toEqual({ ok: false, error: 'not-your-turn' });
});

test('end-turn allowed with empty hand', () => {
  const s = scenario({ hands: { a: [] }, deck: ['k-gold', 'k-ale'] });
  const n = ok(applyMove(s, 'a', { type: 'end-turn' }, 0));
  expect(n.turn.player).toBe('b');
  expect(P(n, 'b').hand).toEqual(['k-gold']);
  expect(n.turn.phase).toBe('play');

  const done = scenario({ hands: { a: ['k-sword'] }, plays: 1 });
  expect(ok(applyMove(done, 'a', { type: 'end-turn' }, 0)).turn.player).toBe('b');
});

test('no-plays-left when limit reached', () => {
  const s = scenario({ hands: { a: ['k-sword'] }, plays: 1 });
  expect(applyMove(s, 'a', { type: 'play', card: 'k-sword' }, 0)).toEqual({ ok: false, error: 'no-plays-left' });
  const two = scenario({ rules: ['r-two-deeds'], hands: { a: ['k-sword'] }, plays: 1 });
  expect(ok(applyMove(two, 'a', { type: 'play', card: 'k-sword' }, 0)).turn.plays).toBe(2);
  // Error order: card-not-in-hand and wrong-phase come first.
  expect(applyMove(s, 'a', { type: 'play', card: 'k-gold' }, 0)).toEqual({ ok: false, error: 'card-not-in-hand' });
});

test('forced plays do not count and are not blocked by the play limit', () => {
  const s = scenario({ discard: ['k-sword'], plays: 1 });
  s.stack.push({ t: 'play-card', player: 'a', card: 'k-sword', counts: false });
  runStack(s, 0);
  expect(P(s, 'a').inPlay).toEqual(['k-sword']);
  expect(s.turn.plays).toBe(1);
  expect(s.turn.player).toBe('a');
});

test('end of turn discards to hand limit then keeper limit via prompts', () => {
  const s = scenario({
    rules: ['r-merchants-satchel', 'r-small-keep'],
    hands: { a: ['k-gold', 'k-ale', 'k-bread', 'k-lute'] },
    inPlay: { a: ['k-sword', 'k-shield', 'k-crown', 'c-dragon'] },
    plays: 1,
  });
  const n = ok(applyMove(s, 'a', { type: 'end-turn' }, 0));
  expect(n.turn.phase).toBe('end');
  expect(n.pending).toHaveLength(1);
  const hp = n.pending[0]!;
  expect(hp).toMatchObject({ player: 'a', kind: 'discard-to-limit', options: ['k-gold', 'k-ale', 'k-bread', 'k-lute'], min: 2, max: 2 });
  const m = ok(applyMove(n, 'a', { type: 'answer', promptId: hp.id, choice: ['k-ale', 'k-lute'] }, 0));
  expect(P(m, 'a').hand).toEqual(['k-gold', 'k-bread']);
  expect(m.pending).toHaveLength(1);
  const kp = m.pending[0]!;
  expect(kp).toMatchObject({ player: 'a', kind: 'discard-to-limit', options: ['k-sword', 'k-shield', 'k-crown'], min: 1, max: 1 });
  expect(m.turn.player).toBe('a');
  const o = ok(applyMove(m, 'a', { type: 'answer', promptId: kp.id, choice: ['k-crown'] }, 0));
  expect(P(o, 'a').inPlay).toEqual(['k-sword', 'k-shield', 'c-dragon']);
  expect(o.discard).toEqual(expect.arrayContaining(['k-ale', 'k-lute', 'k-crown']));
  expect(o.turn.player).toBe('b');
  expect(o.turn.phase).toBe('play');
  expect(countAllCards(o)).toBe(101);
});

test('end of turn under the limits asks nothing', () => {
  const s = scenario({ rules: ['r-merchants-satchel', 'r-small-keep'], hands: { a: ['k-gold'] }, inPlay: { a: ['k-sword'] }, plays: 1 });
  const n = ok(applyMove(s, 'a', { type: 'end-turn' }, 0));
  expect(n.pending).toEqual([]);
  expect(n.turn.player).toBe('b');
});

test('Second Wind extra turn: same player starts again', () => {
  const s = scenario({ hands: { a: [] }, deck: ['k-gold', 'k-ale'] });
  s.turn.extraTurns = 1;
  const n = ok(applyMove(s, 'a', { type: 'end-turn' }, 0));
  expect(n.turn.player).toBe('a');
  expect(n.turn.extraTurns).toBe(0);
  expect(P(n, 'a').hand).toEqual(['k-gold']);
  const m = ok(applyMove(n, 'a', { type: 'play', card: 'k-gold' }, 0));
  expect(ok(applyMove(m, 'a', { type: 'end-turn' }, 0)).turn.player).toBe('b');
});

test('turn order skips removed players', () => {
  const s = scenario({ hands: { a: [] }, removed: ['b'] });
  expect(ok(applyMove(s, 'a', { type: 'end-turn' }, 0)).turn.player).toBe('c');
  const wrap = scenario({ turn: 'c', hands: { c: [] }, removed: ['a'] });
  expect(ok(applyMove(wrap, 'c', { type: 'end-turn' }, 0)).turn.player).toBe('b');
});

test('end-turn move is rejected outside the play phase', () => {
  const s = scenario({ hands: { a: [] }, phase: 'end' });
  expect(applyMove(s, 'a', { type: 'end-turn' }, 0)).toEqual({ ok: false, error: 'wrong-phase' });
});

test('enforceOffTurnLimits does not duplicate open prompts', () => {
  const s = scenario({ rules: ['r-paupers-purse'], hands: { b: ['k-gold', 'k-ale'] } });
  enforceOffTurnLimits(s, 0);
  enforceOffTurnLimits(s, 0);
  expect(s.pending).toHaveLength(1);
  expect(s.pending[0]).toMatchObject({ player: 'b', kind: 'discard-to-limit', min: 1, max: 1 });
});

test('off-turn keeper limit prompt follows an answered hand limit prompt', () => {
  const s = scenario({ rules: ['r-paupers-purse', 'r-small-keep'], hands: { b: ['k-gold', 'k-ale'] }, inPlay: { b: ['k-sword', 'k-shield', 'k-crown'] } });
  enforceOffTurnLimits(s, 0);
  expect(s.pending).toHaveLength(1);
  const n = ok(applyMove(s, 'b', { type: 'answer', promptId: s.pending[0]!.id, choice: ['k-gold'] }, 0));
  expect(n.pending).toHaveLength(1);
  expect(n.pending[0]).toMatchObject({ player: 'b', kind: 'discard-to-limit', options: ['k-sword', 'k-shield', 'k-crown'], min: 1, max: 1 });
});

test('a Creeper drawn by the draw-raise hook gets its passive at once (Taxes + Gold)', () => {
  const s = scenario({
    rules: ['r-tavern-night', 'r-two-deeds'], hands: { a: ['k-ale', 'k-sword'] }, inPlay: { a: ['k-gold'] }, deckTop: ['c-taxes', 'k-bread'],
  });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'k-ale' }, 0));
  expect(P(n, 'a').inPlay).toEqual(['k-ale']);
  expect(n.discard).toEqual(expect.arrayContaining(['c-taxes', 'k-gold']));
  expect(P(n, 'a').hand).toEqual(['k-sword', 'k-bread']); // the replacement card
  expect(countAllCards(n)).toBe(101);
});

test('a Creeper drawn by the draw-raise hook does not delay the win check (Curse + Potion)', () => {
  const s = scenario({
    rules: ['r-tavern-night'], goals: ['g-the-feast'],
    hands: { a: ['k-ale'] }, inPlay: { a: ['k-potion', 'k-bread'] }, deckTop: ['c-curse'],
  });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'k-ale' }, 0));
  expect(P(n, 'a').inPlay).not.toContain('c-curse');
  expect(n.winner).toBe('a');
  expect(n.ended).toBe('win');
});

// --- I1b: hooks rerun until Creeper passives settle ---------------------------------------------

test('Taxes drawn by the draw-raise hook: the second passive pass changes Keepers, and the owed Alms draw happens', () => {
  const s = scenario({
    rules: ['r-alms-for-the-poor', 'r-two-deeds'],
    hands: { a: ['r-muster-two'] },
    inPlay: { a: ['k-gold'], b: ['k-sword'], c: ['k-shield'] },
    deckTop: ['c-taxes', 'k-bread', 'k-ale', 'k-lute'],
  });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-muster-two' }, 0));
  expect(P(n, 'a').inPlay).toEqual([]);
  expect(n.discard).toEqual(expect.arrayContaining(['c-taxes', 'k-gold']));
  expect(P(n, 'a').hand).toEqual(['k-bread', 'k-ale']);
  expect(n.turn.drawnFromRule).toBe(3);
  expect(countAllCards(n)).toBe(101);
});

test('hooks run once on an ordinary step and add no duplicate prompts or end-turn', () => {
  let calls = 0;
  registerAfterStep(() => { calls += 1; });
  const s = scenario({ hands: { a: ['k-sword', 'k-shield', 'k-gold', 'k-ale', 'k-bread', 'k-lute'] }, plays: 0 });
  calls = 0;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'k-sword' }, 0));
  expect(calls).toBe(1);
  expect(n.stack.filter(e => e.t === 'end-turn').length).toBeLessThanOrEqual(1);
  expect(new Set(n.pending.map(pr => `${pr.player}:${pr.kind}`)).size).toBe(n.pending.length);
});

test('the settle loop terminates: a hook that keeps re-creating Taxes + Gold runs at most 4 rounds', () => {
  let calls = 0;
  let active = false;
  registerAfterStep(s => {
    if (!active) return;
    calls += 1;
    const i1 = s.discard.lastIndexOf('c-taxes');
    const i2 = s.discard.lastIndexOf('k-gold');
    if (i1 < 0 || i2 < 0) return;
    s.discard = s.discard.filter(id => id !== 'c-taxes' && id !== 'k-gold');
    P(s, 'a').inPlay.push('c-taxes', 'k-gold');
  });
  const s = scenario({ hands: { a: ['k-sword'] }, inPlay: { a: ['c-taxes', 'k-gold'] }, plays: 0 });
  active = true;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'k-sword' }, 0));
  active = false;
  expect(calls).toBe(4);
  expect(P(n, 'a').inPlay).not.toContain('c-taxes');
  expect(countAllCards(n)).toBe(101);
});

test('Plague resume logs a loss only when a card was discarded', () => {
  const s = start(scenario({ inPlay: { a: ['c-plague', 'k-sword', 'k-shield'] }, deck: ['k-gold', 'k-ale'] }));
  const stale = JSON.parse(JSON.stringify(s)) as GameState;
  P(stale, 'a').inPlay = P(stale, 'a').inPlay.filter(id => id !== 'k-shield');
  P(stale, 'b').inPlay.push('k-shield');
  const none = ok(applyMove(stale, 'a', { type: 'answer', promptId: stale.pending[0]!.id, choice: ['k-shield'] }, 0));
  expect(none.log.some(l => l.text.includes('lost a card to the Plague'))).toBe(false);
  const some = ok(applyMove(s, 'a', { type: 'answer', promptId: s.pending[0]!.id, choice: ['k-shield'] }, 0));
  expect(some.log.filter(l => l.text.includes('lost a card to the Plague'))).toHaveLength(1);
});
