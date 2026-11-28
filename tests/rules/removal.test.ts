import { expect, test } from 'vitest';
import type { GameState } from '../../supabase/functions/_shared/rules/index.ts';
import { applyMove, createPrompt, removePlayer, removeRule } from '../../supabase/functions/_shared/rules/internal.ts';
import { countAllCards, scenario } from './helpers.ts';

const P = (s: GameState, id: string) => s.players.find(p => p.id === id)!;
const ok = (r: ReturnType<typeof applyMove>): GameState => {
  if (!r.ok) throw new Error(`move failed: ${r.error}`);
  return r.state;
};

test('removePlayer: cards to discard, total still 101', () => {
  const s = scenario({ hands: { b: ['k-ale', 'g-charge'] }, inPlay: { b: ['k-sword', 'c-taxes'] } });
  const before = JSON.stringify(s);
  const n = removePlayer(s, 'b', 0);
  expect(JSON.stringify(s)).toBe(before); // input not changed
  expect(P(n, 'b').removed).toBe(true);
  expect(P(n, 'b').hand).toEqual([]);
  expect(P(n, 'b').inPlay).toEqual([]);
  for (const id of ['k-ale', 'g-charge', 'k-sword', 'c-taxes']) expect(n.discard).toContain(id);
  expect(n.version).toBe(s.version + 1);
  expect(n.turn.player).toBe('a');
  expect(n.ended).toBeNull();
  expect(n.log.map(l => l.text)).toContain('B left the game.');
  expect(countAllCards(n)).toBe(101);
});

test('removePlayer ignores unknown and already removed players', () => {
  const s = scenario({ removed: ['c'] });
  expect(removePlayer(s, 'zz', 0)).toBe(s);
  expect(removePlayer(s, 'c', 0)).toBe(s);
  const over = scenario({});
  over.ended = 'win';
  expect(removePlayer(over, 'b', 0)).toBe(over);
});

test('removing the current player passes the turn', () => {
  const s = scenario({ hands: { a: ['k-sword', 'k-shield'] }, deckTop: ['k-gold'] });
  const n = removePlayer(s, 'a', 0);
  expect(n.turn.player).toBe('b');
  expect(n.turn.phase).toBe('play');
  expect(P(n, 'b').hand).toEqual(['k-gold']);
  expect(n.discard).toContain('k-sword');
  expect(n.pending).toEqual([]);
  expect(countAllCards(n)).toBe(101);
});

test('removing the current player mid-Action: stack, prompts, and limbo cleared; no extra turn carried over', () => {
  const s = scenario({
    rules: ['r-paupers-purse'],
    hands: { a: ['a-royal-bounty', 'k-sword', 'k-shield'] },
    deckTop: ['k-ale', 'k-bread', 'k-lute', 'k-crown'],
  });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-royal-bounty' }, 0));
  n.turn.extraTurns = 1;
  expect(n.staging).toHaveLength(3);
  const r = removePlayer(n, 'a', 0);
  expect(r.staging).toEqual([]);
  expect(r.resolving).toEqual([]);
  expect(r.stack).toEqual([]);
  expect(r.pending).toEqual([]);
  expect(r.turn.player).toBe('b');
  expect(r.turn.extraTurns).toBe(0);
  expect(P(r, 'b').hand).toEqual(['k-crown']);
  for (const id of ['a-royal-bounty', 'k-ale', 'k-bread', 'k-lute', 'k-sword', 'k-shield']) expect(r.discard).toContain(id);
  expect(countAllCards(r)).toBe(101);
});

test('removing a player who owes a limit prompt during another player\'s action does not stall', () => {
  const s = scenario({
    hands: { a: ['a-scouting-party'], b: ['k-ale', 'k-bread', 'k-lute'] },
    deckTop: ['r-paupers-purse', 'k-gold'],
  });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-scouting-party' }, 0));
  const pa = n.pending[0]!;
  const m = ok(applyMove(n, 'a', { type: 'answer', promptId: pa.id, choice: ['r-paupers-purse', 'k-gold'] }, 0));
  expect(m.pending.map(p => [p.player, p.kind])).toEqual([['b', 'discard-to-limit']]);
  expect(m.stack.length).toBeGreaterThan(0); // k-gold and the discard of Scouting Party still wait
  const r = removePlayer(m, 'b', 0);
  expect(r.pending).toEqual([]);
  expect(r.stack).toEqual([]);
  expect(P(r, 'a').inPlay).toContain('k-gold');
  expect(r.discard).toContain('a-scouting-party');
  expect(r.turn.player).toBe('a');
  expect(countAllCards(r)).toBe(101);
});

test('cancelled prompt with min 0 resumes with an empty answer', () => {
  const s = scenario({ hands: { b: ['g-charge'] } });
  createPrompt(s, {
    player: 'b', kind: 'choose-cards', options: ['g-charge'], min: 0, max: 1,
    resume: { handler: 'wandering-bard', data: {} },
  }, 0);
  const n = removePlayer(s, 'b', 0);
  expect(n.pending).toEqual([]);
  expect(n.log.map(l => l.text)).toContain('B discarded 0 Goals and drew 0 cards.');
});

test('cancelled choose-goal-to-keep: normaliseGoals leaves one goal', () => {
  const s = scenario({ rules: ['r-double-quest'], goals: ['g-charge', 'g-the-feast'] });
  removeRule(s, 'r-double-quest', 'b', 0);
  expect(s.pending.map(p => p.kind)).toEqual(['choose-goal-to-keep']);
  const n = removePlayer(s, 'b', 0);
  expect(n.pending).toEqual([]);
  expect(n.goals).toEqual(['g-charge']);
  expect(n.discard).toContain('g-the-feast');
  expect(countAllCards(n)).toBe(101);
});

test('removing the only player with an off-turn prompt restarts the turn timer', () => {
  const s = scenario({ timer: 60000, hands: { a: ['r-paupers-purse', 'k-sword'], b: ['k-ale', 'k-bread', 'k-lute'] } });
  s.turn.deadline = 60000;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-paupers-purse' }, 10000));
  expect(n.turn.pausedRemainingMs).toBe(50000);
  const r = removePlayer(n, 'b', 30000);
  expect(r.turn.deadline).toBe(80000);
  expect(r.turn.pausedRemainingMs).toBeNull();
});

test('two players left, one removed: ended not-enough-players', () => {
  const s = scenario({ players: ['a', 'b'], hands: { a: ['a-royal-bounty'], b: ['k-ale'] }, deckTop: ['k-sword', 'k-shield', 'k-gold'] });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-royal-bounty' }, 0));
  const r = removePlayer(n, 'b', 0);
  expect(r.ended).toBe('not-enough-players');
  expect(r.winner).toBeNull();
  expect(r.stack).toEqual([]);
  expect(r.pending).toEqual([]);
  expect(r.staging).toEqual([]);
  expect(r.resolving).toEqual([]);
  expect(countAllCards(r)).toBe(101);
  expect(applyMove(r, 'a', { type: 'end-turn' }, 0)).toEqual({ ok: false, error: 'game-over' });

  const t = removePlayer(scenario({ players: ['a', 'b'] }), 'a', 0);
  expect(t.ended).toBe('not-enough-players');
  expect(t.turn.player).toBe('a');
});
