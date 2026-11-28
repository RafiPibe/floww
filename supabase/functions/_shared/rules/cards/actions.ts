import type { CardDef } from '../types.ts';

const a = (id: string, name: string, text: string, numbers?: number[]): CardDef => {
  const c: CardDef = { id: `a-${id}`, type: 'action', name, text };
  if (numbers) c.numbers = numbers;
  return c;
};

export const ACTIONS: CardDef[] = [
  a('peasant-revolt', 'Peasant Revolt', 'Up with the pitchforks! You and another player swap hands, every last card.'),
  a('pillage', 'Pillage', 'Grab one Keeper from another player and set it in front of you.'),
  a('fair-trade', 'Fair Trade', 'Swap one of your Keepers for one Keeper belonging to another player. Fair-ish.'),
  a('royal-edict', 'Royal Edict', 'By order of the crown, every New Rule goes to the discard pile. Only the Basic Rules remain.'),
  a('jesters-prank', "Jester's Prank", 'A whoopee cushion on the council bench: discard one New Rule of your choice.'),
  a('burn-it-down', 'Burn It Down', 'Torches out! One Keeper of your choice, from in front of anyone, goes up in smoke to the discard pile.'),
  a('changing-of-the-guard', 'Changing of the Guard', 'You pick left or right. Every player hands their whole hand to the neighbour that way.'),
  a('second-wind', 'Second Wind', 'Catch your breath. When this turn ends, take another one.'),
  a('feast-for-all', 'Feast for All', 'Draw one card per player, then deal one to each player, yourself too. You decide who gets what.'),
  a('royal-bounty', 'Royal Bounty', 'The crown is generous: draw 3 cards, play 2, and discard the one nobody wanted.', [3, 2]),
  a('scouting-party', 'Scouting Party', 'The scouts return with news: draw 2 cards and play all of them.', [2]),
  a('lucky-find', 'Lucky Find', 'Something shiny in the hay! Draw 3 cards.', [3]),
  a('encore', 'Encore!', 'The crowd demands more! Pick one Action or New Rule out of the discard pile and play it on the spot.'),
  a('clean-slate', 'Clean Slate', 'Toss your hand on the discard pile, then refill it from the deck with the same count.'),
  a('pickpocket', 'Pickpocket', 'Nick one random card from another player\'s hand and play it at once.'),
  a('clean-the-stables', 'Clean the Stables', 'Shovel the discard pile back into the deck and shuffle it well.'),
  a('lift-the-embargo', 'Lift the Embargo', 'Open the gates! Discard every Hand Limit and Keeper Limit rule.'),
  a('cut-the-red-tape', 'Cut the Red Tape', 'Discard half the New Rules in play, rounded down. You choose which.'),
  a('sleight-of-hand', 'Sleight of Hand', 'Pluck any one card in play (a Keeper, Creeper, Goal, or New Rule) into your hand. A Creeper lands in front of you instead.'),
  a('redistribute-the-riches', 'Redistribute the Riches', 'Every Keeper in play goes into one sack. Shuffle, then deal them one at a time, clockwise, starting with you.'),
  a('holy-water', 'Holy Water', 'A splash of the good stuff: discard one Creeper of your choice from in front of any player.'),
  a('pass-the-plague', 'Pass the Plague', 'Shove one Creeper from in front of you onto another player. Sharing is caring.'),
];
