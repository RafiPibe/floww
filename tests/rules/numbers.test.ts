import { expect, test } from 'vitest';
import {
  drawCount, emptyPocketsCount, handLimit, keeperCount, keeperLimit, num, playLimit,
} from '../../supabase/functions/_shared/rules/internal.ts';
import { scenario } from './helpers.ts';

test.each([
  [[], 1], [['r-muster-three'], 3], [['r-muster-three', 'r-fortunes-wheel'], 4],
])('drawCount with rules %j is %i', (rules, n) => expect(drawCount(scenario({ rules }), 'a')).toBe(n));

test.each([
  [[], 1], [['r-two-deeds'], 2], [['r-four-deeds', 'r-fortunes-wheel'], 5],
])('playLimit with rules %j is %i', (rules, n) => expect(playLimit(scenario({ rules }), 'a')).toBe(n));

test('basic rules 1 is not raised by Fortune\'s Wheel', () => {
  const s = scenario({ rules: ['r-fortunes-wheel'] });
  expect(drawCount(s, 'a')).toBe(1);
  expect(playLimit(s, 'a')).toBe(1);
});

test('num raises other cards only with the wheel', () => {
  expect(num(scenario({}), 'r-muster-two')).toBe(2);
  expect(num(scenario({ rules: ['r-fortunes-wheel'] }), 'r-muster-two')).toBe(3);
  expect(num(scenario({ rules: ['r-fortunes-wheel'] }), 'a-royal-bounty', 1)).toBe(3);
  expect(num(scenario({ rules: ['r-fortunes-wheel'] }), 'r-tavern-night', 1)).toBe(2);
});

test('Lean Winter with Fortune\'s Wheel allows 1', () => expect(handLimit(scenario({ rules: ['r-lean-winter', 'r-fortunes-wheel'] }))).toBe(1));

test('hand and keeper limits', () => {
  expect(handLimit(scenario({}))).toBeNull();
  expect(handLimit(scenario({ rules: ['r-lean-winter'] }))).toBe(0);
  expect(keeperLimit(scenario({}))).toBeNull();
  expect(keeperLimit(scenario({ rules: ['r-small-keep'] }))).toBe(2);
  expect(keeperLimit(scenario({ rules: ['r-grand-estate', 'r-fortunes-wheel'] }))).toBe(5);
});

test('Alms: only strictly fewest', () => {
  const s = scenario({ rules: ['r-alms-for-the-poor'], inPlay: { b: ['k-sword'], c: ['k-shield'] } });
  expect(drawCount(s, 'a')).toBe(2);
  expect(drawCount(s, 'b')).toBe(1);
  const tie = scenario({ rules: ['r-alms-for-the-poor'], inPlay: { c: ['k-shield'] } });
  expect(drawCount(tie, 'a')).toBe(1);
  expect(drawCount(tie, 'b')).toBe(1);
  const wheel = scenario({ rules: ['r-alms-for-the-poor', 'r-fortunes-wheel', 'r-muster-two'], inPlay: { b: ['k-sword'], c: ['k-shield'] } });
  expect(drawCount(wheel, 'a')).toBe(5);
});

test('Alms: creepers do not count as keepers', () => {
  const s = scenario({ rules: ['r-alms-for-the-poor'], inPlay: { a: ['c-plague'], b: ['k-sword'], c: ['k-shield'] } });
  expect(drawCount(s, 'a')).toBe(2);
});

test('Alms: removed players are ignored', () => {
  const s = scenario({ rules: ['r-alms-for-the-poor'], inPlay: { a: ['k-sword'], c: ['k-shield', 'k-gold'] } });
  s.players.find(p => p.id === 'b')!.removed = true;
  expect(drawCount(s, 'a')).toBe(2);
});

test('Royal Favor: only strictly most', () => {
  const s = scenario({ rules: ['r-royal-favor'], inPlay: { a: ['k-sword', 'k-shield'], b: ['k-gold'] } });
  expect(playLimit(s, 'a')).toBe(2);
  expect(playLimit(s, 'b')).toBe(1);
  const tie = scenario({ rules: ['r-royal-favor'], inPlay: { a: ['k-sword'], b: ['k-gold'] } });
  expect(playLimit(tie, 'a')).toBe(1);
  const wheel = scenario({ rules: ['r-royal-favor', 'r-fortunes-wheel', 'r-two-deeds'], inPlay: { a: ['k-sword'] } });
  expect(playLimit(wheel, 'a')).toBe(5);
});

test('Royal Favor: removed players are ignored', () => {
  const s = scenario({ rules: ['r-royal-favor'], inPlay: { a: ['k-sword'], b: ['k-gold', 'k-map'] } });
  s.players.find(p => p.id === 'b')!.removed = true;
  expect(playLimit(s, 'a')).toBe(2);
});

test('Tavern Night with Lute in play: +1 draw, +1 play; with Fortune\'s Wheel: +2, +2', () => {
  const s = scenario({ rules: ['r-tavern-night'], inPlay: { c: ['k-lute'] } });
  expect(drawCount(s, 'a')).toBe(2);
  expect(playLimit(s, 'a')).toBe(2);
  const w = scenario({ rules: ['r-tavern-night', 'r-fortunes-wheel'], inPlay: { c: ['k-ale'] } });
  expect(drawCount(w, 'a')).toBe(3);
  expect(playLimit(w, 'a')).toBe(3);
});

test('Tavern Night does nothing without Ale or Lute among active players', () => {
  const s = scenario({ rules: ['r-tavern-night'] });
  expect(drawCount(s, 'a')).toBe(1);
  expect(playLimit(s, 'a')).toBe(1);
  const gone = scenario({ rules: ['r-tavern-night'], inPlay: { c: ['k-lute'] } });
  gone.players.find(p => p.id === 'c')!.removed = true;
  expect(drawCount(gone, 'a')).toBe(1);
  expect(playLimit(gone, 'a')).toBe(1);
});

test('Deeds Unbound gives all', () => expect(playLimit(scenario({ rules: ['r-deeds-unbound'] }), 'a')).toBe('all'));

test('Deeds Unbound gives all even with bonuses', () => {
  const s = scenario({ rules: ['r-deeds-unbound', 'r-royal-favor', 'r-tavern-night', 'r-fortunes-wheel'], inPlay: { a: ['k-lute'] } });
  expect(playLimit(s, 'a')).toBe('all');
});

test('keeperCount ignores creepers', () => {
  const s = scenario({ inPlay: { a: ['k-sword', 'c-plague', 'k-shield', 'c-dragon'] } });
  expect(keeperCount(s, 'a')).toBe(2);
  expect(keeperCount(s, 'b')).toBe(0);
});

test('Empty Pockets is 3, with wheel 4', () => {
  expect(emptyPocketsCount(scenario({ rules: ['r-empty-pockets'] }))).toBe(3);
  expect(emptyPocketsCount(scenario({ rules: ['r-empty-pockets', 'r-fortunes-wheel'] }))).toBe(4);
});

test('cards without numbers throw', () => {
  expect(() => num(scenario({}), 'r-barter')).toThrow();
  expect(() => num(scenario({}), 'r-muster-two', 1)).toThrow();
});
