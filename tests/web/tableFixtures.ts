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
