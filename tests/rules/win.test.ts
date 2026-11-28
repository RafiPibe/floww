import { expect, test } from 'vitest';
import { checkWin, meetsGoal } from '../../supabase/functions/_shared/rules/internal.ts';
import { scenario } from './helpers.ts';

test('pair goal met', () => expect(checkWin(scenario({ goals: ['g-sword-and-shield'], inPlay: { b: ['k-sword', 'k-shield'] } }))).toBe('b'));

test('pair goal needs both cards in front of the same player', () => {
  expect(checkWin(scenario({ goals: ['g-sword-and-shield'], inPlay: { a: ['k-sword'], b: ['k-shield'] } }))).toBeNull();
});

test('no goal, no winner', () => {
  expect(checkWin(scenario({ inPlay: { b: ['k-sword', 'k-shield'] } }))).toBeNull();
});

test('cards in hand do not count', () => {
  expect(checkWin(scenario({ goals: ['g-sword-and-shield'], hands: { b: ['k-sword', 'k-shield'] } }))).toBeNull();
});

test('creeper blocks win', () => {
  expect(checkWin(scenario({ goals: ['g-sword-and-shield'], inPlay: { b: ['k-sword', 'k-shield', 'c-plague'] } }))).toBeNull();
});

test('named creeper allows win', () => {
  const s = scenario({ goals: ['g-slay-the-dragon'], inPlay: { b: ['k-sword', 'c-dragon'] } });
  expect(meetsGoal(s, 'b', 'g-slay-the-dragon')).toBe(true);
  expect(checkWin(s)).toBe('b');
});

test('named creeper plus another creeper blocks', () => {
  expect(checkWin(scenario({ goals: ['g-slay-the-dragon'], inPlay: { b: ['k-sword', 'c-dragon', 'c-curse'] } }))).toBeNull();
});

test('a creeper named by one goal does not excuse it for another goal', () => {
  const s = scenario({ goals: ['g-slay-the-dragon', 'g-sword-and-shield'], rules: ['r-double-quest'], inPlay: { b: ['k-shield', 'c-dragon', 'k-sword'] } });
  expect(meetsGoal(s, 'b', 'g-sword-and-shield')).toBe(false);
  expect(meetsGoal(s, 'b', 'g-slay-the-dragon')).toBe(true);
  expect(checkWin(s)).toBe('b');
});

test("Dragon's Hoard needs 5 keepers, creepers do not count", () => {
  const four = ['k-sword', 'k-shield', 'k-gold', 'k-map'];
  expect(checkWin(scenario({ goals: ['g-dragons-hoard'], inPlay: { b: four } }))).toBeNull();
  expect(checkWin(scenario({ goals: ['g-dragons-hoard'], inPlay: { b: [...four, 'k-lute'] } }))).toBe('b');
  expect(checkWin(scenario({ goals: ['g-dragons-hoard'], inPlay: { b: [...four, 'k-lute', 'c-dragon'] } }))).toBeNull();
});

test("Dragon's Hoard ignores Fortune's Wheel", () => {
  const four = ['k-sword', 'k-shield', 'k-gold', 'k-map', 'k-lute'];
  expect(checkWin(scenario({ goals: ['g-dragons-hoard'], rules: ['r-fortunes-wheel'], inPlay: { b: four } }))).toBe('b');
});

test('double quest: either goal wins', () => {
  const goals = ['g-sword-and-shield', 'g-the-feast'];
  expect(checkWin(scenario({ goals, rules: ['r-double-quest'], inPlay: { c: ['k-ale', 'k-bread'] } }))).toBe('c');
  expect(checkWin(scenario({ goals, rules: ['r-double-quest'], inPlay: { a: ['k-sword', 'k-shield'] } }))).toBe('a');
});

test('tie: current player wins, else next in seat order', () => {
  const goals = ['g-sword-and-shield', 'g-the-feast'];
  const inPlay = { a: ['k-sword', 'k-shield'], c: ['k-ale', 'k-bread'] };
  expect(checkWin(scenario({ goals, rules: ['r-double-quest'], turn: 'b', inPlay }))).toBe('c');
  expect(checkWin(scenario({ goals, rules: ['r-double-quest'], turn: 'a', inPlay }))).toBe('a');
  expect(checkWin(scenario({ goals, rules: ['r-double-quest'], turn: 'c', inPlay }))).toBe('c');
});

test('tie order wraps around the table', () => {
  const s = scenario({ players: ['a', 'b', 'c', 'd'], turn: 'c', goals: ['g-sword-and-shield', 'g-the-feast'], rules: ['r-double-quest'], inPlay: { a: ['k-sword', 'k-shield'], b: ['k-ale', 'k-bread'] } });
  expect(checkWin(s)).toBe('a');
});

test('removed players never win', () => {
  const s = scenario({ goals: ['g-sword-and-shield'], inPlay: { b: ['k-sword', 'k-shield'] } });
  s.players.find(p => p.id === 'b')!.removed = true;
  expect(checkWin(s)).toBeNull();
  const cur = scenario({ goals: ['g-sword-and-shield'], turn: 'a', inPlay: { a: ['k-sword', 'k-shield'] } });
  cur.players.find(p => p.id === 'a')!.removed = true;
  expect(checkWin(cur)).toBeNull();
});
