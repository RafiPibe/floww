import type { CardDef, RuleGroup } from '../types.ts';

const r = (id: string, name: string, text: string, numbers?: number[], group?: RuleGroup): CardDef => {
  const c: CardDef = { id: `r-${id}`, type: 'rule', name, text };
  if (numbers) c.numbers = numbers;
  if (group) c.group = group;
  return c;
};

const LIMIT = 'Other players obey it at once; you obey it when your turn ends.';

export const RULES: CardDef[] = [
  // Draw group
  r('muster-two', 'Muster Two', 'At the start of your turn, draw 2 cards. Replaces any other Muster rule.', [2], 'draw'),
  r('muster-three', 'Muster Three', 'At the start of your turn, draw 3 cards. Replaces any other Muster rule.', [3], 'draw'),
  r('muster-four', 'Muster Four', 'At the start of your turn, draw 4 cards. Replaces any other Muster rule.', [4], 'draw'),
  r('muster-five', 'Muster Five', 'At the start of your turn, draw 5 cards. Replaces any other Muster rule.', [5], 'draw'),
  // Play group
  r('two-deeds', 'Two Deeds', 'Play 2 cards each turn. Replaces any other Deeds rule.', [2], 'play'),
  r('three-deeds', 'Three Deeds', 'Play 3 cards each turn. Replaces any other Deeds rule.', [3], 'play'),
  r('four-deeds', 'Four Deeds', 'Play 4 cards each turn. Replaces any other Deeds rule.', [4], 'play'),
  { ...r('deeds-unbound', 'Deeds Unbound', 'Play every card in your hand, even ones you draw mid-turn. Replaces any other Deeds rule.', undefined, 'play'), playAll: true },
  // Hand Limit group
  r('lean-winter', 'Lean Winter', `Hand limit 0. ${LIMIT}`, [0], 'hand-limit'),
  r('paupers-purse', "Pauper's Purse", `Hand limit 1. ${LIMIT}`, [1], 'hand-limit'),
  r('merchants-satchel', "Merchant's Satchel", `Hand limit 2. ${LIMIT}`, [2], 'hand-limit'),
  // Keeper Limit group
  r('small-keep', 'Small Keep', `Keeper limit 2. Creepers do not count. ${LIMIT}`, [2], 'keeper-limit'),
  r('modest-manor', 'Modest Manor', `Keeper limit 3. Creepers do not count. ${LIMIT}`, [3], 'keeper-limit'),
  r('grand-estate', 'Grand Estate', `Keeper limit 4. Creepers do not count. ${LIMIT}`, [4], 'keeper-limit'),
  // Ungrouped, with numbers
  r('royal-favor', 'Royal Favor', 'The sovereign smiles on the richest: if you have more Keepers than every other player, play +1 card.', [1]),
  r('alms-for-the-poor', 'Alms for the Poor', 'Charity for the humble: if you have fewer Keepers than every other player, draw +1 card at the start of your turn.', [1]),
  r('tavern-night', 'Tavern Night', 'While anyone has Ale or Lute in front of them, each player draws +1 card and plays +1 card on their turn.', [1, 1]),
  r('empty-pockets', 'Empty Pockets', 'Nothing in your pockets as your turn starts? Draw 3 cards before the normal draw.', [3]),
  // Ungrouped, no numbers
  r('fortunes-wheel', "Fortune's Wheel", 'The wheel turns upward: each numeral printed on other New Rules and on Actions counts as one higher. Words do not change.'),
  r('double-quest', 'Double Quest', 'Two Goals may be in play; meet either to win. If you play a Goal while two are in play, you choose which old Goal to discard. If this leaves play, whoever removes it picks the Goal that stays.'),
  r('blindfolded-joust', 'Blindfolded Joust', 'Your first play each turn is a card picked at random from your hand. Aim bravely.'),
  r('barter', 'Barter', 'You may stop playing early: draw one card for each play you have left, then end your turn.'),
  r('wandering-bard', 'Wandering Bard', 'Once per turn, sing away Goals from your hand: discard as many as you like and draw a card for each.'),
  r('fortune-teller', 'Fortune Teller', 'Once per turn, flip the top card of the deck and play it straight away. It does not count as one of your plays.'),
];
