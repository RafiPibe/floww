import { expect, test } from 'vitest';
import type { GameState, Move, Prompt, PromptKind } from '../../supabase/functions/_shared/rules/index.ts';
import {
  ALL_CARD_IDS, applyMove, checkMove, createPrompt, isMove, drawCards, findCard, randInt, randomAnswer,
  registerAfterStep, registerEffect, registerPlayHandler, registerResume, runStack, validateAnswer,
} from '../../supabase/functions/_shared/rules/internal.ts';
import { countAllCards, scenario } from './helpers.ts';

const P = (s: GameState, id: string) => s.players.find(p => p.id === id)!;
const ok = (r: ReturnType<typeof applyMove>): GameState => {
  if (!r.ok) throw new Error(`move failed: ${r.error}`);
  return r.state;
};

// --- test registrations -----------------------------------------------------

registerEffect('test-loop', s => { s.stack.push({ t: 'test-loop' }); });
registerEffect('test-draw', (s, e) => { drawCards(s, e.player as string, 1, 'hand'); });
registerResume('test:record', (s, pr, choice) => { s.log.push({ seq: s.log.length + 1, text: `resumed ${pr.id}: ${choice.join(',')}` }); });

const afterStepCalls: string[] = [];
registerAfterStep(() => { afterStepCalls.push('first'); });
registerAfterStep(() => { afterStepCalls.push('second'); });

// --- playing Keepers and Goals ---------------------------------------------

test('playing a keeper puts it in front and counts a play', () => {
  const s = scenario({ hands: { a: ['k-sword'] } });
  const r = applyMove(s, 'a', { type: 'play', card: 'k-sword' }, 0);
  expect(r.ok && r.state.players[0]!.inPlay).toContain('k-sword');
  expect(r.ok && r.state.players[0]!.hand).not.toContain('k-sword');
  expect(r.ok && r.state.turn.plays).toBe(1);
  expect(r.ok && r.state.version).toBe(s.version + 1);
  expect(countAllCards(ok(r))).toBe(101);
});

test('input state is not mutated', () => {
  const s = scenario({ hands: { a: ['k-sword', 'g-charge'] }, goals: ['g-goose-knight'] });
  const before = JSON.stringify(s);
  ok(applyMove(s, 'a', { type: 'play', card: 'k-sword' }, 0));
  ok(applyMove(s, 'a', { type: 'play', card: 'g-charge' }, 0));
  expect(JSON.stringify(s)).toBe(before);
});

test('playing a goal replaces the old one', () => {
  const s = scenario({ hands: { a: ['g-charge'] }, goals: ['g-goose-knight'] });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'g-charge' }, 0));
  expect(n.goals).toEqual(['g-charge']);
  expect(n.discard).toContain('g-goose-knight');
  expect(n.turn.plays).toBe(1);
  expect(countAllCards(n)).toBe(101);
});

test('playing a goal with no goal in play just adds it', () => {
  const n = ok(applyMove(scenario({ hands: { a: ['g-charge'] } }), 'a', { type: 'play', card: 'g-charge' }, 0));
  expect(n.goals).toEqual(['g-charge']);
});

test('playing the winning goal ends the game', () => {
  const s = scenario({ hands: { a: ['g-sword-and-shield'] }, inPlay: { a: ['k-sword', 'k-shield'] } });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'g-sword-and-shield' }, 0));
  expect(n.ended).toBe('win');
  expect(n.winner).toBe('a');
  expect(n.stack).toEqual([]);
  expect(n.pending).toEqual([]);
  expect(n.log.at(-1)!.text).toBe('A wins!');
});

test('playing a goal that another player meets makes them win', () => {
  const s = scenario({ hands: { a: ['g-sword-and-shield'] }, inPlay: { c: ['k-sword', 'k-shield'] } });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'g-sword-and-shield' }, 0));
  expect(n.winner).toBe('c');
});

test('play-card with counts false does not count, and can play from the discard pile', () => {
  const s = scenario({ discard: ['k-sword'] });
  s.stack.push({ t: 'play-card', player: 'a', card: 'k-sword', counts: false });
  runStack(s, 0);
  expect(P(s, 'a').inPlay).toEqual(['k-sword']);
  expect(s.discard).not.toContain('k-sword');
  expect(s.turn.plays).toBe(0);
});

// TEST HANDLER: replaces the Task 9 action dispatcher in this file only.
registerPlayHandler('action', (s, p, id, now) => {
  if (id === 'a-scouting-party') { drawCards(s, p, 2, 'staging'); s.stack.push({ t: 'test-loop' }); }
  else if (id === 'a-fair-trade') createPrompt(s, { player: p, kind: 'choose-player', options: ['b', 'c'], min: 1, max: 1, resume: { handler: 'test:record', data: {} } }, now);
  else s.stack.push({ t: 'test-probe' });
});
registerEffect('test-probe', s => {
  s.log.push({ seq: 0, text: `probe: in discard ${s.discard.includes('a-pillage')}, resolving ${s.resolving.includes('a-pillage')}` });
});

test('an action is discarded after its own effects resolve', () => {
  const s = scenario({ hands: { a: ['a-pillage'] }, discard: [] });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-pillage' }, 0));
  expect(n.log.map(l => l.text)).toContain('probe: in discard false, resolving true');
  expect(n.discard.at(-1)).toBe('a-pillage');
  expect(n.resolving).toEqual([]);
  expect(n.turn.plays).toBe(1);
  expect(countAllCards(n)).toBe(101);
});

test('an action waiting on a prompt sits in the resolving zone', () => {
  const s = scenario({ hands: { a: ['a-fair-trade'] } });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-fair-trade' }, 0));
  expect(n.pending).toHaveLength(1);
  expect(n.resolving).toEqual(['a-fair-trade']);
  expect(findCard(n, 'a-fair-trade')).toEqual({ zone: 'resolving' });
  expect(countAllCards(n)).toBe(101);
  const m = ok(applyMove(n, 'a', { type: 'answer', promptId: n.pending[0]!.id, choice: ['b'] }, 0));
  expect(m.resolving).toEqual([]);
  expect(m.discard.at(-1)).toBe('a-fair-trade');
  expect(countAllCards(m)).toBe(101);
});

// --- engine loop -----------------------------------------------------------

test('creeper passives run after every effect: drawn Taxes discards held Gold', () => {
  const s = scenario({ inPlay: { a: ['k-gold'] }, deck: ['c-taxes', 'k-sword'] });
  s.stack.push({ t: 'test-draw', player: 'a' });
  runStack(s, 0);
  expect(P(s, 'a').inPlay).toEqual([]);
  expect(P(s, 'a').hand).toEqual(['k-sword']);
  expect(s.discard).toContain('c-taxes');
  expect(s.discard).toContain('k-gold');
  expect(countAllCards(s)).toBe(101);
});

test('after-step hooks run after each effect in registration order', () => {
  afterStepCalls.length = 0;
  ok(applyMove(scenario({ hands: { a: ['k-sword'] } }), 'a', { type: 'play', card: 'k-sword' }, 0));
  expect(afterStepCalls).toEqual(['first', 'second']);
});

test('runStack stops while a prompt is pending', () => {
  const s = scenario({});
  s.stack.push({ t: 'test-loop' });
  createPrompt(s, { player: 'b', kind: 'choose-player', options: ['a', 'c'], min: 1, max: 1, resume: { handler: 'test:record', data: {} } }, 0);
  runStack(s, 0);
  expect(s.stack).toEqual([{ t: 'test-loop' }]);
  expect(s.turn.steps).toBe(0);
});

test('unknown effect type throws', () => {
  const s = scenario({});
  s.stack.push({ t: 'no-such-effect' });
  expect(() => runStack(s, 0)).toThrow(/no-such-effect/);
});

test('step cap ends the turn at 200 steps', () => {
  const s = scenario({ hands: { a: ['k-sword'] } });
  s.stack.push({ t: 'test-loop' });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'k-sword' }, 0));
  expect(n.turn.player).toBe('b');
  expect(n.log.map(l => l.text)).toContain('Turn stopped: too many effects.');
  expect(n.stack).toEqual([]);
  expect(P(n, 'a').inPlay).toContain('k-sword');
});

test('step cap mid-action sends resolving and staging cards to the discard pile', () => {
  const s = scenario({ hands: { a: ['a-scouting-party'] } });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-scouting-party' }, 0));
  expect(n.log.map(l => l.text)).toContain('Turn stopped: too many effects.');
  expect(n.turn.player).toBe('b');
  expect(n.resolving).toEqual([]);
  expect(n.staging).toEqual([]);
  expect(n.discard).toContain('a-scouting-party');
  expect(countAllCards(n)).toBe(101);
});

// --- errors ----------------------------------------------------------------

test('errors', () => {
  const s = scenario({ hands: { a: ['k-sword'], b: ['k-shield'] } });
  expect(applyMove(s, 'b', { type: 'play', card: 'k-shield' }, 0)).toEqual({ ok: false, error: 'not-your-turn' });
  expect(applyMove(s, 'a', { type: 'play', card: 'k-shield' }, 0)).toEqual({ ok: false, error: 'card-not-in-hand' });

  const over = scenario({ hands: { a: ['k-sword'] } });
  over.ended = 'win'; over.winner = 'b';
  expect(applyMove(over, 'a', { type: 'play', card: 'k-sword' }, 0)).toEqual({ ok: false, error: 'game-over' });

  const gone = scenario({ hands: { a: ['k-sword'] }, removed: ['b'] });
  expect(applyMove(gone, 'b', { type: 'end-turn' }, 0)).toEqual({ ok: false, error: 'player-removed' });

  const paused = scenario({ hands: { a: ['k-sword'] } });
  createPrompt(paused, { player: 'a', kind: 'choose-player', options: ['b', 'c'], min: 1, max: 1, resume: { handler: 'test:record', data: {} } }, 0);
  expect(applyMove(paused, 'a', { type: 'play', card: 'k-sword' }, 0)).toEqual({ ok: false, error: 'must-answer-prompt' });

  const pausedOther = scenario({ hands: { a: ['k-sword'] } });
  createPrompt(pausedOther, { player: 'b', kind: 'choose-player', options: ['a', 'c'], min: 1, max: 1, resume: { handler: 'test:record', data: {} } }, 0);
  expect(applyMove(pausedOther, 'a', { type: 'play', card: 'k-sword' }, 0)).toEqual({ ok: false, error: 'must-answer-prompt' });
  expect(applyMove(pausedOther, 'a', { type: 'answer', promptId: 1, choice: ['a'] }, 0)).toEqual({ ok: false, error: 'prompt-not-found' });
  expect(applyMove(pausedOther, 'b', { type: 'answer', promptId: 99, choice: ['a'] }, 0)).toEqual({ ok: false, error: 'prompt-not-found' });

  const notPlay = scenario({ hands: { a: ['k-sword'] }, phase: 'end' });
  expect(applyMove(notPlay, 'a', { type: 'play', card: 'k-sword' }, 0)).toEqual({ ok: false, error: 'wrong-phase' });
});

test('move types named like Object.prototype members are rejected', () => {
  const s = scenario({});
  for (const type of ['constructor', 'hasOwnProperty', 'valueOf', 'toString', '__proto__']) {
    expect(applyMove(s, 'a', { type } as unknown as Move, 0)).toEqual({ ok: false, error: 'invalid-choice' });
  }
});

// --- prompts ---------------------------------------------------------------

test('answer with invalid choice is rejected', () => {
  const s = scenario({});
  createPrompt(s, { player: 'b', kind: 'choose-player', options: ['a', 'c'], min: 1, max: 1, resume: { handler: 'test:record', data: {} } }, 0);
  for (const choice of [[], ['b'], ['a', 'c'], ['x']]) {
    expect(applyMove(s, 'b', { type: 'answer', promptId: 1, choice }, 0)).toEqual({ ok: false, error: 'invalid-choice' });
  }
});

test('a valid answer removes the prompt, calls the resume handler, and bumps the version', () => {
  const s = scenario({});
  createPrompt(s, { player: 'b', kind: 'choose-player', options: ['a', 'c'], min: 1, max: 1, resume: { handler: 'test:record', data: {} } }, 0);
  createPrompt(s, { player: 'c', kind: 'choose-player', options: ['a', 'b'], min: 1, max: 1, resume: { handler: 'test:record', data: {} } }, 0);
  const n = ok(applyMove(s, 'b', { type: 'answer', promptId: 1, choice: ['c'] }, 0));
  expect(n.pending.map(p => p.id)).toEqual([2]);
  expect(n.log.map(l => l.text)).toContain('resumed 1: c');
  expect(n.version).toBe(s.version + 1);
});

test('the stack continues after the last prompt is answered', () => {
  const s = scenario({ discard: ['k-sword'] });
  s.stack.push({ t: 'play-card', player: 'a', card: 'k-sword', counts: false });
  createPrompt(s, { player: 'b', kind: 'choose-player', options: ['a', 'c'], min: 1, max: 1, resume: { handler: 'test:record', data: {} } }, 0);
  const n = ok(applyMove(s, 'b', { type: 'answer', promptId: 1, choice: ['a'] }, 0));
  expect(P(n, 'a').inPlay).toEqual(['k-sword']);
  expect(n.stack).toEqual([]);
});

test('createPrompt sets ids and deadlines', () => {
  const init = (player: string) => ({ player, kind: 'choose-player' as const, options: ['a', 'b', 'c'], min: 1, max: 1, resume: { handler: 'test:record', data: {} } });
  const noTimer = scenario({});
  const p1 = createPrompt(noTimer, init('b'), 1000);
  expect(p1.id).toBe(1);
  expect(p1.deadline).toBeNull();
  expect(noTimer.nextPromptId).toBe(2);
  expect(noTimer.pending).toEqual([p1]);

  const timed = scenario({ timer: 60000 });
  expect(createPrompt(timed, init('b'), 1000).deadline).toBe(61000);
  expect(createPrompt(timed, init('a'), 1000).deadline).toBeNull();
});

test('createPrompt rejects a prompt that cannot be answered', () => {
  const s = scenario({});
  expect(() => createPrompt(s, { player: 'a', kind: 'choose-cards', options: ['k-sword'], min: 2, max: 2, resume: { handler: 'test:record', data: {} } }, 0)).toThrow();
  expect(() => createPrompt(s, { player: 'a', kind: 'assign-cards', options: ['k-sword'], min: 0, max: 0, targets: ['a', 'b'], resume: { handler: 'test:record', data: {} } }, 0)).toThrow();
});

test('validateAnswer rules', () => {
  const base = { id: 1, player: 'a', resume: { handler: 'h', data: {} }, deadline: null };
  const cc: Prompt = { ...base, kind: 'choose-cards', options: ['k-sword', 'k-shield', 'k-gold'], min: 1, max: 2 };
  expect(validateAnswer(cc, ['k-sword'])).toBe(true);
  expect(validateAnswer(cc, ['k-gold', 'k-sword'])).toBe(true);
  expect(validateAnswer(cc, [])).toBe(false);
  expect(validateAnswer(cc, ['k-sword', 'k-shield', 'k-gold'])).toBe(false);
  expect(validateAnswer(cc, ['k-sword', 'k-sword'])).toBe(false);
  expect(validateAnswer(cc, ['k-ale'])).toBe(false);

  const ac: Prompt = { ...base, kind: 'assign-cards', options: ['k-sword', 'k-shield', 'k-gold'], min: 0, max: 0, targets: ['a', 'b'] };
  expect(validateAnswer(ac, ['k-gold', 'k-sword'])).toBe(true);
  expect(validateAnswer(ac, ['k-gold'])).toBe(false);
  expect(validateAnswer(ac, ['k-gold', 'k-gold'])).toBe(false);
  expect(validateAnswer(ac, ['k-gold', 'k-ale'])).toBe(false);
});

test('validateAnswer and randomAnswer agree', () => {
  const s = scenario({ players: ['a', 'b', 'c', 'd', 'e', 'f'], seed: 42 });
  const kinds: PromptKind[] = ['choose-player', 'choose-cards', 'choose-direction', 'assign-cards', 'discard-to-limit', 'choose-goal-to-keep', 'plague-discard'];
  const pool = ALL_CARD_IDS.filter(id => id !== 'basic-rules');
  for (let i = 0; i < 200; i++) {
    const kind = kinds[randInt(s, kinds.length)]!;
    const options = kind === 'choose-direction' ? ['left', 'right']
      : kind === 'choose-player' ? s.players.map(p => p.id).slice(0, 1 + randInt(s, 6))
      : (start => pool.slice(start, start + 1 + randInt(s, 8)))(randInt(s, pool.length - 8));
    const pr: Prompt = { id: i, player: 'a', kind, options, min: 0, max: 0, resume: { handler: 'h', data: {} }, deadline: null };
    if (kind === 'assign-cards') {
      pr.targets = s.players.map(p => p.id).slice(0, 1 + randInt(s, Math.min(6, options.length)));
    } else {
      pr.min = randInt(s, options.length + 1);
      pr.max = pr.min + randInt(s, options.length - pr.min + 1);
    }
    const ans = randomAnswer(s, pr);
    expect(validateAnswer(pr, ans), JSON.stringify({ pr, ans })).toBe(true);
  }
});

test('randomAnswer is deterministic for the same rng state', () => {
  const pr: Prompt = { id: 1, player: 'a', kind: 'choose-cards', options: ['k-sword', 'k-shield', 'k-gold', 'k-ale'], min: 1, max: 3, resume: { handler: 'h', data: {} }, deadline: null };
  const s1 = scenario({ seed: 9 }); const s2 = scenario({ seed: 9 });
  expect(randomAnswer(s1, pr)).toEqual(randomAnswer(s2, pr));
  expect(s1.rng).toEqual(s2.rng);
});

// --- scenario helper additions ---------------------------------------------

test('scenario deck and removed options', () => {
  const s = scenario({ deck: ['k-sword', 'k-shield'], discard: ['k-gold'], removed: ['c'] });
  expect(s.deck).toEqual(['k-sword', 'k-shield']);
  expect(s.discard[0]).toBe('k-gold');
  expect(countAllCards(s)).toBe(101);
  expect(s.resolving).toEqual([]);
  expect(P(s, 'c').removed).toBe(true);
  expect(P(s, 'b').removed).toBe(false);
  expect(() => scenario({ deck: ['k-sword'], deckTop: ['k-shield'] })).toThrow();
});

// --- client input: isMove and unknown players --------------------------------

test('isMove accepts every Move shape and rejects anything else', () => {
  const good: unknown[] = [
    { type: 'play', card: 'k-sword' }, { type: 'play-random' }, { type: 'answer', promptId: 1, choice: [] },
    { type: 'answer', promptId: 3, choice: ['a', 'k-sword'] }, { type: 'use', rule: 'barter' },
    { type: 'use', rule: 'wandering-bard' }, { type: 'use', rule: 'fortune-teller' }, { type: 'end-turn' },
  ];
  for (const m of good) expect(isMove(m), JSON.stringify(m)).toBe(true);
  const bad: unknown[] = [
    null, undefined, 0, 'play', [], [{ type: 'end-turn' }], {}, { type: 'nope' }, { type: 'constructor' },
    { type: 'play' }, { type: 'play', card: 1 }, { type: 'play', card: ['k-sword'] },
    { type: 'answer', promptId: '1', choice: [] }, { type: 'answer', promptId: 1.5, choice: [] },
    { type: 'answer', promptId: 1 }, { type: 'answer', promptId: 1, choice: 'a' }, { type: 'answer', promptId: 1, choice: [1] },
    { type: 'use', rule: 'nope' }, { type: 'use', rule: ['barter'] }, { type: 'use' }, { type: 'use', rule: 'toString' },
  ];
  for (const m of bad) expect(isMove(m), JSON.stringify(m) ?? String(m)).toBe(false);
});

test('applyMove and checkMove return invalid-choice for a non-Move or an unknown player instead of throwing', () => {
  const s = scenario({ hands: { a: ['k-sword'] } });
  for (const m of [null, undefined, 42, 'end-turn', {}, { type: 'play', card: 7 }]) {
    expect(applyMove(s, 'a', m as unknown as Move, 0)).toEqual({ ok: false, error: 'invalid-choice' });
    expect(checkMove(s, 'a', m as unknown as Move, 0)).toBe('invalid-choice');
  }
  for (const p of ['zed', '', null, 5]) {
    expect(applyMove(s, p as unknown as string, { type: 'end-turn' }, 0)).toEqual({ ok: false, error: 'invalid-choice' });
    expect(checkMove(s, p as unknown as string, { type: 'play', card: 'k-sword' }, 0)).toBe('invalid-choice');
  }
});
