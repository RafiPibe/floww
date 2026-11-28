import { expect, test } from 'vitest';
import type { CardType } from '../../supabase/functions/_shared/rules/types.ts';
import { ALL_CARD_IDS, CARDS, card, isType } from '../../supabase/functions/_shared/rules/internal.ts';

const PREFIX: Record<CardType, string> = {
  basic: 'basic-', keeper: 'k-', creeper: 'c-', goal: 'g-', rule: 'r-', action: 'a-',
};

test('exactly 101 unique cards', () => {
  expect(ALL_CARD_IDS).toHaveLength(101);
  expect(new Set(ALL_CARD_IDS).size).toBe(101);
  expect(Object.keys(CARDS)).toHaveLength(101);
});

test('basic rules card is first', () => {
  expect(ALL_CARD_IDS[0]).toBe('basic-rules');
});

test('type counts', () => {
  const n = (t: CardType) => ALL_CARD_IDS.filter(id => CARDS[id]!.type === t).length;
  expect([n('basic'), n('keeper'), n('creeper'), n('goal'), n('rule'), n('action')]).toEqual([1, 20, 4, 30, 24, 22]);
});

test('ids follow prefix rule', () => {
  for (const id of ALL_CARD_IDS) {
    expect(id).toMatch(/^(basic-rules|[kcgra]-[a-z0-9]+(-[a-z0-9]+)*)$/);
    const c = CARDS[id]!;
    expect(c.id).toBe(id);
    expect(id.startsWith(PREFIX[c.type])).toBe(true);
  }
});

test('ids are kebab case of the name', () => {
  for (const id of ALL_CARD_IDS) {
    if (id === 'basic-rules') continue;
    const c = CARDS[id]!;
    const slug = c.name.toLowerCase().replace(/['!]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    expect(id).toBe(PREFIX[c.type] + slug);
  }
});

test('spot-check ids from the brief', () => {
  for (const id of ['g-charge', 'a-encore', 'k-jesters-hat', 'g-alchemists-gold', 'g-dragons-hoard',
    'r-fortunes-wheel', 'r-paupers-purse', 'r-merchants-satchel', 'c-dragon', 'k-sword']) {
    expect(CARDS[id], id).toBeDefined();
  }
});

test('every card has non-empty name and text', () => {
  for (const id of ALL_CARD_IDS) {
    expect(CARDS[id]!.name.trim().length).toBeGreaterThan(0);
    expect(CARDS[id]!.text.trim().length).toBeGreaterThan(0);
  }
});

test('only goals have goal field; every goal has one', () => {
  for (const id of ALL_CARD_IDS) {
    expect(CARDS[id]!.goal !== undefined).toBe(CARDS[id]!.type === 'goal');
  }
});

test('goal pairs reference existing keeper or creeper ids', () => {
  for (const id of ALL_CARD_IDS.filter(i => isType(i, 'goal'))) {
    const g = CARDS[id]!.goal!;
    if (g.kind !== 'pair') continue;
    expect(g.cards[0]).not.toBe(g.cards[1]);
    for (const c of g.cards) {
      expect(CARDS[c], `${id} -> ${c}`).toBeDefined();
      expect(['keeper', 'creeper']).toContain(CARDS[c]!.type);
    }
  }
});

test('special goals', () => {
  expect(card('g-slay-the-dragon').goal).toEqual({ kind: 'pair', cards: ['k-sword', 'c-dragon'] });
  expect(card('g-dragons-hoard').goal).toEqual({ kind: 'keeper-count', min: 5 });
  const counts = ALL_CARD_IDS.filter(i => isType(i, 'goal')).map(i => CARDS[i]!.goal!.kind);
  expect(counts.filter(k => k === 'keeper-count')).toHaveLength(1);
});

test('each keeper appears in 2 to 4 goals', () => {
  const count: Record<string, number> = {};
  for (const id of ALL_CARD_IDS.filter(i => isType(i, 'goal'))) {
    const g = CARDS[id]!.goal!;
    if (g.kind === 'pair') for (const c of g.cards) count[c] = (count[c] ?? 0) + 1;
  }
  const four = ['k-sword', 'k-gold', 'k-horse'];
  const two = ['k-ale', 'k-bread', 'k-banner', 'k-jesters-hat', 'k-quill', 'k-dragon-egg'];
  const keepers = ALL_CARD_IDS.filter(i => isType(i, 'keeper'));
  for (const k of keepers) {
    const expected = four.includes(k) ? 4 : two.includes(k) ? 2 : 3;
    expect(count[k] ?? 0, k).toBe(expected);
  }
  expect(keepers.filter(k => !four.includes(k) && !two.includes(k))).toHaveLength(11);
  expect(count['c-dragon']).toBe(1);
});

test('every numeral listed in numbers appears in text', () => {
  for (const id of ALL_CARD_IDS) {
    const c = CARDS[id]!;
    for (const n of c.numbers ?? []) expect(c.text, id).toContain(String(n));
  }
});

test('numbers appear in text order', () => {
  for (const id of ALL_CARD_IDS) {
    const c = CARDS[id]!;
    const digits = (c.text.match(/\d+/g) ?? []).map(Number);
    if (c.type === 'rule' || c.type === 'action') expect(digits, id).toEqual(c.numbers ?? []);
  }
});

test('only rules and actions carry numbers', () => {
  for (const id of ALL_CARD_IDS) {
    const c = CARDS[id]!;
    if (c.type !== 'rule' && c.type !== 'action') expect(c.numbers, id).toBeUndefined();
  }
});

test('rule numbers from the brief', () => {
  const expected: Record<string, number[] | undefined> = {
    'r-muster-two': [2], 'r-muster-three': [3], 'r-muster-four': [4], 'r-muster-five': [5],
    'r-two-deeds': [2], 'r-three-deeds': [3], 'r-four-deeds': [4], 'r-deeds-unbound': undefined,
    'r-lean-winter': [0], 'r-paupers-purse': [1], 'r-merchants-satchel': [2],
    'r-small-keep': [2], 'r-modest-manor': [3], 'r-grand-estate': [4],
    'r-royal-favor': [1], 'r-alms-for-the-poor': [1], 'r-tavern-night': [1, 1], 'r-empty-pockets': [3],
    'r-fortunes-wheel': undefined, 'r-double-quest': undefined, 'r-blindfolded-joust': undefined,
    'r-barter': undefined, 'r-wandering-bard': undefined, 'r-fortune-teller': undefined,
  };
  const rules = ALL_CARD_IDS.filter(i => isType(i, 'rule'));
  expect(rules.sort()).toEqual(Object.keys(expected).sort());
  for (const [id, nums] of Object.entries(expected)) expect(card(id).numbers, id).toEqual(nums);
  expect(card('r-deeds-unbound').playAll).toBe(true);
  expect(rules.filter(i => CARDS[i]!.playAll)).toEqual(['r-deeds-unbound']);
});

test('action numbers from the brief', () => {
  const withNums: Record<string, number[]> = {
    'a-royal-bounty': [3, 2], 'a-scouting-party': [2], 'a-lucky-find': [3],
  };
  for (const id of ALL_CARD_IDS.filter(i => isType(i, 'action'))) {
    expect(card(id).numbers, id).toEqual(withNums[id]);
  }
});

test('grouped rules', () => {
  const g = (grp: string) => ALL_CARD_IDS.filter(i => CARDS[i]!.group === grp).sort();
  expect(g('draw')).toEqual(['r-muster-five', 'r-muster-four', 'r-muster-three', 'r-muster-two']);
  expect(g('play')).toEqual(['r-deeds-unbound', 'r-four-deeds', 'r-three-deeds', 'r-two-deeds']);
  expect(g('hand-limit')).toEqual(['r-lean-winter', 'r-merchants-satchel', 'r-paupers-purse']);
  expect(g('keeper-limit')).toEqual(['r-grand-estate', 'r-modest-manor', 'r-small-keep']);
  const grouped = ALL_CARD_IDS.filter(i => CARDS[i]!.group !== undefined);
  expect(grouped.every(i => isType(i, 'rule'))).toBe(true);
  expect(grouped).toHaveLength(14);
});

test('creepers state the win restriction', () => {
  for (const id of ALL_CARD_IDS.filter(i => isType(i, 'creeper'))) {
    expect(card(id).text).toContain('You cannot win while you have this, unless the Goal names it.');
  }
});

test('card() throws on unknown id; isType works', () => {
  expect(() => card('k-nope')).toThrow();
  expect(card('k-sword').name).toBe('Sword');
  expect(isType('k-sword', 'keeper')).toBe(true);
  expect(isType('k-sword', 'goal')).toBe(false);
  expect(isType('k-nope', 'keeper')).toBe(false);
  expect(() => card('constructor')).toThrow();
  expect(isType('toString', 'keeper')).toBe(false);
});

test('data is JSON-serializable', () => {
  expect(JSON.parse(JSON.stringify(CARDS))).toEqual(CARDS);
});

test('card text matches the implemented rules', () => {
  for (const id of ALL_CARD_IDS.filter(i => isType(i, 'goal'))) expect(card(id).text, id).toContain('in front of you');
  expect(card('r-fortunes-wheel').text).toContain('numeral');
  expect(card('r-fortunes-wheel').text).not.toContain('every number');
  expect(card('r-double-quest').text).toContain('while two are in play');
  expect(card('r-fortune-teller').text).toContain('does not count as one of your plays');
  expect(card('r-fortune-teller').text).not.toContain('free play');
  expect(card('c-plague').text).toContain('of your choice');
  expect(card('c-dragon').text.toLowerCase()).not.toContain('sword');
  expect(card('c-dragon').text).toContain('Slay the Dragon');
});
