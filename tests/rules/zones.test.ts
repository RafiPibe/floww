import { expect, test } from 'vitest';
import {
  activePlayers, applyCreeperPassives, createGame, drawCards, findCard, isType, legalMoves,
  nextPlayer, placeCardFor, removeFromZone,
} from '../../supabase/functions/_shared/rules/internal.ts';
import { cardLocations, countAllCards, hiddenIdsRegex, scenario, seed4 } from './helpers.ts';

const P = (s: ReturnType<typeof scenario>, id: string) => s.players.find(p => p.id === id)!;

test('createGame deals 3 cards to each player and puts no creeper in a hand', () => {
  const s = createGame([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], { seed: seed4(1), turnTimerMs: null, now: 0 });
  for (const p of s.players) {
    // The first player has also made the first draw.
    if (p.id !== s.turn.player) expect(p.hand).toHaveLength(3);
    expect(p.hand.some(id => isType(id, 'creeper'))).toBe(false);
  }
  expect(countAllCards(s)).toBe(101);
  expect(s.goals).toEqual([]); expect(s.rules).toEqual([]);
});

test('createGame initial state fields', () => {
  const s = createGame([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], { seed: seed4(7), turnTimerMs: 60000, now: 0 });
  expect(s.version).toBe(0);
  expect(s.stack).toEqual([]);
  expect(s.winner).toBeNull();
  expect(s.ended).toBeNull();
  expect(s.staging).toEqual([]);
  expect(s.resolving).toEqual([]);
  expect(s.settings).toEqual({ turnTimerMs: 60000 });
  expect(s.turn.plays).toBe(0);
  expect(s.turn.usedOnce).toEqual([]);
  expect(s.turn.deadline).toBe(60000); // the first turn has started at `now`
  expect(s.players.map(p => p.id)).toEqual(['a', 'b', 'c']);
  expect(s.deck).not.toContain('basic-rules');
  expect(findCard(s, 'basic-rules')).toEqual({ zone: 'basic' });
  expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  expect([...cardLocations(s).values()].every(n => n === 1)).toBe(true);
});

test('createGame runs the first start-turn: the game is immediately playable', () => {
  const pl = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
  for (let seed = 1; seed <= 40; seed++) {
    const s = createGame(pl, { seed: seed4(seed), turnTimerMs: null, now: 5 });
    const tp = P(s, s.turn.player);
    expect(s.stack).toEqual([]);
    expect(legalMoves(s, s.turn.player).length).toBeGreaterThan(0);
    if (s.pending.length === 0) {
      expect(s.turn.phase).toBe('play');
      expect(tp.hand.length).toBeGreaterThanOrEqual(4); // 3 dealt + 1 drawn
      for (const p of s.players.filter(x => x.id !== s.turn.player)) expect(p.hand).toHaveLength(3);
    } else {
      expect(s.pending.map(pr => pr.kind)).toEqual(['plague-discard']);
    }
    // No Creeper passive left unresolved.
    for (const p of s.players) {
      expect(p.inPlay.includes('c-taxes') && p.inPlay.includes('k-gold')).toBe(false);
      expect(p.inPlay.includes('c-curse') && p.inPlay.includes('k-potion')).toBe(false);
    }
    expect(s.log.map(l => l.text)).toContain(`${tp.name}'s turn.`);
    expect(countAllCards(s)).toBe(101);
  }
});

test('createGame is deterministic for a seed', () => {
  const pl = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const s1 = createGame(pl, { seed: seed4(42), turnTimerMs: null, now: 0 });
  const s2 = createGame(pl, { seed: seed4(42), turnTimerMs: null, now: 0 });
  expect(s1).toEqual(s2);
});

test('createGame rejects fewer than 2 or more than 8 players', () => {
  const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
  expect(() => createGame(mk(1), { seed: seed4(1), turnTimerMs: null, now: 0 })).toThrow();
  expect(() => createGame(mk(9), { seed: seed4(1), turnTimerMs: null, now: 0 })).toThrow();
  expect(() => createGame(mk(8), { seed: seed4(1), turnTimerMs: null, now: 0 })).not.toThrow();
});

test('createGame accepts only the turn timer values off, 60000, 120000', () => {
  const pl = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  for (const t of [null, 60000, 120000]) expect(() => createGame(pl, { seed: seed4(1), turnTimerMs: t, now: 0 })).not.toThrow();
  for (const t of [0, 1000, 59999, 90000, -60000, Number.NaN, '60000' as unknown as number, undefined as unknown as null]) {
    expect(() => createGame(pl, { seed: seed4(1), turnTimerMs: t, now: 0 }), String(t)).toThrow(RangeError);
  }
});

test('createGame first player is chosen by seed', () => {
  const firsts = new Set<string>();
  for (let seed = 1; seed <= 20; seed++) {
    const s = createGame([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], { seed: seed4(seed), turnTimerMs: null, now: 0 });
    firsts.add(s.turn.player);
  }
  expect(firsts.size).toBeGreaterThan(1);
});

test('scenario places every card exactly once', () => {
  const s = scenario({ hands: { a: ['k-sword'] }, inPlay: { b: ['c-dragon'] }, rules: ['r-muster-two'], deckTop: ['k-ale'], discard: ['k-bread'] });
  expect(countAllCards(s)).toBe(101);
  expect(s.deck[0]).toBe('k-ale');
  expect([...cardLocations(s).values()].every(n => n === 1)).toBe(true);
  expect(s.turn.player).toBe('a');
  expect(s.turn.phase).toBe('play');
  expect(() => scenario({ hands: { a: ['k-sword'] }, discard: ['k-sword'] })).toThrow();
});

test('drawing a creeper places it and draws a replacement', () => {
  const s = scenario({ deckTop: ['c-plague', 'k-sword'] });
  expect(drawCards(s, 'a', 1, 'hand')).toEqual(['k-sword']);
  expect(s.players[0]!.inPlay).toContain('c-plague');
  expect(s.players[0]!.hand).toEqual(['k-sword']);
});

test('creeper drawn to staging is placed and replaced', () => {
  const s = scenario({ deckTop: ['c-curse', 'k-ale', 'k-bread'] });
  expect(drawCards(s, 'a', 2, 'staging')).toEqual(['k-ale', 'k-bread']);
  expect(s.staging).toEqual(['k-ale', 'k-bread']);
  expect(P(s, 'a').inPlay).toEqual(['c-curse']);
  expect(countAllCards(s)).toBe(101);
});

test('empty deck reshuffles discard', () => {
  const s = scenario({ discard: ['k-ale', 'k-bread'] });
  // empty the deck by moving it to b, keeping every card placed once
  const rest = s.deck; s.deck = [];
  P(s, 'b').hand = rest.filter(id => !isType(id, 'creeper'));
  P(s, 'b').inPlay = rest.filter(id => isType(id, 'creeper'));
  expect(countAllCards(s)).toBe(101);
  const got = drawCards(s, 'a', 1, 'hand');
  expect(got).toHaveLength(1);
  expect(['k-ale', 'k-bread']).toContain(got[0]);
  expect(s.discard).toEqual([]);
  expect(s.deck).toHaveLength(1);
});

test('deck and discard empty: draws nothing', () => {
  const s = scenario({});
  const all = s.deck; s.deck = [];
  P(s, 'b').hand = all.filter(id => !isType(id, 'creeper'));
  P(s, 'b').inPlay = all.filter(id => isType(id, 'creeper'));
  expect(drawCards(s, 'a', 3, 'hand')).toEqual([]);
  expect(P(s, 'a').hand).toEqual([]);
  expect(countAllCards(s)).toBe(101);
});

test('draw stops early when cards run out mid-draw', () => {
  const s = scenario({});
  const all = s.deck; s.deck = ['k-ale'];
  const rest = all.filter(id => id !== 'k-ale');
  P(s, 'b').hand = rest.filter(id => !isType(id, 'creeper'));
  P(s, 'b').inPlay = rest.filter(id => isType(id, 'creeper'));
  expect(drawCards(s, 'a', 3, 'hand')).toEqual(['k-ale']);
});

test('Taxes and Gold both discarded', () => {
  const s = scenario({ inPlay: { a: ['k-gold', 'c-taxes'] } });
  applyCreeperPassives(s);
  expect(P(s, 'a').inPlay).toEqual([]);
  expect(s.discard).toEqual(expect.arrayContaining(['k-gold', 'c-taxes']));
});

test('Taxes and Gold in front of different players stay', () => {
  const s = scenario({ inPlay: { a: ['k-gold'], b: ['c-taxes'] } });
  applyCreeperPassives(s);
  expect(P(s, 'a').inPlay).toEqual(['k-gold']);
  expect(P(s, 'b').inPlay).toEqual(['c-taxes']);
});

test('Curse with Potion: curse discarded, potion stays', () => {
  const s = scenario({ inPlay: { c: ['k-potion', 'c-curse'] } });
  applyCreeperPassives(s);
  expect(P(s, 'c').inPlay).toEqual(['k-potion']);
  expect(s.discard).toContain('c-curse');
});

test('placeCardFor creeper goes in front, no replacement', () => {
  const s = scenario({ deckTop: ['k-ale'] });
  removeFromZone(s, 'c-dragon');
  placeCardFor(s, 'b', 'c-dragon');
  expect(P(s, 'b').inPlay).toEqual(['c-dragon']);
  expect(P(s, 'b').hand).toEqual([]);
  expect(s.deck[0]).toBe('k-ale');
  removeFromZone(s, 'k-sword');
  placeCardFor(s, 'b', 'k-sword');
  expect(P(s, 'b').hand).toEqual(['k-sword']);
  expect(countAllCards(s)).toBe(101);
});

test('findCard and removeFromZone', () => {
  const s = scenario({ hands: { b: ['k-ale'] }, goals: ['g-charge'] });
  expect(findCard(s, 'k-ale')).toEqual({ zone: 'hand', player: 'b' });
  expect(findCard(s, 'g-charge')).toEqual({ zone: 'goals' });
  removeFromZone(s, 'k-ale');
  expect(P(s, 'b').hand).toEqual([]);
  expect(() => findCard(s, 'k-ale')).toThrow();
});

test('activePlayers and nextPlayer skip removed players and wrap', () => {
  const s = scenario({ players: ['a', 'b', 'c', 'd'] });
  P(s, 'b').removed = true;
  expect(activePlayers(s).map(p => p.id)).toEqual(['a', 'c', 'd']);
  expect(nextPlayer(s, 'a')).toBe('c');
  expect(nextPlayer(s, 'd')).toBe('a');
  expect(nextPlayer(s, 'b')).toBe('c');
});

test('hiddenIdsRegex is not vacuous', () => {
  const s = scenario({ hands: { a: ['k-sword'], b: ['k-gold'] }, deck: ['k-ale'] });
  const re = hiddenIdsRegex(s, 'a');
  // Matches a hidden id (b's hand) in a serialized view-like object.
  expect(JSON.stringify({ hand: ['k-sword'], other: ['k-gold'] })).toMatch(re);
  expect(JSON.stringify({ deck: ['k-ale'] })).toMatch(re);
  // Does not match a visible id, or a longer id that contains a hidden one.
  expect(JSON.stringify({ hand: ['k-sword'] })).not.toMatch(re);
  // No real card id contains another, so use made-up longer strings around the hidden 'k-gold'.
  for (const longer of ['k-gold-coin', 'xk-gold', 'k-goldx']) expect(JSON.stringify([longer]), longer).not.toMatch(re);
  // Empty hidden set: the never-matching (?!).
  const none = scenario({ hands: { a: ['k-sword'] }, deck: [] });
  const empty = hiddenIdsRegex(none, 'a');
  expect(empty.source).toBe('(?!)');
  expect(JSON.stringify(none)).not.toMatch(empty);
});
