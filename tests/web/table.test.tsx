import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  callFunction: vi.fn(),
  subscribeGame: vi.fn(),
  stopGame: vi.fn(),
  reloadGame: vi.fn(),
}));

vi.mock('../../src/lib/supabase.ts', () => ({
  supabaseConfigError: null,
  supabase: {},
  ensureSignedIn: () => Promise.resolve('me'),
}));
vi.mock('../../src/lib/api.ts', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/api.ts')>('../../src/lib/api.ts');
  return { ...actual, callFunction: mocks.callFunction };
});
vi.mock('../../src/lib/realtime.ts', () => ({
  subscribeGame: mocks.subscribeGame,
  reloadGame: mocks.reloadGame,
}));

import { readFileSync } from 'node:fs';
import { AUTO_RANDOM_MS, BUSY_TIMEOUT_MS, Table } from '../../src/screens/Table.tsx';
import { MAX_HELD, seatPlayers } from '../../src/table/Opponents.tsx';
import { STEPS } from '../../src/table/HowToPlay.tsx';
import { scatter } from '../../src/table/Felt.tsx';
import { sessionStore } from '../../src/state/session.ts';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { GAME_ID, MID_LOG, ROOM_ID, midView, startView } from './tableFixtures.ts';

const STALE = 'Someone moved first. The table is updated.';

function seed(view: PlayerView) {
  const s = sessionStore.getState();
  s.reset();
  s.setUser('me');
  s.applyRoom({
    id: ROOM_ID, code: 'KNGHT', host_id: 'me', status: 'playing', settings: { turnTimerMs: null },
    current_game_id: GAME_ID, created_at: new Date(0).toISOString(),
  });
  s.setGame(GAME_ID);
  s.applyView({ game_id: GAME_ID, user_id: 'me', view, version: view.version });
  sessionStore.setState({ log: MID_LOG });
}

/** Replaces the view in the store, as a realtime update would. */
function update(view: PlayerView) {
  act(() => {
    sessionStore.getState().applyView({ game_id: GAME_ID, user_id: 'me', view, version: view.version });
  });
}

const hand = () => screen.getByRole('region', { name: 'Your hand' });
const handCard = (name: RegExp) => within(hand()).getByRole('button', { name });
const felt = () => screen.getByRole('region', { name: 'Table' });

beforeEach(() => {
  // By default the server answers with the version the view already has, so no wait for realtime is needed.
  mocks.callFunction.mockReset().mockImplementation((_name: string, body: { expectedVersion: number }) =>
    Promise.resolve({ ok: true, data: { version: body.expectedVersion } }),
  );
  mocks.subscribeGame.mockReset().mockReturnValue(mocks.stopGame);
  mocks.stopGame.mockReset();
  mocks.reloadGame.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  sessionStore.getState().reset();
});

describe('Arena seats and the discard pile', () => {
  const ps = (...ids: string[]) => ids.map((id) => ({ id }));
  const names = (r: ReturnType<typeof seatPlayers<{ id: string }>>) => ({ left: r.left.map((p) => p.id), top: r.top.map((p) => p.id), right: r.right.map((p) => p.id) });

  it('seats the others in turn order after me: left, along the top, right', () => {
    expect(names(seatPlayers(ps('a', 'b', 'c', 'd', 'e', 'f'), 'c'))).toEqual({ left: ['d'], top: ['e', 'f', 'a'], right: ['b'] });
    expect(names(seatPlayers(ps('a', 'b', 'c'), 'a'))).toEqual({ left: ['b'], top: [], right: ['c'] });
  });

  it('seats two per side in a 7 or 8 player game, in turn order clockwise round the table', () => {
    // Me = h. Turn order after me: a b (up the left, nearest me first), c d e (the top), f g (down the right).
    expect(names(seatPlayers(ps('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'), 'h'))).toEqual({ left: ['b', 'a'], top: ['c', 'd', 'e'], right: ['f', 'g'] });
    expect(names(seatPlayers(ps('a', 'b', 'c', 'd', 'e', 'f', 'g'), 'g'))).toEqual({ left: ['b', 'a'], top: ['c', 'd'], right: ['e', 'f'] });
  });

  it('puts a single opponent across the table', () => {
    expect(names(seatPlayers(ps('a', 'b'), 'b'))).toEqual({ left: [], top: ['a'], right: [] });
  });

  it('lays each discarded card at its own fixed angle', () => {
    expect(scatter('a-pillage')).toEqual(scatter('a-pillage'));
    expect(scatter('a-pillage')).not.toEqual(scatter('a-lucky-find'));
  });
});

describe('Opponents', () => {
  it('hold their hidden hand as card backs fanned onto the table, one per card up to the cap, hidden from screen readers', () => {
    const view = midView();
    seed(view);
    render(<Table />);
    for (const p of view.players.filter((x) => x.id !== view.me)) {
      const group = screen.getByRole('group', { name: new RegExp(`^${p.name}, ${p.handCount} card`) });
      // Seated at the arena table: the fan on the felt, not the small one in the banner.
      expect(within(group).queryByTestId('hand-backs')).toBeNull();
      const held = within(group).queryByTestId('held-hand');
      if (p.handCount === 0) expect(held).toBeNull();
      else {
        expect(held!.children).toHaveLength(Math.min(p.handCount, MAX_HELD));
        expect(held).toHaveAttribute('aria-hidden', 'true');
      }
    }
  });
});

describe('How to play', () => {
  it('opens from the header, steps with the arrows and keys, shows progress, and Escape returns the focus', async () => {
    seed(midView());
    render(<Table />);
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'How to play' });
    await user.click(button);
    const dialog = screen.getByRole('dialog', { name: 'How to play' });
    const bar = within(dialog).getByRole('progressbar', { name: 'Guide progress' });
    expect(bar).toHaveAttribute('aria-valuenow', '1');
    expect(within(dialog).getByRole('heading', { level: 3 })).toHaveTextContent(STEPS[0]!.title);
    expect(within(dialog).getByRole('button', { name: 'Previous step' })).toBeDisabled();
    expect(within(dialog).getByRole('img', { name: STEPS[0]!.alt })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Next step' }));
    expect(bar).toHaveAttribute('aria-valuenow', '2');
    expect(within(dialog).getByRole('heading', { level: 3 })).toHaveTextContent(STEPS[1]!.title);
    await user.keyboard('{ArrowLeft}');
    expect(bar).toHaveAttribute('aria-valuenow', '1');
    for (let i = 1; i < STEPS.length; i++) await user.keyboard('{ArrowRight}');
    expect(bar).toHaveAttribute('aria-valuetext', `Step ${STEPS.length} of ${STEPS.length}`);
    expect(within(dialog).queryByRole('button', { name: 'Next step' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'How to play' })).toBeNull();
    expect(button).toHaveFocus();
  });

  it('has a picture for every step', () => {
    seed(midView());
    render(<Table />);
    for (const s of STEPS) expect(import.meta.glob('../../src/howto/*.jpg')[`../../src/howto/${s.image}.jpg`], s.image).toBeDefined();
  });
});

describe('Discard pile', () => {
  it('opens the whole pile, newest first, and Escape gives the focus back to the pile', async () => {
    const view = midView({ discard: ['a-lucky-find', 'k-goose', 'a-pillage'] });
    seed(view);
    render(<Table />);
    const pile = within(screen.getByRole('region', { name: 'Discard' })).getByRole('button', { name: /Pillage/ });
    const user = userEvent.setup();
    await user.click(pile);
    const dialog = screen.getByRole('dialog', { name: /Discard pile/ });
    const titles = [...dialog.querySelectorAll('.fl-card__title')].map((t) => t.textContent);
    expect(titles).toEqual(['Pillage', 'Goose', 'Lucky Find']);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /Discard pile/ })).toBeNull();
    expect(pile).toHaveFocus();
  });
});

describe('Table layout', () => {
  it('at game start shows the Basic Rules alone in the middle and no Goal yet', () => {
    seed(startView());
    render(<Table />);
    const rules = within(felt()).getByRole('region', { name: 'The Rules' });
    expect(within(rules).getByText('Basic Rules', { selector: '.fl-card__title' })).toBeInTheDocument();
    expect(within(felt()).queryByRole('region', { name: 'Charter' })).toBeNull();
    expect(within(felt()).queryByRole('region', { name: 'New Rules' })).toBeNull();
    const goal = within(felt()).getByRole('region', { name: 'Goal' });
    expect(goal).toHaveTextContent('No Goal yet');
    expect(within(felt()).getByText('Deck 91')).toBeInTheDocument();
  });

  it('mid-game shows Charter, New Rules, Goal, deck and discard, opponents, my in-play and the log', () => {
    seed(midView());
    render(<Table />);
    const charter = within(felt()).getByRole('region', { name: 'Charter' });
    expect(within(charter).getByText('Basic Rules', { selector: '.fl-card__title' })).toBeInTheDocument();
    const rules = within(felt()).getByRole('region', { name: 'New Rules' });
    expect(within(rules).getByText('Muster Two')).toBeInTheDocument();
    expect(within(rules).getByText('Small Keep')).toBeInTheDocument();
    const goal = within(felt()).getByRole('region', { name: 'Goal' });
    expect(within(goal).getByText('The Feast')).toBeInTheDocument();
    expect(goal).not.toHaveTextContent('No Goal yet');
    expect(within(felt()).getByText('Deck 61')).toBeInTheDocument();
    const discard = within(felt()).getByRole('region', { name: 'Discard' });
    expect(within(discard).getByText('Pillage')).toBeInTheDocument();

    const others = screen.getByRole('region', { name: 'Other players' });
    const ben = within(others).getByRole('group', { name: /Ben/ });
    expect(ben).toHaveTextContent('3 cards');
    expect(within(ben).getByRole('button', { name: 'Torch, Keeper' })).toBeInTheDocument();
    expect(within(ben).getByRole('button', { name: 'Sword, Keeper' })).toBeInTheDocument();
    expect(within(others).queryByRole('group', { name: /Ana/ })).toBeNull();

    const mine = screen.getByRole('region', { name: 'In front of you' });
    expect(within(mine).getByRole('button', { name: 'Ale, Keeper' })).toBeInTheDocument();
    expect(within(mine).getByRole('button', { name: 'Plague, Creeper' })).toBeInTheDocument();

    const log = screen.getByRole('log', { name: 'Game log' });
    const pillage = within(log).getByText('Pillage');
    expect(pillage.tagName).toBe('STRONG');
    expect(pillage).toHaveAttribute('data-type', 'action');
    expect(within(log).getAllByText('Ben')[0]).toHaveAttribute('data-player', '');
  });

  it('shows two Goals side by side with Double Quest', () => {
    seed(midView({ rules: ['r-double-quest'], goals: ['g-the-feast', 'g-charge'] }));
    render(<Table />);
    const goal = within(felt()).getByRole('region', { name: 'Goals' });
    expect(within(goal).getByText('The Feast')).toBeInTheDocument();
    expect(within(goal).getByText('Charge!')).toBeInTheDocument();
  });

  it('status bar numbers come from the view', () => {
    seed(midView({ turn: { ...midView().turn, plays: 2, playLimit: 'all', drawCount: 3 }, limits: { hand: 1, keeper: 2 } }));
    render(<Table />);
    const bar = screen.getByRole('region', { name: 'Turn' });
    expect(bar).toHaveTextContent('Your turn');
    expect(within(bar).getByText('Draw 3')).toBeInTheDocument();
    expect(within(bar).getByText('Play All')).toBeInTheDocument();
    expect(within(bar).getByText('Played 2 of All')).toBeInTheDocument();
    expect(within(bar).getByText('Hand limit 1')).toBeInTheDocument();
    expect(within(bar).getByText('Keeper limit 2')).toBeInTheDocument();
  });

  it("names whose turn it is when it is not mine", () => {
    seed(midView({ turn: { ...midView().turn, player: 'ben' }, hints: { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] } }));
    render(<Table />);
    expect(screen.getByRole('region', { name: 'Turn' })).toHaveTextContent("Ben's turn");
    expect(screen.queryByRole('button', { name: 'End turn' })).toBeNull();
  });

  it("raises numerals on cards while Fortune's Wheel is in play", () => {
    seed(midView({ rules: ['r-fortunes-wheel', 'r-muster-two'] }));
    render(<Table />);
    const deeds = handCard(/Two Deeds/);
    expect(within(deeds).getByText('3', { selector: '[data-badge]' })).toBeInTheDocument();
    expect(within(deeds).getByText('Play 3')).toBeInTheDocument();
    const rules = within(felt()).getByRole('region', { name: 'New Rules' });
    expect(within(rules).getByText('Draw 3')).toBeInTheDocument();
  });

  it('never shows the old ended view under the new game id when a rematch switches games', () => {
    seed(midView({ ended: 'win', winner: 'ben', version: 40 }));
    render(<Table />);
    expect(screen.getByTestId('win-rise')).toBeInTheDocument();
    // What was on the page in the commit that switched to the new game, before the store dropped the old view.
    let seen: { version: string | null; winRise: boolean } | null = null;
    mocks.subscribeGame.mockImplementation((id: string) => {
      if (id === 'game-2') {
        seen = {
          version: screen.getByTestId('table').getAttribute('data-version'),
          winRise: screen.queryByTestId('win-rise') !== null,
        };
      }
      return mocks.stopGame;
    });
    act(() => {
      sessionStore.getState().applyRoom({
        id: ROOM_ID, code: 'KNGHT', host_id: 'me', status: 'playing', settings: { turnTimerMs: null },
        current_game_id: 'game-2', created_at: new Date(0).toISOString(),
      });
    });
    expect(seen).toEqual({ version: null, winRise: false });
    expect(screen.getByText('Dealing the cards...')).toBeInTheDocument();
  });

  it('subscribes to the game and stops on unmount', () => {
    seed(midView());
    const { unmount } = render(<Table />);
    expect(mocks.subscribeGame).toHaveBeenCalledWith(GAME_ID);
    unmount();
    expect(mocks.stopGame).toHaveBeenCalledTimes(1);
  });
});

describe('Turn actions', () => {
  it('Enter on a playable card plays it with expectedVersion', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    handCard(/Bread/).focus();
    await user.keyboard('{Enter}');
    expect(mocks.callFunction).toHaveBeenCalledTimes(1);
    expect(mocks.callFunction).toHaveBeenCalledWith('play-move', {
      roomId: ROOM_ID, expectedVersion: 17, move: { type: 'play', card: 'k-bread' },
    });
  });

  it('clicking a card opens it large, and Play in the zoom plays it', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    await user.click(handCard(/Fair Trade/));
    const dialog = screen.getByRole('dialog', { name: 'Fair Trade' });
    expect(dialog).toHaveTextContent('Swap one of your Keepers');
    await user.click(within(dialog).getByRole('button', { name: 'Play Fair Trade' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('play-move', {
      roomId: ROOM_ID, expectedVersion: 17, move: { type: 'play', card: 'a-fair-trade' },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Tab moves through the hand', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    handCard(/Bread/).focus();
    await user.tab();
    expect(handCard(/Fair Trade/)).toHaveFocus();
    await user.tab();
    expect(handCard(/Lute/)).toHaveFocus();
  });

  it('a card not in hints.playable is disabled with the reason from the view', async () => {
    const base = midView();
    const none = { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] };
    const user = userEvent.setup();

    seed(midView({ turn: { ...base.turn, player: 'ben' }, hints: none }));
    const { unmount } = render(<Table />);
    expect(handCard(/Bread/)).toHaveAttribute('aria-disabled', 'true');
    expect(handCard(/Bread/)).toHaveAccessibleDescription('Not your turn');
    handCard(/Bread/).focus();
    await user.keyboard('{Enter}');
    expect(mocks.callFunction).not.toHaveBeenCalled();

    update(midView({ version: 18, hints: none, waitingOn: ['cara'] }));
    expect(handCard(/Bread/)).toHaveAccessibleDescription('Answer the open choice first');

    update(midView({ version: 19, hints: { ...none, mustPlayRandom: true } }));
    expect(handCard(/Bread/)).toHaveAccessibleDescription('Play a random card first (Blindfolded Joust)');

    update(midView({ version: 20, hints: { ...none, canEndTurn: true }, turn: { ...base.turn, plays: 1 } }));
    expect(handCard(/Bread/)).toHaveAccessibleDescription('No plays left');

    update(midView({ version: 21, hints: { ...none, playable: ['k-lute'] } }));
    expect(handCard(/Lute/)).not.toHaveAttribute('aria-disabled');
    expect(handCard(/Bread/)).toHaveAccessibleDescription('No plays left');
    unmount();
  });

  it('End turn, Play a random card and rule buttons follow the hints', async () => {
    const user = userEvent.setup();
    seed(midView({ hints: { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] } }));
    render(<Table />);
    // There is no End turn button: the turn ends from the table (see the countdown tests).
    expect(screen.queryByRole('button', { name: 'End turn' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play a random card' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Barter/ })).toBeNull();

    update(midView({
      version: 18,
      rules: ['r-barter', 'r-wandering-bard', 'r-fortune-teller', 'r-blindfolded-joust'],
      hints: { playable: [], canEndTurn: true, mustPlayRandom: true, usable: ['barter', 'wandering-bard', 'fortune-teller'] },
    }));
    await user.click(screen.getByRole('button', { name: 'Play a random card' }));
    expect(mocks.callFunction).toHaveBeenLastCalledWith('play-move', { roomId: ROOM_ID, expectedVersion: 18, move: { type: 'play-random' } });
    await user.click(screen.getByRole('button', { name: 'Use Barter' }));
    expect(mocks.callFunction).toHaveBeenLastCalledWith('play-move', { roomId: ROOM_ID, expectedVersion: 18, move: { type: 'use', rule: 'barter' } });
    await user.click(screen.getByRole('button', { name: 'Use Wandering Bard' }));
    expect(mocks.callFunction).toHaveBeenLastCalledWith('play-move', { roomId: ROOM_ID, expectedVersion: 18, move: { type: 'use', rule: 'wandering-bard' } });
    await user.click(screen.getByRole('button', { name: 'Use Fortune Teller' }));
    expect(mocks.callFunction).toHaveBeenLastCalledWith('play-move', { roomId: ROOM_ID, expectedVersion: 18, move: { type: 'use', rule: 'fortune-teller' } });
  });

  it('Blindfolded Joust: plays my random first card by itself after a moment, once per view', async () => {
    vi.useFakeTimers();
    try {
      const hints = { playable: [], canEndTurn: false, mustPlayRandom: true, usable: [] };
      seed(midView({ version: 30, rules: ['r-blindfolded-joust'], hints }));
      render(<Table />);
      expect(mocks.callFunction).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(AUTO_RANDOM_MS + 10);
      });
      expect(mocks.callFunction).toHaveBeenCalledTimes(1);
      expect(mocks.callFunction).toHaveBeenLastCalledWith('play-move', { roomId: ROOM_ID, expectedVersion: 30, move: { type: 'play-random' } });
      await act(async () => {
        vi.advanceTimersByTime(AUTO_RANDOM_MS * 3);
      });
      expect(mocks.callFunction).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Blindfolded Joust: plays nothing by itself when it is not my move', async () => {
    vi.useFakeTimers();
    try {
      seed(midView({ turn: { ...midView().turn, player: 'ben' }, rules: ['r-blindfolded-joust'], hints: { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] } }));
      render(<Table />);
      await act(async () => {
        vi.advanceTimersByTime(AUTO_RANDOM_MS * 3);
      });
      expect(mocks.callFunction).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('with no plays left, the table says "End of your turn", counts 3, 2, 1 and ends the turn', async () => {
    vi.useFakeTimers();
    try {
      seed(midView({ version: 18, hints: { playable: [], canEndTurn: true, mustPlayRandom: false, usable: [] } }));
      render(<Table />);
      expect(screen.queryByRole('button', { name: 'End turn' })).toBeNull();
      const countdown = screen.getByTestId('end-countdown');
      expect(countdown).toHaveTextContent('End of your turn3');
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(countdown).toHaveTextContent('2');
      expect(mocks.callFunction).not.toHaveBeenCalled();
      // One second at a time: each second's timer starts after the count shows.
      for (let i = 0; i < 2; i++) {
        await act(async () => {
          vi.advanceTimersByTime(1000);
        });
      }
      expect(mocks.callFunction).toHaveBeenCalledTimes(1);
      expect(mocks.callFunction).toHaveBeenLastCalledWith('play-move', { roomId: ROOM_ID, expectedVersion: 18, move: { type: 'end-turn' } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('with a rule still usable, the turn waits for the player and offers End turn instead of counting down', async () => {
    const user = userEvent.setup();
    seed(midView({ version: 18, rules: ['r-fortune-teller'], hints: { playable: [], canEndTurn: true, mustPlayRandom: false, usable: ['fortune-teller'] } }));
    render(<Table />);
    expect(screen.queryByTestId('end-countdown')).toBeNull();
    expect(screen.getByText('End of your turn')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'End turn' }));
    expect(mocks.callFunction).toHaveBeenLastCalledWith('play-move', { roomId: ROOM_ID, expectedVersion: 18, move: { type: 'end-turn' } });
  });

  it('a 409 reloads the view, shows the notice and keeps the hand usable', async () => {
    seed(midView());
    mocks.callFunction.mockResolvedValueOnce({ ok: false, error: 'stale-version', status: 409 });
    mocks.reloadGame.mockImplementation(async () => {
      sessionStore.getState().applyView({ game_id: GAME_ID, user_id: 'me', view: midView({ version: 20 }), version: 20 });
    });
    const user = userEvent.setup();
    render(<Table />);
    handCard(/Bread/).focus();
    await user.keyboard('{Enter}');
    expect(mocks.reloadGame).toHaveBeenCalledWith(GAME_ID);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(STALE));

    handCard(/Lute/).focus();
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(mocks.callFunction).toHaveBeenLastCalledWith('play-move', {
        roomId: ROOM_ID, expectedVersion: 20, move: { type: 'play', card: 'k-lute' },
      }),
    );
  });

  it('other errors show their friendly sentence', async () => {
    seed(midView());
    mocks.callFunction.mockResolvedValueOnce({ ok: false, error: 'no-plays-left', status: 400 });
    const user = userEvent.setup();
    render(<Table />);
    handCard(/Bread/).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('You have no plays left this turn.'));
    expect(mocks.reloadGame).not.toHaveBeenCalled();
  });
});

describe('Card zoom', () => {
  it('Space opens any card large, Escape closes it and returns focus', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    const lute = handCard(/Lute/);
    lute.focus();
    await user.keyboard(' ');
    const dialog = screen.getByRole('dialog', { name: 'Lute' });
    expect(dialog).toHaveTextContent('Knows four songs');
    expect(mocks.callFunction).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(lute).toHaveFocus();
  });

  it('opens felt cards, chips and disabled hand cards too', async () => {
    seed(midView({ turn: { ...midView().turn, player: 'ben' }, hints: { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] } }));
    const user = userEvent.setup();
    render(<Table />);
    await user.click(within(felt()).getByRole('button', { name: /Muster Two/ }));
    expect(screen.getByRole('dialog', { name: 'Muster Two' })).toHaveTextContent('draw 2 cards');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Torch, Keeper' }));
    expect(screen.getByRole('dialog', { name: 'Torch' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.click(handCard(/Bread/));
    const dialog = screen.getByRole('dialog', { name: 'Bread' });
    expect(within(dialog).queryByRole('button', { name: /Play Bread/ })).toBeNull();
    expect(dialog).toHaveTextContent('Not your turn');
  });
});

describe('Fix round 1', () => {
  it('two quick Enters send one move; the next play waits for the new view', async () => {
    seed(midView());
    mocks.callFunction.mockResolvedValue({ ok: true, data: { version: 18 } });
    const user = userEvent.setup();
    render(<Table />);
    handCard(/Bread/).focus();
    await user.keyboard('{Enter}{Enter}');
    handCard(/Lute/).focus();
    await user.keyboard('{Enter}');
    expect(mocks.callFunction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();

    update(midView({ version: 18 }));
    handCard(/Lute/).focus();
    await user.keyboard('{Enter}');
    expect(mocks.callFunction).toHaveBeenCalledTimes(2);
    expect(mocks.callFunction).toHaveBeenLastCalledWith('play-move', {
      roomId: ROOM_ID, expectedVersion: 18, move: { type: 'play', card: 'k-lute' },
    });
  });

  it('a double click sends once and the turn buttons are disabled while busy', async () => {
    seed(midView({ hints: { playable: [], canEndTurn: false, mustPlayRandom: true, usable: ['barter'] }, rules: ['r-barter'] }));
    mocks.callFunction.mockResolvedValue({ ok: true, data: { version: 18 } });
    const user = userEvent.setup();
    render(<Table />);
    const random = screen.getByRole('button', { name: 'Play a random card' });
    await user.dblClick(random);
    expect(mocks.callFunction).toHaveBeenCalledTimes(1);
    expect(random).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Use Barter' })).toBeDisabled();
    update(midView({ version: 18, hints: { playable: [], canEndTurn: false, mustPlayRandom: false, usable: ['barter'] } }));
    expect(screen.getByRole('button', { name: 'Use Barter' })).toBeEnabled();
  });

  it('reloads the view when realtime lags past the timeout, then frees the table', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      seed(midView());
      mocks.callFunction.mockResolvedValue({ ok: true, data: { version: 18 } });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<Table />);
      handCard(/Bread/).focus();
      await user.keyboard('{Enter}');
      expect(mocks.reloadGame).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BUSY_TIMEOUT_MS + 10);
      });
      expect(mocks.reloadGame).toHaveBeenCalledWith(GAME_ID);
      handCard(/Lute/).focus();
      await user.keyboard('{Enter}');
      expect(mocks.callFunction).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('chip buttons are never shorter than 44 px', () => {
    for (const file of ['src/table/table.css', 'src/cards/card.css']) {
      const css = readFileSync(file, 'utf8');
      for (const m of css.matchAll(/([^{}]*button\.fl-chip[^{}]*)\{([^}]*)\}/g)) {
        for (const h of m[2]!.matchAll(/(?:^|[;\s])(min-height|height)\s*:\s*(\d+)px/g)) {
          expect(Number(h[2]), `${file}: ${m[1]!.trim()} ${h[1]}`).toBeGreaterThanOrEqual(44);
        }
      }
    }
  });

  it('the log keeps scrolling to the newest line once it is full', () => {
    const lines = (from: number) => Array.from({ length: 200 }, (_, i) => ({ seq: from + i, text: `Line ${from + i}.`, private: false }));
    seed(midView());
    sessionStore.setState({ log: lines(1) });
    render(<Table />);
    const log = screen.getByRole('log', { name: 'Game log' });
    const set: number[] = [];
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => 5000 });
    Object.defineProperty(log, 'scrollTop', { configurable: true, get: () => 0, set: (v: number) => void set.push(v) });
    act(() => {
      sessionStore.setState({ log: lines(2) });
    });
    expect(sessionStore.getState().log).toHaveLength(200);
    expect(set).toContain(5000);
  });

  it('after a keyboard play the focus moves to the neighbouring card, or the hand when it is empty', async () => {
    seed(midView());
    mocks.callFunction.mockImplementation((_n: string, body: { expectedVersion: number }) =>
      Promise.resolve({ ok: true, data: { version: body.expectedVersion + 1 } }),
    );
    const user = userEvent.setup();
    render(<Table />);
    handCard(/Fair Trade/).focus();
    await user.keyboard('{Enter}');
    update(midView({ version: 18, hand: ['k-bread', 'k-lute', 'r-two-deeds', 'g-charge'] }));
    expect(handCard(/Lute/)).toHaveFocus();

    handCard(/Charge!/).focus();
    await user.keyboard('{Enter}');
    update(midView({ version: 19, hand: ['k-bread', 'k-lute', 'r-two-deeds'] }));
    expect(handCard(/Two Deeds/)).toHaveFocus();

    update(midView({ version: 20, hand: ['k-bread'], hints: { ...midView().hints, playable: ['k-bread'] } }));
    handCard(/Bread/).focus();
    await user.keyboard('{Enter}');
    update(midView({ version: 21, hand: [] }));
    expect(hand()).toHaveFocus();
  });
});
