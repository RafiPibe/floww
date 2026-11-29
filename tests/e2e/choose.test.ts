// The end-to-end loop's choices, without a browser.
import { describe, expect, it } from 'vitest';
import { countStall, nextAction, pickActor, planAnswer, turnKey, type PromptShape, type Snap } from './choose.ts';

function snap(over: Partial<Snap> = {}): Snap {
  return {
    screen: 'table', version: 5, game: 'g1', turnPlayer: 'a', myTurn: false, prompt: null, busy: false,
    random: false, endTurn: false, playable: 0, notice: null, ...over,
  };
}

function shape(over: Partial<PromptShape>): PromptShape {
  const options = over.options ?? ['A', 'B', 'C'];
  return { kind: 'choose-cards', min: 1, max: 1, options, pressed: options.map(() => false), targets: 0, ...over };
}

describe('nextAction', () => {
  it('answers an open prompt first, even off turn', () => {
    expect(nextAction(snap({ prompt: 'choose-player' }))).toBe('answer');
    expect(nextAction(snap({ prompt: 'discard-to-limit', myTurn: true, playable: 2, endTurn: true }))).toBe('answer');
  });
  it('on my turn: random play, then a card, then End turn', () => {
    expect(nextAction(snap({ myTurn: true, random: true, playable: 3 }))).toBe('random');
    expect(nextAction(snap({ myTurn: true, playable: 3, endTurn: true }))).toBe('play');
    expect(nextAction(snap({ myTurn: true, endTurn: true }))).toBe('end-turn');
  });
  it('does nothing off turn, while busy, with nothing enabled, or away from the table', () => {
    expect(nextAction(snap({ playable: 2, endTurn: true }))).toBeNull();
    expect(nextAction(snap({ myTurn: true, playable: 2, busy: true }))).toBeNull();
    expect(nextAction(snap({ myTurn: true }))).toBeNull();
    expect(nextAction(snap({ screen: 'end', myTurn: true, endTurn: true }))).toBeNull();
  });
});

describe('pickActor', () => {
  it('picks the page whose turn it is', () => {
    expect(pickActor([snap(), snap({ myTurn: true, playable: 1 }), snap()])).toEqual({ index: 1, action: 'play' });
  });
  it('prefers a prompt over a turn move', () => {
    expect(pickActor([snap({ myTurn: true, endTurn: true }), snap(), snap({ prompt: 'choose-cards' })])).toEqual({ index: 2, action: 'answer' });
  });
  it('skips a page that shows an older version, unless allowed', () => {
    const snaps = [snap({ version: 4, myTurn: true, endTurn: true }), snap({ version: 5 }), null];
    expect(pickActor(snaps)).toBeNull();
    expect(pickActor(snaps, true)).toEqual({ index: 0, action: 'end-turn' });
  });
  it('returns null when nobody can move', () => {
    expect(pickActor([snap(), snap({ screen: 'end', version: -1 }), null])).toBeNull();
  });
});

describe('turnKey', () => {
  it('reads the turn from the newest table', () => {
    expect(turnKey([snap({ version: 3, turnPlayer: 'a' }), snap({ version: 4, turnPlayer: 'b' }), null])).toEqual({ game: 'g1', player: 'b' });
    expect(turnKey([snap({ screen: 'end', version: -1, turnPlayer: null, game: null }), null])).toBeNull();
  });
});

describe('planAnswer', () => {
  it('choose-player: the first player', () => {
    expect(planAnswer(shape({ kind: 'choose-player', options: ['Ben', 'Cara'] }))).toEqual([{ click: 'option', index: 0 }]);
  });
  it('choose-direction: Left wherever it is', () => {
    expect(planAnswer(shape({ kind: 'choose-direction', options: ['Right', 'Left'] }))).toEqual([{ click: 'option', index: 1 }]);
    expect(planAnswer(shape({ kind: 'choose-direction', options: ['Left', 'Right'] }))).toEqual([{ click: 'option', index: 0 }]);
  });
  it('choose-cards and the like: the first min cards, none when min is 0', () => {
    expect(planAnswer(shape({ min: 2, max: 2 }))).toEqual([{ click: 'option', index: 0 }, { click: 'option', index: 1 }]);
    expect(planAnswer(shape({ min: 0, max: 2 }))).toEqual([]);
    expect(planAnswer(shape({ kind: 'discard-to-limit', min: 1, max: 1 }))).toEqual([{ click: 'option', index: 0 }]);
    expect(planAnswer(shape({ kind: 'plague-discard', min: 1, max: 1, options: ['X'] }))).toEqual([{ click: 'option', index: 0 }]);
  });
  it('clicks off unwanted picks first and keeps wanted ones', () => {
    expect(planAnswer(shape({ min: 2, max: 2, pressed: [true, false, true] }))).toEqual([
      { click: 'option', index: 2 },
      { click: 'option', index: 1 },
    ]);
    expect(planAnswer(shape({ min: 0, max: 2, pressed: [false, true, false] }))).toEqual([{ click: 'option', index: 1 }]);
  });
  it('assign-cards: card i to target i', () => {
    expect(planAnswer(shape({ kind: 'assign-cards', min: 3, max: 3, targets: 2 }))).toEqual([
      { click: 'option', index: 0 },
      { click: 'target', index: 0 },
      { click: 'option', index: 1 },
      { click: 'target', index: 1 },
    ]);
  });
});

describe('countStall', () => {
  it('resets on a move that went through', () => {
    expect(countStall(4, true, 6)).toEqual({ stalls: 0, giveUp: false });
  });
  it('counts moves that changed nothing or threw, and gives up at the limit', () => {
    expect(countStall(0, false, 6)).toEqual({ stalls: 1, giveUp: false });
    expect(countStall(4, false, 6)).toEqual({ stalls: 5, giveUp: false });
    expect(countStall(5, false, 6)).toEqual({ stalls: 6, giveUp: true });
  });
});
