import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  callFunction: vi.fn(),
  findCurrentRoom: vi.fn(),
  findRoomByCode: vi.fn(),
  subscribeLobby: vi.fn(),
  startHeartbeat: vi.fn(),
  stopLobby: vi.fn(),
  stopBeat: vi.fn(),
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
  subscribeGame: () => () => {},
  reloadGame: () => Promise.resolve(),
}));
vi.mock('../../src/lib/heartbeat.ts', () => ({ startHeartbeat: mocks.startHeartbeat }));

import { AppRoutes } from '../../src/App.tsx';
import { sessionStore } from '../../src/state/session.ts';
import type { RoomDbRow, RoomPlayerDbRow } from '../../src/state/session.ts';

const ROOM_ID = 'room-1';
const NOW_ISO = (ms: number) => new Date(ms).toISOString();

function roomRow(over: Partial<RoomDbRow> = {}): RoomDbRow {
  return {
    id: ROOM_ID,
    code: 'KNGHT',
    host_id: 'me',
    status: 'lobby',
    settings: { turnTimerMs: null },
    current_game_id: null,
    created_at: NOW_ISO(0),
    ...over,
  };
}

function playerRow(userId: string, name: string, seat: number, ageMs = 0, left = false): RoomPlayerDbRow {
  return {
    room_id: ROOM_ID,
    user_id: userId,
    name,
    seat,
    last_seen: NOW_ISO(mocks.now.value - ageMs),
    left_at: left ? NOW_ISO(0) : null,
  };
}

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname}</div>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Makes the lobby subscription fill the store, as the realtime layer does after SUBSCRIBED. */
function seedOnSubscribe(room: RoomDbRow, players: RoomPlayerDbRow[]) {
  mocks.subscribeLobby.mockImplementation(() => {
    queueMicrotask(() => {
      const s = sessionStore.getState();
      s.setUser('me');
      s.applyRoom(room);
      s.applyPlayers(players);
      s.setOnline(['me']);
    });
    return mocks.stopLobby;
  });
}

function memberOfKnght() {
  const room = {
    roomId: ROOM_ID,
    code: 'KNGHT',
    status: 'lobby',
    hostId: 'me',
    currentGameId: null,
  };
  mocks.findCurrentRoom.mockResolvedValue(room);
  mocks.findRoomByCode.mockImplementation((code: string) => Promise.resolve(code === 'KNGHT' ? room : null));
}

beforeEach(() => {
  localStorage.clear();
  mocks.now.value = 1_000_000;
  mocks.callFunction.mockReset();
  mocks.findCurrentRoom.mockReset().mockResolvedValue(null);
  mocks.findRoomByCode.mockReset().mockResolvedValue(null);
  mocks.subscribeLobby.mockReset().mockReturnValue(mocks.stopLobby);
  mocks.startHeartbeat.mockReset().mockReturnValue(mocks.stopBeat);
  mocks.stopLobby.mockReset();
  mocks.stopBeat.mockReset();
  sessionStore.getState().reset();
});

afterEach(() => {
  cleanup();
});

describe('Home', () => {
  it('creates a room with the name and goes to its page', async () => {
    mocks.callFunction.mockResolvedValue({ ok: true, data: { roomId: ROOM_ID, code: 'KNGHT', seat: 0 } });
    const user = userEvent.setup();
    renderAt('/');
    await user.type(screen.getByLabelText('Your name'), 'Ben');
    await user.click(screen.getByRole('button', { name: 'Create room' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('create-room', { name: 'Ben' });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/r/KNGHT'));
  });

  it('joins with an upper-cased, letters-only, 5 character code', async () => {
    mocks.callFunction.mockResolvedValue({ ok: true, data: { roomId: ROOM_ID, seat: 1 } });
    const user = userEvent.setup();
    renderAt('/');
    await user.type(screen.getByLabelText('Your name'), 'Cara');
    const code = screen.getByLabelText('Room code');
    await user.type(code, 'kn1g-htz');
    expect(code).toHaveValue('KNGHT');
    await user.click(screen.getByRole('button', { name: 'Join room' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('join-room', { code: 'KNGHT', name: 'Cara' });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/r/KNGHT'));
  });

  it('cleans a pasted code instead of cutting it', async () => {
    const user = userEvent.setup();
    renderAt('/');
    const code = screen.getByLabelText('Room code');
    await user.click(code);
    await user.paste(' kn-ght ');
    expect(code).toHaveValue('KNGHT');
  });

  it('shows the server error for a failed join and stays on the page', async () => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'name-taken', status: 409 });
    const user = userEvent.setup();
    renderAt('/');
    await user.type(screen.getByLabelText('Your name'), 'Ben');
    await user.type(screen.getByLabelText('Room code'), 'KNGHT');
    await user.click(screen.getByRole('button', { name: 'Join room' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone in this room already has that name.');
    expect(screen.getByTestId('where')).toHaveTextContent('/');
    expect(screen.getByTestId('where').textContent).not.toContain('/r/');
  });

  it.each([
    ['room-full', 'This room is full.'],
    ['wrong-status', 'The game has already started or finished.'],
    ['not-found', 'That room could not be found. Check the code.'],
    ['too-many-rooms', 'You are already in 3 open rooms. Leave one first.'],
    ['bad-name', 'Please choose a name of 1 to 20 characters.'],
    ['offline', 'Cannot reach the server. Check your connection.'],
  ])('shows %s through errorMessage', async (code, text) => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: code, status: 400 });
    const user = userEvent.setup();
    renderAt('/');
    await user.type(screen.getByLabelText('Your name'), 'Ben');
    await user.click(screen.getByRole('button', { name: 'Create room' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  it('remembers the name in localStorage and fills it next time', async () => {
    const user = userEvent.setup();
    const first = renderAt('/');
    await user.type(screen.getByLabelText('Your name'), 'Ben');
    expect(localStorage.getItem('floww.name')).toBe('Ben');
    first.unmount();
    renderAt('/');
    expect(screen.getByLabelText('Your name')).toHaveValue('Ben');
  });

  it('limits the name to 20 characters', () => {
    renderAt('/');
    expect(screen.getByLabelText('Your name')).toHaveAttribute('maxlength', '20');
  });

  it('does not call the server with an empty name', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await user.click(screen.getByRole('button', { name: 'Create room' }));
    expect(mocks.callFunction).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Please choose a name of 1 to 20 characters.');
  });

  it('offers a way back into a room I am already in', async () => {
    memberOfKnght();
    renderAt('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: /KNGHT/ }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/r/KNGHT'));
  });
});

describe('Room page', () => {
  it('shows the name field and Join for a room I am not in', async () => {
    mocks.callFunction.mockResolvedValue({ ok: true, data: { roomId: ROOM_ID, seat: 1 } });
    seedOnSubscribe(roomRow({ host_id: 'other' }), [playerRow('other', 'Ana', 0), playerRow('me', 'Ben', 1)]);
    const user = userEvent.setup();
    renderAt('/r/knght');
    await user.type(await screen.findByLabelText('Your name'), 'Ben');
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('join-room', { code: 'KNGHT', name: 'Ben' });
    expect(await screen.findByTestId('lobby')).toBeInTheDocument();
    expect(mocks.subscribeLobby).toHaveBeenCalledWith(ROOM_ID);
    expect(mocks.startHeartbeat).toHaveBeenCalledWith(ROOM_ID);
  });

  it('shows the lobby of an older room when I am in a newer one too', async () => {
    mocks.findCurrentRoom.mockResolvedValue({
      roomId: 'room-new',
      code: 'NEWER',
      status: 'lobby',
      hostId: 'me',
      currentGameId: null,
    });
    mocks.findRoomByCode.mockImplementation((code: string) =>
      Promise.resolve(
        code === 'OLDER'
          ? { roomId: ROOM_ID, code: 'OLDER', status: 'lobby', hostId: 'a', currentGameId: null }
          : null,
      ),
    );
    seedOnSubscribe(roomRow({ code: 'OLDER', host_id: 'a' }), [playerRow('a', 'Ana', 0), playerRow('me', 'Ben', 1)]);
    renderAt('/r/OLDER');
    expect(await screen.findByTestId('lobby')).toHaveTextContent('OLDER');
    expect(screen.queryByTestId('room-join')).not.toBeInTheDocument();
    expect(mocks.findRoomByCode).toHaveBeenCalledWith('OLDER');
    expect(mocks.subscribeLobby).toHaveBeenCalledWith(ROOM_ID);
  });

  it('shows a join error and keeps the form', async () => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'room-full', status: 409 });
    const user = userEvent.setup();
    renderAt('/r/KNGHT');
    await user.type(await screen.findByLabelText('Your name'), 'Ben');
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This room is full.');
    expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument();
  });

  it('shows the lobby for a room I am already in, with heartbeat and subscription', async () => {
    memberOfKnght();
    seedOnSubscribe(roomRow(), [playerRow('me', 'Ben', 0)]);
    renderAt('/r/KNGHT');
    expect(await screen.findByTestId('lobby')).toHaveTextContent('KNGHT');
    expect(mocks.callFunction).not.toHaveBeenCalled();
    expect(mocks.startHeartbeat).toHaveBeenCalledWith(ROOM_ID);
  });

  it('stops the heartbeat and the subscription when the page closes', async () => {
    memberOfKnght();
    seedOnSubscribe(roomRow(), [playerRow('me', 'Ben', 0)]);
    const view = renderAt('/r/KNGHT');
    await screen.findByTestId('lobby');
    view.unmount();
    expect(mocks.stopBeat).toHaveBeenCalled();
    expect(mocks.stopLobby).toHaveBeenCalled();
  });

  it('a playing room switches screens', async () => {
    memberOfKnght();
    seedOnSubscribe(roomRow(), [playerRow('me', 'Ben', 0), playerRow('x', 'Ana', 1)]);
    renderAt('/r/KNGHT');
    expect(await screen.findByTestId('lobby')).toBeInTheDocument();
    act(() => {
      sessionStore.getState().applyRoom(roomRow({ status: 'playing', current_game_id: 'g1' }));
    });
    expect(await screen.findByTestId('table')).toHaveTextContent('KNGHT');
    expect(screen.queryByTestId('lobby')).not.toBeInTheDocument();
  });
});

describe('Lobby', () => {
  async function openLobby(room: RoomDbRow, players: RoomPlayerDbRow[]) {
    memberOfKnght();
    seedOnSubscribe(room, players);
    renderAt('/r/KNGHT');
    return screen.findByTestId('lobby');
  }

  it('lists players in seat order with host crown and online dots', async () => {
    const lobby = await openLobby(roomRow(), [
      playerRow('c', 'Cara', 2),
      playerRow('me', 'Ben', 0),
      playerRow('a', 'Ana', 1),
    ]);
    const items = within(lobby).getAllByRole('listitem') as [HTMLElement, HTMLElement, HTMLElement];
    expect(items.map((li) => li.getAttribute('data-name'))).toEqual(['Ben', 'Ana', 'Cara']);
    expect(within(items[0]).getByLabelText('Host')).toBeInTheDocument();
    expect(within(items[1]).queryByLabelText('Host')).not.toBeInTheDocument();
    expect(within(items[0]).getByText('Online')).toHaveClass('fl-dot', 'fl-on');
    expect(within(items[1]).getByText('Offline')).toHaveClass('fl-dot');
    expect(within(items[1]).getByText('Offline')).not.toHaveClass('fl-on');
    expect(screen.getByRole('heading', { level: 1, name: 'Waiting room' })).toBeInTheDocument();
  });

  it('updates live when the store changes', async () => {
    const lobby = await openLobby(roomRow(), [playerRow('me', 'Ben', 0)]);
    act(() => sessionStore.getState().upsertPlayer(playerRow('a', 'Ana', 1)));
    expect(within(lobby).getAllByRole('listitem')).toHaveLength(2);
    act(() => sessionStore.getState().removePlayer('a'));
    expect(within(lobby).getAllByRole('listitem')).toHaveLength(1);
  });

  it('has no Remove button in the lobby', async () => {
    await openLobby(roomRow(), [playerRow('me', 'Ben', 0), playerRow('a', 'Ana', 1)]);
    expect(screen.queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument();
  });

  it('shows Start to the host only', async () => {
    await openLobby(roomRow({ host_id: 'me' }), [playerRow('me', 'Ben', 0), playerRow('a', 'Ana', 1)]);
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
  });

  it('hides Start from a guest while the host is connected', async () => {
    await openLobby(roomRow({ host_id: 'a' }), [playerRow('a', 'Ana', 0), playerRow('me', 'Ben', 1)]);
    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Turn timer' })).not.toBeInTheDocument();
  });

  it('shows Start to the next connected seat when the host has been gone over 45 seconds', async () => {
    await openLobby(roomRow({ host_id: 'a' }), [
      playerRow('a', 'Ana', 0, 46_000),
      playerRow('me', 'Ben', 1),
      playerRow('c', 'Cara', 2),
    ]);
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
  });

  it('hides Start from a seat that is not the pick', async () => {
    await openLobby(roomRow({ host_id: 'a' }), [
      playerRow('a', 'Ana', 0, 46_000),
      playerRow('b', 'Bo', 1),
      playerRow('me', 'Ben', 2),
    ]);
    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
  });

  it('sends the timer choice with start-game', async () => {
    mocks.callFunction.mockResolvedValue({ ok: true, data: { gameId: 'g1', version: 1 } });
    await openLobby(roomRow(), [playerRow('me', 'Ben', 0), playerRow('a', 'Ana', 1)]);
    const user = userEvent.setup();
    const timer = screen.getByRole('radiogroup', { name: 'Turn timer' });
    expect(within(timer).getByRole('radio', { name: 'Off' })).toBeChecked();
    await user.click(within(timer).getByRole('radio', { name: '120 s' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('start-game', { roomId: ROOM_ID, turnTimerMs: 120000, creepers: true });
  });

  it('sends null for Off and starts from the room setting', async () => {
    mocks.callFunction.mockResolvedValue({ ok: true, data: { gameId: 'g1', version: 1 } });
    await openLobby(roomRow({ settings: { turnTimerMs: 60000 } }), [
      playerRow('me', 'Ben', 0),
      playerRow('a', 'Ana', 1),
    ]);
    const user = userEvent.setup();
    const timer = screen.getByRole('radiogroup', { name: 'Turn timer' });
    expect(within(timer).getByRole('radio', { name: '60 s' })).toBeChecked();
    await user.click(within(timer).getByRole('radio', { name: 'Off' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('start-game', { roomId: ROOM_ID, turnTimerMs: null, creepers: true });
  });

  it('sends Creepers off with start-game, and the others see the choice', async () => {
    mocks.callFunction.mockResolvedValue({ ok: true, data: { gameId: 'g1', version: 1 } });
    await openLobby(roomRow(), [playerRow('me', 'Ben', 0), playerRow('a', 'Ana', 1)]);
    const user = userEvent.setup();
    const creepers = screen.getByRole('radiogroup', { name: 'Creepers' });
    expect(within(creepers).getByRole('radio', { name: 'On' })).toBeChecked();
    await user.click(within(creepers).getByRole('radio', { name: 'Off' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('start-game', { roomId: ROOM_ID, turnTimerMs: null, creepers: false });
  });

  it('tells a guest whether Creepers are on', async () => {
    await openLobby(roomRow({ host_id: 'a', settings: { turnTimerMs: null, creepers: false } }), [
      playerRow('a', 'Ana', 0),
      playerRow('me', 'Ben', 1),
    ]);
    expect(screen.getByText(/Creepers: Off\./)).toBeInTheDocument();
  });

  it('shows a start error', async () => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'not-enough-players', status: 400 });
    await openLobby(roomRow(), [playerRow('me', 'Ben', 0)]);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You need at least 2 players to start.');
  });

  it('copies the room link', async () => {
    // userEvent.setup() installs its own clipboard, so spy on it afterwards.
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    await openLobby(roomRow(), [playerRow('me', 'Ben', 0)]);
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/r/KNGHT`);
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
  });

  it('leaves the room and goes home', async () => {
    mocks.callFunction.mockResolvedValue({ ok: true, data: { left: true } });
    await openLobby(roomRow(), [playerRow('me', 'Ben', 0)]);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Leave' }));
    expect(mocks.callFunction).toHaveBeenCalledWith('leave-room', { roomId: ROOM_ID });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/'));
    expect(screen.getByTestId('where').textContent).not.toContain('/r/');
  });

  it('stays in the lobby and shows the error when leaving fails', async () => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'offline', status: 0 });
    await openLobby(roomRow(), [playerRow('me', 'Ben', 0)]);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Leave' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the server.');
    expect(screen.getByTestId('lobby')).toBeInTheDocument();
  });
});
