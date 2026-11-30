// Task 9: the End screen, rematch, leaving during a game, a closed room and the connection banner.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  callFunction: vi.fn(),
  findCurrentRoom: vi.fn(),
  findRoomByCode: vi.fn(),
  subscribeLobby: vi.fn(),
  subscribeGame: vi.fn(),
  reloadGame: vi.fn(),
  startHeartbeat: vi.fn(),
  now: { value: 1_000_000 },
}));

vi.mock('../../src/lib/supabase.ts', () => ({
  supabaseConfigError: null,
  supabase: {},
  ensureSignedIn: () => Promise.resolve('me'),
}));
vi.mock('../../src/lib/api.ts', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/api.ts')>('../../src/lib/api.ts');
  return { ...actual, callFunction: mocks.callFunction, serverNow: () => mocks.now.value };
});
vi.mock('../../src/lib/realtime.ts', () => ({
  findCurrentRoom: mocks.findCurrentRoom,
  findRoomByCode: mocks.findRoomByCode,
  subscribeLobby: mocks.subscribeLobby,
  subscribeGame: mocks.subscribeGame,
  reloadGame: mocks.reloadGame,
}));
vi.mock('../../src/lib/heartbeat.ts', () => ({ startHeartbeat: mocks.startHeartbeat }));

import { AppRoutes } from '../../src/App.tsx';
import { healthStore, noteReachable, noteUnreachable, resetHealth } from '../../src/lib/health.ts';
import { sessionStore, type RoomDbRow, type RoomPlayerDbRow } from '../../src/state/session.ts';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { GAME_ID, ROOM_ID, midView } from './tableFixtures.ts';

const ISO = (ms: number) => new Date(ms).toISOString();

function roomRow(over: Partial<RoomDbRow> = {}): RoomDbRow {
  return {
    id: ROOM_ID,
    code: 'KNGHT',
    host_id: 'me',
    status: 'playing',
    settings: { turnTimerMs: null },
    current_game_id: GAME_ID,
    created_at: ISO(0),
    ...over,
  };
}

function playerRow(userId: string, name: string, seat: number, ageMs = 0, left = false): RoomPlayerDbRow {
  return {
    room_id: ROOM_ID,
    user_id: userId,
    name,
    seat,
    last_seen: ISO(mocks.now.value - ageMs),
    left_at: left ? ISO(0) : null,
  };
}

const PLAYERS = () => [playerRow('me', 'Ana', 0), playerRow('ben', 'Ben', 1), playerRow('cara', 'Cara', 2)];

/** Ben has won with The Feast: he holds Torch and Sword (and no Creeper). */
const benWins = (over: Partial<PlayerView> = {}) =>
  midView({ winner: 'ben', ended: 'win', version: 40, turn: { ...midView().turn, player: 'ben' }, ...over });

/** What the realtime layer would put in the store: the room and players, and each game's view. */
const world: { room: RoomDbRow; players: RoomPlayerDbRow[]; views: Record<string, PlayerView> } = {
  room: roomRow(),
  players: PLAYERS(),
  views: {},
};

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function renderRoom() {
  return render(
    <MemoryRouter initialEntries={['/r/KNGHT']}>
      <AppRoutes />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

function member(status: RoomDbRow['status'], left = false) {
  mocks.findRoomByCode.mockImplementation((code: string) =>
    Promise.resolve(
      code === 'KNGHT'
        ? { roomId: ROOM_ID, code, status, hostId: world.room.host_id, currentGameId: world.room.current_game_id, left }
        : null,
    ),
  );
}

/** Sends a new view of a game, as a realtime update would. */
function pushView(view: PlayerView, gameId = GAME_ID) {
  act(() => {
    sessionStore.getState().applyView({ game_id: gameId, user_id: 'me', view, version: view.version });
  });
}

function pushRoom(row: RoomDbRow | null) {
  act(() => {
    sessionStore.getState().applyRoom(row);
  });
}

function mockReducedMotion(reduce: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

const endScreen = () => screen.findByTestId('end');

beforeEach(() => {
  localStorage.clear();
  mocks.now.value = 1_000_000;
  world.room = roomRow();
  world.players = PLAYERS();
  world.views = {};
  resetHealth();
  sessionStore.getState().reset();
  mocks.callFunction.mockReset().mockResolvedValue({ ok: true, data: {} });
  mocks.findCurrentRoom.mockReset().mockResolvedValue(null);
  mocks.findRoomByCode.mockReset().mockResolvedValue(null);
  mocks.reloadGame.mockReset().mockResolvedValue(undefined);
  mocks.startHeartbeat.mockReset().mockReturnValue(() => {});
  mocks.subscribeLobby.mockReset().mockImplementation(() => {
    queueMicrotask(() => {
      const s = sessionStore.getState();
      s.setUser('me');
      s.applyRoom(world.room);
      s.applyPlayers(world.players);
    });
    return () => {};
  });
  mocks.subscribeGame.mockReset().mockImplementation((gameId: string) => {
    sessionStore.getState().setGame(gameId);
    const v = world.views[gameId];
    if (v) queueMicrotask(() => sessionStore.getState().applyView({ game_id: gameId, user_id: 'me', view: v, version: v.version }));
    return () => {};
  });
});

afterEach(() => {
  cleanup();
  resetHealth();
  sessionStore.getState().reset();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe('End screen', () => {
  it('after a reload of a finished room shows the winner, the winning Goal and the winner Keepers at once', async () => {
    world.room = roomRow({ status: 'finished' });
    world.views[GAME_ID] = benWins();
    member('finished');
    renderRoom();
    const end = await endScreen();
    expect(within(end).getByRole('heading', { level: 1 })).toHaveTextContent('Ben wins!');
    const goal = within(end).getByRole('region', { name: 'Winning Goal' });
    expect(within(goal).getByText('The Feast', { selector: '.fl-card__title' })).toBeInTheDocument();
    const keepers = within(end).getByRole('region', { name: "Ben's Keepers" });
    expect(within(keepers).getByText('Torch', { selector: '.fl-card__title' })).toBeInTheDocument();
    expect(within(keepers).getByText('Sword', { selector: '.fl-card__title' })).toBeInTheDocument();
    expect(screen.queryByTestId('win-rise')).toBeNull();
  });

  it('follows the win rise during a live game, then shows the End screen', async () => {
    world.views[GAME_ID] = midView();
    member('playing');
    renderRoom();
    await screen.findByTestId('table');
    await waitFor(() => expect(sessionStore.getState().view).not.toBeNull());
    pushView(benWins());
    pushRoom(roomRow({ status: 'finished' }));
    expect(screen.getByTestId('win-rise')).toBeInTheDocument();
    expect(screen.queryByTestId('end')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('end')).toBeInTheDocument(), { timeout: 4000 });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ben wins!');
  });

  it('under reduced motion shows the End screen at once', async () => {
    mockReducedMotion(true);
    world.views[GAME_ID] = midView();
    member('playing');
    renderRoom();
    await screen.findByTestId('table');
    await waitFor(() => expect(sessionStore.getState().view).not.toBeNull());
    pushView(benWins());
    expect(screen.getByTestId('end')).toBeInTheDocument();
  });

  it('says You win when I am the winner', async () => {
    world.room = roomRow({ status: 'finished' });
    world.views[GAME_ID] = benWins({ winner: 'me' });
    member('finished');
    renderRoom();
    const end = await endScreen();
    expect(within(end).getByRole('heading', { level: 1 })).toHaveTextContent('You win!');
    const keepers = within(end).getByRole('region', { name: 'Your Keepers' });
    expect(within(keepers).getByText('Ale', { selector: '.fl-card__title' })).toBeInTheDocument();
    // My Creeper is not one of the winning cards: The Feast does not name it.
    expect(within(keepers).queryByText('Plague', { selector: '.fl-card__title' })).toBeNull();
  });

  it('with Double Quest shows both Goals, since the view does not say which one won', async () => {
    world.room = roomRow({ status: 'finished' });
    world.views[GAME_ID] = benWins({ goals: ['g-the-feast', 'g-charge'] });
    member('finished');
    renderRoom();
    const end = await endScreen();
    const goals = within(end).getByRole('region', { name: 'Goals in play' });
    expect(within(goals).getByText('The Feast', { selector: '.fl-card__title' })).toBeInTheDocument();
    expect(within(goals).getByText('Charge!', { selector: '.fl-card__title' })).toBeInTheDocument();
    expect(within(end).queryByRole('region', { name: 'Winning Goal' })).toBeNull();
  });

  it('a Goal that names a Creeper shows that Creeper with the winner cards, in the rise and on the End screen', async () => {
    const players = midView().players.map((p) => (p.id === 'ben' ? { ...p, inPlay: ['k-sword', 'c-dragon', 'c-taxes'] } : p));
    world.views[GAME_ID] = midView({ goals: ['g-slay-the-dragon'], players });
    member('playing');
    renderRoom();
    await screen.findByTestId('table');
    await waitFor(() => expect(sessionStore.getState().view).not.toBeNull());
    pushView(benWins({ goals: ['g-slay-the-dragon'], players }));
    const rise = screen.getByTestId('win-rise');
    expect(within(rise).getByText('Dragon', { selector: '.fl-card__title' })).toBeInTheDocument();
    expect(within(rise).queryByText('Taxes', { selector: '.fl-card__title' })).toBeNull();
    await waitFor(() => expect(screen.getByTestId('end')).toBeInTheDocument(), { timeout: 4000 });
    const end = screen.getByTestId('end');
    const heading = within(end).getByRole('heading', { name: "Ben's Keepers and Creepers" });
    expect(within(heading).getByText('Creepers')).toHaveStyle({ color: '#3B2347' });
    expect(within(heading).getByText('Keepers')).toHaveStyle({ color: '#3F6B3A' });
    const cards = within(end).getByRole('region', { name: "Ben's Keepers and Creepers" });
    expect(within(cards).getByText('Sword', { selector: '.fl-card__title' })).toBeInTheDocument();
    expect(within(cards).getByText('Dragon', { selector: '.fl-card__title' })).toBeInTheDocument();
    expect(within(cards).queryByText('Taxes', { selector: '.fl-card__title' })).toBeNull();
  });

  it('for not-enough-players says so at once with no winner and no rise', async () => {
    world.views[GAME_ID] = midView();
    member('playing');
    renderRoom();
    await screen.findByTestId('table');
    await waitFor(() => expect(sessionStore.getState().view).not.toBeNull());
    pushView(midView({ ended: 'not-enough-players', winner: null, version: 41 }));
    const end = screen.getByTestId('end');
    expect(within(end).getByRole('heading', { level: 1 })).toHaveTextContent('Not enough players left');
    expect(within(end).queryByRole('region', { name: 'Winning Goal' })).toBeNull();
    expect(screen.queryByTestId('win-rise')).toBeNull();
  });
});

describe('Rematch', () => {
  async function finishedAs(host: string, players = PLAYERS()) {
    world.room = roomRow({ status: 'finished', host_id: host });
    world.players = players;
    world.views[GAME_ID] = benWins();
    member('finished');
    renderRoom();
    return endScreen();
  }

  it('shows Rematch to the host and sends rematch with the room id', async () => {
    const end = await finishedAs('me');
    await userEvent.setup().click(within(end).getByRole('button', { name: 'Rematch' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('rematch', { roomId: ROOM_ID });
  });

  it('hides Rematch from a guest while the host is connected and says who it waits for', async () => {
    const end = await finishedAs('ben');
    expect(within(end).queryByRole('button', { name: 'Rematch' })).toBeNull();
    expect(end).toHaveTextContent('Waiting for the host to start a rematch');
  });

  it('shows Rematch to the server pick when the host has been gone over 45 seconds', async () => {
    const end = await finishedAs('cara', [playerRow('me', 'Ana', 0), playerRow('ben', 'Ben', 1, 5 * 60_000), playerRow('cara', 'Cara', 2, 60_000)]);
    // After Cara (seat 2) comes seat 0, me, the next connected seat.
    expect(within(end).getByRole('button', { name: 'Rematch' })).toBeInTheDocument();
  });

  it('keeps Rematch but disables it when fewer than 2 players are still in the room', async () => {
    world.room = roomRow({ status: 'finished', host_id: 'me' });
    world.players = [playerRow('me', 'Ana', 0), playerRow('ben', 'Ben', 1, 0, true), playerRow('cara', 'Cara', 2, 0, true)];
    world.views[GAME_ID] = midView({ ended: 'not-enough-players', winner: null, version: 41 });
    member('finished');
    renderRoom();
    const end = await endScreen();
    expect(within(end).getByRole('button', { name: 'Rematch' })).toBeDisabled();
    expect(end).toHaveTextContent('A rematch needs at least 2 players. Start a new room from Home.');
    expect(end).not.toHaveTextContent('Waiting for the host');
  });

  it('shows a refused rematch as a short sentence, never the raw code', async () => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'not-enough-players', status: 400 });
    const end = await finishedAs('me');
    const user = userEvent.setup();
    await user.click(within(end).getByRole('button', { name: 'Rematch' }));
    expect(await within(end).findByRole('alert')).toHaveTextContent('You need at least 2 players to start.');
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'TypeError: boom at line 3', status: 500 });
    await user.click(within(end).getByRole('button', { name: 'Rematch' }));
    await waitFor(() => expect(within(end).getByRole('alert')).toHaveTextContent('Something went wrong. Please try again.'));
    expect(end).not.toHaveTextContent('boom');
  });

  it('moves everyone back to the Table when the room switches to the new game', async () => {
    await finishedAs('ben');
    const next = midView({ version: 1, hand: ['k-bread'] });
    world.views['game-2'] = next;
    pushRoom(roomRow({ status: 'playing', host_id: 'ben', current_game_id: 'game-2' }));
    await waitFor(() => expect(screen.queryByTestId('end')).toBeNull());
    expect(screen.getByTestId('table')).toBeInTheDocument();
    expect(mocks.subscribeGame).toHaveBeenLastCalledWith('game-2');
    await waitFor(() => expect(sessionStore.getState().view?.version).toBe(1));
    expect(screen.queryByTestId('end')).toBeNull();
  });

  it('Leave on the End screen leaves at once with no confirm and goes Home', async () => {
    const end = await finishedAs('me');
    await userEvent.setup().click(within(end).getByRole('button', { name: 'Leave' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.callFunction).toHaveBeenCalledWith('leave-room', { roomId: ROOM_ID });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
    expect(sessionStore.getState().room).toBeNull();
  });
});

describe('Leave during a game', () => {
  async function playing() {
    world.views[GAME_ID] = midView();
    member('playing');
    renderRoom();
    await screen.findByTestId('table');
    await waitFor(() => expect(sessionStore.getState().view).not.toBeNull());
  }

  it('asks first in a labelled dialog, and Escape cancels without leaving', async () => {
    await playing();
    const user = userEvent.setup();
    const opener = screen.getByRole('button', { name: 'Leave game' });
    await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Leave the game?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent('You will be removed from this game');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.callFunction).not.toHaveBeenCalledWith('leave-room', expect.anything());
    expect(opener).toHaveFocus();
  });

  it('keeps Tab inside the dialog', async () => {
    await playing();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Leave game' }));
    const dialog = screen.getByRole('dialog');
    for (let i = 0; i < 5; i++) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await user.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it('Stay closes the dialog; Leave calls leave-room, clears the store and goes Home', async () => {
    await playing();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Leave game' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Leave game' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Leave' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('leave-room', { roomId: ROOM_ID });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
    expect(sessionStore.getState().room).toBeNull();
    expect(sessionStore.getState().view).toBeNull();
  });

  it('a prompt offers Leave game too, and the dialog opens above it and gives the focus back', async () => {
    const prompt = { id: 7, kind: 'choose-player', options: ['ben', 'cara'], min: 1, max: 1, targets: null, deadline: null };
    world.views[GAME_ID] = midView({ myPrompts: [prompt] as PlayerView['myPrompts'], hints: { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] } });
    member('playing');
    renderRoom();
    const promptBox = await screen.findByRole('dialog');
    const user = userEvent.setup();
    const inPrompt = within(promptBox).getByRole('button', { name: 'Leave game' });
    await user.click(inPrompt);
    const confirm = screen.getByRole('dialog', { name: 'Leave the game?' });
    expect(confirm).toContainElement(document.activeElement as HTMLElement);
    for (let i = 0; i < 3; i++) {
      await user.tab();
      expect(confirm).toContainElement(document.activeElement as HTMLElement);
    }
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Leave the game?' })).toBeNull();
    expect(inPrompt).toHaveFocus();
    await user.click(inPrompt);
    await user.click(within(screen.getByRole('dialog', { name: 'Leave the game?' })).getByRole('button', { name: 'Leave' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('leave-room', { roomId: ROOM_ID });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
  });

  it('the leaver never sees the End screen when the game ends from their own leave', async () => {
    world.players = [playerRow('me', 'Ana', 0), playerRow('ben', 'Ben', 1)];
    const two = midView().players.slice(0, 2);
    world.views[GAME_ID] = midView({ players: two });
    member('playing');
    let answer: (v: unknown) => void = () => {};
    mocks.callFunction.mockImplementation((name: string) =>
      name === 'leave-room' ? new Promise((r) => (answer = r)) : Promise.resolve({ ok: true, data: {} }),
    );
    renderRoom();
    await screen.findByTestId('table');
    await waitFor(() => expect(sessionStore.getState().view).not.toBeNull());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Leave game' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Leave' }));
    // My own view ends before leave-room answers.
    pushView(midView({ players: two, ended: 'not-enough-players', winner: null, version: 41 }));
    expect(screen.queryByTestId('end')).toBeNull();
    expect(screen.getByTestId('table')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Leave the game?' })).toBeInTheDocument();
    await act(async () => answer({ ok: true, data: { left: true } }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
    expect(screen.queryByRole('button', { name: 'Rematch' })).toBeNull();
  });

  it('a failed leave keeps the dialog open with the reason', async () => {
    await playing();
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'offline', status: 0 });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Leave game' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Leave' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Cannot reach the server. Check your connection.');
    expect(screen.getByTestId('where')).toHaveTextContent('/r/KNGHT');
  });
});

describe('Removed player', () => {
  const REMOVED = 'You were removed from this game after being away.';
  /** My view once the server has removed me: no hand, and my entry marked removed. */
  const removedView = (over: Partial<PlayerView> = {}) =>
    midView({
      hand: [],
      version: 30,
      players: midView().players.map((p) => (p.id === 'me' ? { ...p, removed: true, handCount: 0, inPlay: [] } : p)),
      hints: { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] },
      ...over,
    });
  const claims = () => mocks.callFunction.mock.calls.filter(([name]) => name === 'claim-timeout');

  it('removed mid-game shows the message with a way Home, and makes no claims', async () => {
    world.views[GAME_ID] = midView();
    member('playing');
    renderRoom();
    await screen.findByTestId('table');
    await waitFor(() => expect(sessionStore.getState().view).not.toBeNull());
    // The server removes me: my row gets left_at and my view marks me removed, with a turn deadline passed.
    const passed = mocks.now.value - 5000;
    act(() => {
      sessionStore.getState().upsertPlayer(playerRow('me', 'Ana', 0, 11 * 60_000, true));
    });
    pushView(removedView({ turn: { ...midView().turn, player: 'ben', deadline: passed } }));
    expect(screen.getByText(REMOVED)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(screen.queryByTestId('table')).toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(claims()).toEqual([]);
  });

  it('a removed view alone (my row not updated yet) also shows the message', async () => {
    world.views[GAME_ID] = midView();
    member('playing');
    renderRoom();
    await screen.findByTestId('table');
    await waitFor(() => expect(sessionStore.getState().view).not.toBeNull());
    pushView(removedView());
    expect(screen.getByText(REMOVED)).toBeInTheDocument();
    expect(screen.queryByTestId('table')).toBeNull();
  });

  it('removed and then a rematch shows the message, not "Dealing the cards..."', async () => {
    world.views[GAME_ID] = midView();
    member('playing');
    renderRoom();
    await screen.findByTestId('table');
    await waitFor(() => expect(sessionStore.getState().view).not.toBeNull());
    act(() => {
      sessionStore.getState().upsertPlayer(playerRow('me', 'Ana', 0, 11 * 60_000, true));
    });
    pushView(removedView());
    pushView(removedView({ ended: 'win', winner: 'ben', version: 31 }));
    pushRoom(roomRow({ status: 'finished' }));
    // The others start a new game; I have no player_views row in it.
    pushRoom(roomRow({ status: 'playing', current_game_id: 'game-2' }));
    expect(screen.getByText(REMOVED)).toBeInTheDocument();
    expect(screen.queryByText('Dealing the cards...')).toBeNull();
    expect(screen.queryByTestId('end')).toBeNull();
    expect(mocks.subscribeGame).not.toHaveBeenCalledWith('game-2');
  });

  it('after a reload shows the message instead of the Join form', async () => {
    world.players = [playerRow('me', 'Ana', 0, 11 * 60_000, true), playerRow('ben', 'Ben', 1), playerRow('cara', 'Cara', 2)];
    world.views[GAME_ID] = removedView();
    member('playing', true);
    renderRoom();
    expect(await screen.findByText(REMOVED)).toBeInTheDocument();
    expect(screen.queryByTestId('room-join')).toBeNull();
    expect(screen.queryByTestId('table')).toBeNull();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
  });

  it('after a reload into a rematch I am not in, shows the message too', async () => {
    world.room = roomRow({ current_game_id: 'game-2' });
    world.players = [playerRow('me', 'Ana', 0, 11 * 60_000, true), playerRow('ben', 'Ben', 1), playerRow('cara', 'Cara', 2)];
    member('playing', true);
    renderRoom();
    expect(await screen.findByText(REMOVED)).toBeInTheDocument();
    expect(screen.queryByText('Dealing the cards...')).toBeNull();
  });
});

describe('Closed room', () => {
  it('says the room is closed with a way Home when the room row goes away', async () => {
    world.views[GAME_ID] = midView();
    member('playing');
    renderRoom();
    await screen.findByTestId('table');
    pushRoom(null);
    expect(screen.getByText('This room is closed.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(screen.queryByText('Lighting the candles...')).toBeNull();
  });
});

describe('Connection banner', () => {
  it('shows offline with Retry when the room lookup cannot reach the server, and Retry looks again', async () => {
    mocks.findRoomByCode.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    renderRoom();
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Cannot reach the server. Check your connection.');
    // No join form for a room I may well be in.
    expect(screen.queryByTestId('room-join')).toBeNull();
    world.views[GAME_ID] = midView();
    member('playing');
    await userEvent.setup().click(within(banner).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('table')).toBeInTheDocument();
    expect(mocks.findRoomByCode).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(healthStore.getState().status).toBe('ok');
  });

  it('shows the asleep sentence when calls still fail more than 15 s after the first failure', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      render(
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>,
      );
      act(() => noteUnreachable());
      expect(screen.getByRole('alert')).toHaveTextContent('Cannot reach the server.');
      act(() => {
        vi.advanceTimersByTime(20_000);
      });
      // No new failure: still only offline.
      expect(screen.getByRole('alert')).toHaveTextContent('Cannot reach the server.');
      act(() => noteUnreachable());
      expect(screen.getByRole('alert')).toHaveTextContent('The server is asleep. Try again in a minute.');
      act(() => noteReachable());
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
