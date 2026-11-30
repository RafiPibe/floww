// Fixture player views for the table tests and the screenshot harness: a game that has just started (only
// the Basic Rules, no Goal) and a game in the middle (New Rules, a Goal, Keepers and Creepers in play).
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

export const GAME_ID = 'game-1';
export const ROOM_ID = 'room-1';

const players = (inPlay: { me: string[]; ben: string[]; cara: string[] }, counts = { me: 5, ben: 3, cara: 5 }) => [
  { id: 'me', name: 'Ana', handCount: counts.me, inPlay: inPlay.me, removed: false },
  { id: 'ben', name: 'Ben', handCount: counts.ben, inPlay: inPlay.ben, removed: false },
  { id: 'cara', name: 'Cara', handCount: counts.cara, inPlay: inPlay.cara, removed: false },
];

export function startView(over: Partial<PlayerView> = {}): PlayerView {
  return {
    me: 'me',
    hand: ['k-bread', 'a-fair-trade', 'k-lute'],
    players: players({ me: [], ben: [], cara: [] }, { me: 3, ben: 3, cara: 3 }),
    rules: [],
    goals: [],
    deckCount: 91,
    discard: [],
    staging: [],
    turn: {
      player: 'me', plays: 0, playLimit: 1, drawCount: 1, deadline: null, pausedRemainingMs: null,
      phase: 'play', usedOnce: [],
    },
    resolving: [],
    limits: { hand: null, keeper: null },
    hints: { playable: ['k-bread', 'a-fair-trade', 'k-lute'], canEndTurn: false, mustPlayRandom: false, usable: [] },
    myPrompts: [],
    waitingOn: [],
    waitingDeadline: null,
    winner: null,
    ended: null,
    version: 4,
    ...over,
  } as PlayerView;
}

export function midView(over: Partial<PlayerView> = {}): PlayerView {
  return {
    me: 'me',
    hand: ['k-bread', 'a-fair-trade', 'k-lute', 'r-two-deeds', 'g-charge'],
    players: players({ me: ['k-ale', 'c-plague'], ben: ['k-torch', 'k-sword'], cara: ['k-goose', 'c-taxes'] }),
    rules: ['r-muster-two', 'r-small-keep'],
    goals: ['g-the-feast'],
    deckCount: 61,
    discard: ['a-lucky-find', 'a-pillage'],
    staging: [],
    turn: {
      player: 'me', plays: 0, playLimit: 1, drawCount: 2, deadline: null, pausedRemainingMs: null,
      phase: 'play', usedOnce: [],
    },
    resolving: [],
    limits: { hand: null, keeper: 2 },
    hints: { playable: ['k-bread', 'a-fair-trade', 'k-lute', 'r-two-deeds', 'g-charge'], canEndTurn: false, mustPlayRandom: false, usable: [] },
    myPrompts: [],
    waitingOn: [],
    waitingDeadline: null,
    winner: null,
    ended: null,
    version: 17,
    ...over,
  } as PlayerView;
}

export const MID_LOG = [
  { seq: 1, text: 'Ben played Pillage.', private: false },
  { seq: 2, text: 'Ben took Torch from Cara.', private: false },
  { seq: 3, text: 'Cara played The Feast.', private: false },
  { seq: 4, text: "Ana's turn.", private: false },
  { seq: 5, text: 'Ana drew 2 cards: Bread, Lute.', private: true },
];

/**
 * A large game for layout checks: 6 players (5 opponents with Keepers and Creepers), 11 New Rules with Double
 * Quest and two Goals, and 16 cards in my hand. The dev fixture page and the layout tests both use it.
 */
export function bigView(over: Partial<PlayerView> = {}): PlayerView {
  const hand = [
    'k-bread', 'k-lute', 'k-map', 'k-quill', 'k-dragon-egg', 'a-fair-trade', 'a-pillage', 'a-royal-bounty',
    'a-redistribute-the-riches', 'a-cut-the-red-tape', 'r-lean-winter', 'r-grand-estate', 'r-wandering-bard',
    'g-charge', 'g-golden-goose', 'g-dragon-rider',
  ];
  return midView({
    hand,
    players: [
      { id: 'me', name: 'Ana', handCount: hand.length, inPlay: ['k-ale', 'k-crown', 'c-plague'], removed: false },
      { id: 'ben', name: 'Ben', handCount: 3, inPlay: ['k-torch', 'k-sword', 'c-taxes'], removed: false },
      { id: 'cara', name: 'Cara', handCount: 5, inPlay: ['k-goose', 'k-shield'], removed: false },
      { id: 'dorian', name: 'Dorian Blackwood', handCount: 7, inPlay: ['k-castle', 'k-throne', 'k-banner', 'c-curse'], removed: false },
      { id: 'elspeth', name: 'Elspeth', handCount: 1, inPlay: ['k-potion'], removed: false },
      { id: 'fenwick', name: 'Fenwick the Bold', handCount: 12, inPlay: ['k-horse', 'k-chariot', 'k-jesters-hat', 'k-gold', 'c-dragon'], removed: false },
    ],
    rules: [
      'r-muster-three', 'r-three-deeds', 'r-merchants-satchel', 'r-modest-manor', 'r-royal-favor',
      'r-alms-for-the-poor', 'r-tavern-night', 'r-empty-pockets', 'r-double-quest', 'r-barter', 'r-fortune-teller',
    ],
    goals: ['g-the-feast', 'g-royal-treasury'],
    deckCount: 23,
    discard: ['a-lucky-find', 'a-changing-of-the-guard'],
    limits: { hand: 2, keeper: 3 },
    turn: { ...midView().turn, plays: 1, playLimit: 3, drawCount: 3 },
    hints: { playable: hand.slice(0, 12), canEndTurn: false, mustPlayRandom: false, usable: ['barter', 'fortune-teller'] },
    version: 88,
    ...over,
  });
}

export const BIG_LOG = [
  { seq: 1, text: 'Dorian Blackwood played Castle.', private: false },
  { seq: 2, text: 'Elspeth played Potion.', private: false },
  { seq: 3, text: 'Fenwick the Bold played Changing of the Guard.', private: false },
  { seq: 4, text: 'Fenwick the Bold chose left.', private: false },
  { seq: 5, text: 'Ben played Taxes.', private: false },
  { seq: 6, text: 'Cara played Double Quest.', private: false },
  { seq: 7, text: 'Cara played Royal Treasury.', private: false },
  { seq: 8, text: "Ana's turn.", private: false },
  { seq: 9, text: 'Ana drew 3 cards: Map, Quill, Dragon Egg.', private: true },
  { seq: 10, text: 'Ana played Crown.', private: false },
];

/**
 * A usual 6-player game: 5 opponents with 2 or 3 Keepers and Creepers each, three New Rules, one Goal and a
 * normal hand. At 1280 x 800 the opponents take two rows and the page does not scroll.
 */
export function sixView(over: Partial<PlayerView> = {}): PlayerView {
  const hand = ['k-bread', 'a-fair-trade', 'k-lute', 'r-two-deeds', 'g-charge', 'k-map'];
  return midView({
    hand,
    players: [
      { id: 'me', name: 'Ana', handCount: hand.length, inPlay: ['k-ale', 'c-plague'], removed: false },
      { id: 'ben', name: 'Ben', handCount: 3, inPlay: ['k-torch', 'k-sword'], removed: false },
      { id: 'cara', name: 'Cara', handCount: 5, inPlay: ['k-goose', 'k-shield', 'c-taxes'], removed: false },
      { id: 'dorian', name: 'Dorian', handCount: 4, inPlay: ['k-castle', 'k-throne'], removed: false },
      { id: 'elspeth', name: 'Elspeth', handCount: 2, inPlay: ['k-potion', 'k-banner', 'c-curse'], removed: false },
      { id: 'fenwick', name: 'Fenwick', handCount: 6, inPlay: ['k-horse', 'k-gold'], removed: false },
    ],
    rules: ['r-muster-two', 'r-two-deeds', 'r-small-keep'],
    goals: ['g-the-feast'],
    hints: { playable: hand, canEndTurn: false, mustPlayRandom: false, usable: [] },
    version: 40,
    ...over,
  });
}

/** An 8 player game for layout checks: the six player table plus Gwen and Hob, so the sides seat two each. */
export function eightView(over: Partial<PlayerView> = {}): PlayerView {
  const six = sixView();
  return sixView({
    players: [
      ...six.players,
      { id: 'gwen', name: 'Gwen', handCount: 7, inPlay: ['k-crown', 'k-dragon-egg'], removed: false },
      { id: 'hob', name: 'Hob', handCount: 3, inPlay: ['k-quill'], removed: false },
    ],
    ...over,
  });
}
