import { expect, test } from 'vitest';
import type { GameState } from '../../supabase/functions/_shared/rules/index.ts';
import { applyMove, resolveTimeout, updateTurnTimer } from '../../supabase/functions/_shared/rules/internal.ts';
import { countAllCards, scenario } from './helpers.ts';

const P = (s: GameState, id: string) => s.players.find(p => p.id === id)!;
const ok = (r: ReturnType<typeof applyMove>): GameState => {
  if (!r.ok) throw new Error(`move failed: ${r.error}`);
  return r.state;
};

/** a plays Pauper's Purse at `now`; b (3 cards) must discard 2 off-turn. Turn deadline 60000. */
function purse(now: number): GameState {
  const s = scenario({
    timer: 60000,
    hands: { a: ['r-paupers-purse', 'k-sword'], b: ['k-ale', 'k-bread', 'k-lute'] },
  });
  s.turn.deadline = 60000;
  return ok(applyMove(s, 'a', { type: 'play', card: 'r-paupers-purse' }, now));
}

test('resolveTimeout: null before deadline', () => {
  const s = scenario({ timer: 60000, hands: { a: ['k-sword'] } });
  s.turn.deadline = 60000;
  expect(resolveTimeout(s, 59999)).toBeNull();
  const off = scenario({ hands: { a: ['k-sword'] } });
  expect(resolveTimeout(off, 10 ** 12)).toBeNull();
  const n = purse(1000);
  expect(n.pending[0]!.deadline).toBe(61000);
  expect(resolveTimeout(n, 60999)).toBeNull();
});

test('off-turn prompt times out after 60000 ms with a random valid answer', () => {
  const n = purse(1000);
  const before = JSON.stringify(n);
  const t = resolveTimeout(n, 61000)!;
  expect(JSON.stringify(n)).toBe(before); // input not changed
  expect(t).not.toBeNull();
  expect(t.pending).toEqual([]);
  expect(P(t, 'b').hand).toHaveLength(1);
  expect(t.discard.filter(id => ['k-ale', 'k-bread', 'k-lute'].includes(id))).toHaveLength(2);
  expect(t.version).toBe(n.version + 1);
  expect(t.turn.player).toBe('a');
  expect(t.turn.deadline).toBe(61000 + 59000); // paused at 1000 with 59000 left
  expect(countAllCards(t)).toBe(101);
  expect(resolveTimeout(n, 61000)).toEqual(t); // deterministic
});

test('turn timer pauses while other players answer and resumes with the same remaining time', () => {
  const n = purse(10000);
  expect(n.pending.map(p => p.player)).toEqual(['b']);
  expect(n.turn.deadline).toBeNull();
  expect(n.turn.pausedRemainingMs).toBe(50000);
  const pr = n.pending[0]!;
  const m = ok(applyMove(n, 'b', { type: 'answer', promptId: pr.id, choice: ['k-ale', 'k-bread'] }, 40000));
  expect(m.turn.deadline).toBe(90000);
  expect(m.turn.pausedRemainingMs).toBeNull();
});

test('timer hook: idempotent, and does nothing when the timer is off', () => {
  const n = purse(10000);
  const again = JSON.parse(JSON.stringify(n)) as GameState;
  updateTurnTimer(again, 20000);
  updateTurnTimer(again, 30000);
  expect(again.turn).toEqual(n.turn);

  const s = scenario({ hands: { a: ['r-paupers-purse'], b: ['k-ale', 'k-bread', 'k-lute'] } });
  const o = ok(applyMove(s, 'a', { type: 'play', card: 'r-paupers-purse' }, 10000));
  expect(o.pending).toHaveLength(1);
  expect(o.pending[0]!.deadline).toBeNull();
  expect(o.turn.deadline).toBeNull();
  expect(o.turn.pausedRemainingMs).toBeNull();
  // A state with the timer off but a stray deadline: the hook leaves it alone.
  o.turn.deadline = 5;
  updateTurnTimer(o, 10000);
  expect(o.turn.deadline).toBe(5);
  expect(o.turn.pausedRemainingMs).toBeNull();
});

test('turn deadline: game ends the turn and next player starts', () => {
  const s = scenario({ timer: 60000, hands: { a: ['k-sword', 'k-shield'] }, deckTop: ['k-gold'] });
  s.turn.deadline = 60000;
  const t = resolveTimeout(s, 60000)!;
  expect(t).not.toBeNull();
  // Spec 8.3: no cards are played for the absent player; the turn ends with plays remaining.
  expect(P(t, 'a').inPlay).toEqual([]);
  expect(P(t, 'a').hand).toEqual(['k-sword', 'k-shield']);
  expect(t.turn.player).toBe('b');
  expect(t.turn.phase).toBe('play');
  expect(t.turn.deadline).toBe(120000);
  expect(P(t, 'b').hand).toEqual(['k-gold']);
  expect(t.log.map(l => l.text)).toContain("B's turn.");
  expect(t.version).toBe(s.version + 1);
  expect(countAllCards(t)).toBe(101);
});

test('turn deadline mid-Action: random answers finish the Action, random limit discards, turn passes', () => {
  const s = scenario({
    timer: 60000,
    rules: ['r-paupers-purse'],
    hands: { a: ['a-royal-bounty', 'k-sword', 'k-shield', 'k-gold'] },
    deckTop: ['k-ale', 'k-bread', 'k-lute', 'k-crown'],
  });
  s.turn.deadline = 60000;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-royal-bounty' }, 1000));
  expect(n.pending).toHaveLength(1);
  expect(n.staging).toHaveLength(3);
  expect(resolveTimeout(n, 59999)).toBeNull();
  const t = resolveTimeout(n, 60000)!;
  expect(t.staging).toEqual([]);
  expect(t.resolving).toEqual([]);
  expect(t.stack).toEqual([]);
  expect(t.discard).toContain('a-royal-bounty');
  expect(P(t, 'a').inPlay).toHaveLength(2); // two of the three drawn Keepers played
  expect(P(t, 'a').hand).toHaveLength(1); // hand limit 1, random discards
  expect(t.turn.player).toBe('b');
  expect(P(t, 'b').hand).toEqual(['k-crown']);
  expect(countAllCards(t)).toBe(101);
});

test('turn deadline with Blindfolded Joust plays nothing and passes', () => {
  const s = scenario({ timer: 60000, rules: ['r-blindfolded-joust'], hands: { a: ['k-sword', 'k-shield'] } });
  s.turn.deadline = 1000;
  const t = resolveTimeout(s, 1000)!;
  expect(P(t, 'a').inPlay).toEqual([]);
  expect(P(t, 'a').hand).toEqual(['k-sword', 'k-shield']);
  expect(t.turn.player).toBe('b');
});

test('turn deadline under Deeds Unbound ends the turn with cards left, then applies the hand limit at random', () => {
  const s = scenario({
    timer: 60000, rules: ['r-deeds-unbound', 'r-paupers-purse'], hands: { a: ['k-sword', 'k-shield', 'k-gold'] },
  });
  s.turn.deadline = 1000;
  const t = resolveTimeout(s, 1000)!;
  expect(P(t, 'a').inPlay).toEqual([]);
  expect(P(t, 'a').hand).toHaveLength(1);
  expect(t.turn.player).toBe('b');
  expect(countAllCards(t)).toBe(101);
});

test('turn deadline: a prompt the next player gets at the start of their turn stays open for them', () => {
  const s = scenario({ timer: 60000, hands: { a: [] }, inPlay: { b: ['c-plague', 'k-sword'] } });
  s.turn.deadline = 1000;
  const t = resolveTimeout(s, 1000)!;
  expect(t.turn.player).toBe('b');
  expect(t.pending).toHaveLength(1);
  expect(t.pending[0]).toMatchObject({ player: 'b', kind: 'plague-discard' });
  expect(t.turn.deadline).toBe(61000);
});

test('limit-discard answered late discards only cards still in the player\'s hand', () => {
  const s = scenario({
    timer: 60000,
    rules: ['r-paupers-purse'],
    hands: { a: ['a-peasant-revolt', 'k-sword', 'k-shield', 'k-gold'], b: ['k-ale', 'k-bread', 'k-lute'] },
  });
  s.turn.deadline = 60000;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-peasant-revolt' }, 1000));
  const pa = n.pending.find(p => p.player === 'a')!;
  const pb = n.pending.find(p => p.player === 'b')!;
  expect(pb).toMatchObject({ kind: 'discard-to-limit', options: ['k-ale', 'k-bread', 'k-lute'], min: 2 });
  const m = ok(applyMove(n, 'a', { type: 'answer', promptId: pa.id, choice: ['b'] }, 2000));
  expect(P(m, 'a').hand).toEqual(['k-ale', 'k-bread', 'k-lute']);
  expect(P(m, 'b').hand).toEqual(['k-sword', 'k-shield', 'k-gold']);

  // Answered by hand: the stale choice discards nothing; b is asked again for the new hand.
  const x = ok(applyMove(m, 'b', { type: 'answer', promptId: pb.id, choice: ['k-ale', 'k-bread'] }, 3000));
  expect(P(x, 'a').hand).toEqual(['k-ale', 'k-bread', 'k-lute']);
  expect(P(x, 'b').hand).toEqual(['k-sword', 'k-shield', 'k-gold']);
  expect(x.pending).toHaveLength(1);
  expect(x.pending[0]).toMatchObject({ player: 'b', kind: 'discard-to-limit', options: ['k-sword', 'k-shield', 'k-gold'] });
  expect(countAllCards(x)).toBe(101);

  // Answered by a timeout: same.
  const t = resolveTimeout(m, pb.deadline!)!;
  expect(P(t, 'a').hand).toEqual(['k-ale', 'k-bread', 'k-lute']);
  expect(P(t, 'b').hand).toEqual(['k-sword', 'k-shield', 'k-gold']);
  expect(t.pending).toHaveLength(1);
  expect(t.pending[0]!.deadline).toBe(pb.deadline! + 60000);
  expect(countAllCards(t)).toBe(101);
});

test('resolveTimeout does nothing after the game ended', () => {
  const s = scenario({ timer: 60000, hands: { a: ['k-sword'] } });
  s.turn.deadline = 1000;
  s.ended = 'win';
  expect(resolveTimeout(s, 5000)).toBeNull();
});

test('off-turn timeout answers only late prompts: the turn player\'s open prompt is left alone', () => {
  const s = scenario({
    timer: 60000,
    rules: ['r-paupers-purse'],
    hands: { a: ['a-peasant-revolt', 'k-sword', 'k-shield', 'k-gold'], b: ['k-ale', 'k-bread', 'k-lute'] },
  });
  s.turn.deadline = 60000;
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-peasant-revolt' }, 1000));
  expect(n.pending.map(p => [p.id, p.player, p.kind, p.deadline])).toEqual([
    [1, 'a', 'choose-player', null],
    [2, 'b', 'discard-to-limit', 61000],
  ]);
  const pa = n.pending[0]!;
  const t = resolveTimeout(n, 61000)!;
  expect(t.pending).toEqual([pa]); // a's prompt still open and unchanged
  expect(P(t, 'b').hand).toHaveLength(1); // b's prompt resolved from b's own hand
  expect(P(t, 'a').hand).toEqual(['k-sword', 'k-shield', 'k-gold']);
  // The timer was paused by b's prompt only (a's own prompt does not pause it). With b's prompt gone it runs
  // again with the 59000 ms left at the pause; the turn is not forced to end.
  expect(n.turn.pausedRemainingMs).toBe(59000);
  expect(t.turn.player).toBe('a');
  expect(t.turn.deadline).toBe(61000 + 59000);
  expect(t.turn.pausedRemainingMs).toBeNull();
  expect(resolveTimeout(t, 61000)).toBeNull();
  expect(countAllCards(t)).toBe(101);
});
