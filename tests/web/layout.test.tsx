// Responsive layout and accessibility checks that jsdom can make: the layout class from a matchMedia mock,
// the collapsible strips and the log button, the portrait notice, the one live region, focus handling and
// the small fixes carried from earlier reviews. Overlap and size checks need a real browser; they live in
// tests/layout (Playwright against a production build).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  callFunction: vi.fn(),
  subscribeGame: vi.fn(),
  reloadGame: vi.fn(),
  findCurrentRoom: vi.fn(),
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
  findCurrentRoom: mocks.findCurrentRoom,
  findRoomByCode: () => Promise.resolve(null),
  subscribeLobby: () => () => {},
}));

import { AppRoutes } from '../../src/App.tsx';
import { Card } from '../../src/cards/Card.tsx';
import { Table } from '../../src/screens/Table.tsx';
import { sessionStore, type LogLine } from '../../src/state/session.ts';
import { typeTextColor, typeWordColor } from '../../src/theme.ts';
import type { PlayerView, PromptView } from '../../supabase/functions/_shared/rules/types.ts';
import { BIG_LOG, GAME_ID, MID_LOG, ROOM_ID, bigView, midView } from './tableFixtures.ts';

/** A matchMedia that answers min-width, max-width and orientation queries for the given window size. */
function mockScreen(width: number, height: number) {
  const test = (query: string) =>
    query.split(/\s+and\s+/).every((part) => {
      const m = /\((min|max)-width:\s*(\d+)px\)/.exec(part);
      if (m) return m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]);
      const o = /\(orientation:\s*(portrait|landscape)\)/.exec(part);
      if (o) return o[1] === 'portrait' ? height >= width : width > height;
      return false;
    });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: test(query),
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

function seed(view: PlayerView, log: LogLine[] = MID_LOG) {
  const s = sessionStore.getState();
  s.reset();
  s.setUser('me');
  s.applyRoom({
    id: ROOM_ID, code: 'KNGHT', host_id: 'me', status: 'playing', settings: { turnTimerMs: null },
    current_game_id: GAME_ID, created_at: new Date(0).toISOString(),
  });
  s.setGame(GAME_ID);
  s.applyView({ game_id: GAME_ID, user_id: 'me', view, version: view.version });
  sessionStore.setState({ log });
}

function update(view: PlayerView) {
  act(() => {
    sessionStore.getState().applyView({ game_id: GAME_ID, user_id: 'me', view, version: view.version });
  });
}

const table = () => screen.getByTestId('table');
const none = { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] };
const bensTurn = (over: Partial<PlayerView> = {}) => midView({ turn: { ...midView().turn, player: 'ben' }, hints: none, ...over });
const live = () => screen.getByTestId('announcer');
/** Every line in the live region, oldest first. */
const lines = () => [...live().children].map((c) => c.textContent);
const newest = () => lines()[lines().length - 1];

beforeEach(() => {
  mocks.callFunction.mockReset().mockImplementation((_name: string, body: { expectedVersion: number }) =>
    Promise.resolve({ ok: true, data: { version: body.expectedVersion } }),
  );
  mocks.subscribeGame.mockReset().mockReturnValue(() => {});
  mocks.reloadGame.mockReset().mockResolvedValue(undefined);
  mocks.findCurrentRoom.mockReset().mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  sessionStore.getState().reset();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe('Layout classes', () => {
  it.each([
    [1920, 1080, 'desktop'],
    [1280, 800, 'desktop'],
    [1024, 768, 'tablet'],
    [768, 1024, 'tablet'],
    [700, 390, 'phone'],
    [390, 844, 'phone'],
  ])('%i x %i is %s', (w, h, layout) => {
    mockScreen(w, h);
    seed(midView());
    render(<Table />);
    expect(table()).toHaveAttribute('data-layout', layout);
  });

  it('uses the desktop layout when matchMedia is missing', () => {
    seed(midView());
    render(<Table />);
    expect(table()).toHaveAttribute('data-layout', 'desktop');
  });

  it('a large game marks the hand and the New Rules for compressing and scrolling', () => {
    mockScreen(1280, 800);
    seed(bigView(), BIG_LOG);
    render(<Table />);
    expect(screen.getByRole('region', { name: 'Your hand' })).toHaveAttribute('data-many', 'true');
    const rules = within(screen.getByRole('region', { name: 'New Rules' })).getByTestId('rules-cards');
    expect(rules).toHaveClass('fl-area__cards--scroll');
    expect(within(screen.getByRole('region', { name: 'Other players' })).getAllByRole('group')).toHaveLength(5);
  });
});

describe('Tablet strips', () => {
  beforeEach(() => mockScreen(1024, 768));

  it('opponents sit in a strip that collapses to names and counts', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    const toggle = screen.getByRole('button', { name: 'Other players' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const others = screen.getByRole('region', { name: 'Other players' });
    expect(within(others).getByRole('button', { name: 'Torch, Keeper' })).toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(others).queryByRole('button', { name: 'Torch, Keeper' })).toBeNull();
    expect(within(others).getByRole('group', { name: /Ben, 3 cards/ })).toBeInTheDocument();
  });

  it('the log is a strip that shows the newest line until it is opened', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    const log = screen.getByRole('log', { name: 'Game log' });
    expect(log).toHaveTextContent('Ana drew 2 cards');
    expect(log).not.toHaveTextContent('Ben played Pillage');
    const toggle = screen.getByRole('button', { name: 'Tavern talk' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(log).toHaveTextContent('Ben played Pillage');
  });
});

describe('Phone layout', () => {
  beforeEach(() => mockScreen(700, 390));

  it('keeps the log behind a button, which opens it and Escape closes it', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    expect(screen.queryByRole('log', { name: 'Game log' })).toBeNull();
    const button = screen.getByRole('button', { name: 'Log' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const log = screen.getByRole('log', { name: 'Game log' });
    expect(log).toHaveTextContent('Ben played Pillage');
    expect(log).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('log', { name: 'Game log' })).toBeNull();
    expect(button).toHaveFocus();
  });

  it('closes the log panel on a click outside it, without moving the focus', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    const button = screen.getByRole('button', { name: 'Log' });
    await user.click(button);
    expect(screen.getByRole('log', { name: 'Game log' })).toBeInTheDocument();
    const endTurn = screen.getByRole('button', { name: 'End turn' });
    await user.click(screen.getByRole('region', { name: 'Turn' }));
    expect(screen.queryByRole('log', { name: 'Game log' })).toBeNull();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).not.toHaveFocus();
    expect(endTurn).toBeInTheDocument();
  });

  it('closes the log panel when the focus moves out of it', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    await user.click(screen.getByRole('button', { name: 'Log' }));
    expect(screen.getByRole('log', { name: 'Game log' })).toHaveFocus();
    await user.tab();
    expect(screen.queryByRole('log', { name: 'Game log' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Other players' })).toHaveFocus();
  });

  it('keeps the tablet log strip and the phone log panel apart when the layout changes', async () => {
    mockScreen(1024, 768);
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    await user.click(screen.getByRole('button', { name: 'Tavern talk' }));
    const toggle = screen.getByRole('button', { name: 'Tavern talk' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    mockScreen(700, 390);
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(table()).toHaveAttribute('data-layout', 'phone');
    expect(screen.getByRole('button', { name: 'Log' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('log', { name: 'Game log' })).toBeNull();
    expect(toggle).not.toBeInTheDocument();
    // Opening the panel on the phone and going back to the tablet layout leaves the strip as it was.
    await user.click(screen.getByRole('button', { name: 'Log' }));
    mockScreen(1024, 768);
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(screen.getByRole('button', { name: 'Tavern talk' })).toHaveAttribute('aria-expanded', 'true');
    mockScreen(700, 390);
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(screen.getByRole('button', { name: 'Log' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('starts with the opponents strip collapsed', () => {
    seed(midView());
    render(<Table />);
    expect(screen.getByRole('button', { name: 'Other players' })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Portrait notice', () => {
  const renderApp = () =>
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );

  it('asks to turn a portrait phone sideways at the table and leaves the table on the page', () => {
    mockScreen(390, 844);
    seed(midView());
    render(<Table />);
    expect(screen.getByTestId('rotate-notice')).toHaveTextContent('Turn your phone sideways');
    expect(screen.getByRole('region', { name: 'Your hand' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Floww' })).toBeVisible();
  });

  it('closes when asked and stays closed for the visit', async () => {
    mockScreen(390, 844);
    seed(midView());
    const { unmount } = render(<Table />);
    await userEvent.setup().click(within(screen.getByTestId('rotate-notice')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('rotate-notice')).toBeNull();
    unmount();
    render(<Table />);
    expect(screen.queryByTestId('rotate-notice')).toBeNull();
    sessionStorage.clear();
  });

  it('does not show the notice on Home, which works upright', () => {
    mockScreen(390, 844);
    renderApp();
    expect(screen.getByTestId('home')).toBeInTheDocument();
    expect(screen.queryByTestId('rotate-notice')).toBeNull();
  });

  it.each([[700, 390], [1280, 800], [768, 1024]])('shows no notice at the table at %i x %i', (w, h) => {
    mockScreen(w, h);
    seed(midView());
    render(<Table />);
    expect(screen.queryByTestId('rotate-notice')).toBeNull();
  });
});

describe('Live region', () => {
  it('is the only live region of the table that says what happens, and it starts empty', () => {
    seed(midView());
    render(<Table />);
    expect(live()).toHaveAttribute('aria-live', 'polite');
    expect(lines()).toEqual([]);
    expect(document.querySelectorAll('.fl-sr-only[aria-live]')).toHaveLength(1);
    // The log itself is not live, or every line would be read twice.
    expect(screen.getByRole('log', { name: 'Game log' })).toHaveAttribute('aria-live', 'off');
  });

  it('says "Your turn" when my turn starts', () => {
    seed(bensTurn());
    render(<Table />);
    update(midView({ version: 18 }));
    expect(lines()).toEqual(['Your turn']);
  });

  it('keeps "Your turn" when the draw line comes in the same moment', () => {
    seed(bensTurn());
    render(<Table />);
    act(() => {
      sessionStore.getState().applyView({ game_id: GAME_ID, user_id: 'me', view: midView({ version: 18 }), version: 18 });
      sessionStore.setState({ log: [...MID_LOG, { seq: 6, text: "Ana's turn.", private: false }, { seq: 7, text: 'Ana drew 2 cards: Map, Quill.', private: true }] });
    });
    expect(lines()).toEqual(['Your turn', 'Ana drew 2 cards: Map, Quill.']);
  });

  it('keeps an Action announcement when its effect line follows', () => {
    const base = bensTurn();
    seed(base);
    render(<Table />);
    update(bensTurn({ resolving: ['a-pillage'], version: base.version + 1 }));
    act(() => sessionStore.setState({ log: [...MID_LOG, { seq: 6, text: 'Ben played Pillage.', private: false }, { seq: 7, text: 'Ben took Goose from Cara.', private: false }] }));
    expect(lines()).toEqual(['Ben plays an Action: Pillage', 'Ben took Goose from Cara.']);
  });

  it('keeps only the last three announcements', () => {
    seed(bensTurn());
    render(<Table />);
    for (let i = 6; i < 11; i++) act(() => sessionStore.setState({ log: [{ seq: i, text: `Line ${i}.`, private: false }] }));
    expect(lines()).toEqual(['Line 8.', 'Line 9.', 'Line 10.']);
  });

  it('reads the newest log line, but not my own turn line or an Action play the overlay already announces', () => {
    seed(bensTurn());
    render(<Table />);
    act(() => sessionStore.setState({ log: [...MID_LOG, { seq: 6, text: 'Cara played Bread.', private: false }] }));
    expect(newest()).toBe('Cara played Bread.');
    act(() => sessionStore.setState({ log: [...MID_LOG, { seq: 6, text: 'Cara played Bread.', private: false }, { seq: 7, text: 'Ben took Bread from Cara.', private: false }, { seq: 8, text: 'Cara played Goose.', private: false }] }));
    expect(lines()).toEqual(['Cara played Bread.', 'Cara played Goose.']);
    act(() => sessionStore.setState({ log: [{ seq: 9, text: "Ana's turn.", private: false }] }));
    act(() => sessionStore.setState({ log: [{ seq: 10, text: 'Ben played Fair Trade.', private: false }] }));
    expect(lines()).toEqual(['Cara played Bread.', 'Cara played Goose.']);
  });

  it('reads the win from the log line, and the win sequence has no live region of its own', () => {
    seed(bensTurn());
    render(<Table />);
    update(bensTurn({ winner: 'ben', ended: 'win', version: 30 }));
    act(() => sessionStore.setState({ log: [...MID_LOG, { seq: 6, text: 'Ben wins!', private: false }] }));
    expect(newest()).toBe('Ben wins!');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('announces a played Action in the same region', () => {
    const base = bensTurn();
    seed(base);
    render(<Table />);
    update(bensTurn({ resolving: ['a-pillage'], version: base.version + 1 }));
    expect(newest()).toBe('Ben plays an Action: Pillage');
  });

  it('marks the table while the Action overlay is up, so the waiting banner can move without :has()', () => {
    const base = bensTurn();
    seed(base);
    render(<Table />);
    expect(table()).not.toHaveClass('fl-table--action');
    update(bensTurn({ resolving: ['a-pillage'], waitingOn: ['ben'], version: base.version + 1 }));
    expect(table()).toHaveClass('fl-table--action');
  });
});

describe('Focus', () => {
  const prompt = (over: Partial<PromptView>): PromptView => ({ id: 7, kind: 'choose-player', options: ['ben', 'cara'], min: 1, max: 1, targets: null, deadline: null, ...over });

  it('the prompt keeps Tab inside and gives the focus back when it closes', async () => {
    seed(midView({ hints: none }));
    const user = userEvent.setup();
    render(<Table />);
    const leave = screen.getByRole('button', { name: 'Leave game' });
    leave.focus();
    update(midView({ hints: none, myPrompts: [prompt({})], version: 18 }));
    const dialog = screen.getByRole('dialog', { name: 'Choose a player' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 8; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    update(midView({ hints: none, version: 19 }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(leave).toHaveFocus();
  });

  it('a card zoom puts the focus on Close, not on Play', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    await user.click(within(screen.getByRole('region', { name: 'Your hand' })).getByRole('button', { name: /Lute/ }));
    const zoom = screen.getByRole('dialog', { name: 'Lute' });
    expect(within(zoom).getByRole('button', { name: 'Close' })).toHaveFocus();
    expect(within(zoom).getByRole('button', { name: 'Play Lute' })).toBeInTheDocument();
  });

  it('every control on the table is a real button or has a tab stop', () => {
    seed(bigView(), BIG_LOG);
    render(<Table />);
    for (const el of table().querySelectorAll<HTMLElement>('[role="button"], [onclick]')) {
      expect(el.tagName === 'BUTTON' || el.tabIndex >= 0).toBe(true);
    }
  });
});

describe('Carried fixes', () => {
  it('a Keeper zoom does not repeat its face text below the card', () => {
    render(<Card id="k-lute" size="large" />);
    expect(document.querySelector('.fl-card__rules')).toBeNull();
  });

  it('a New Rule zoom still shows the full rules below the card', () => {
    render(<Card id="r-muster-two" size="large" />);
    expect(document.querySelector('.fl-card__rules')).toHaveTextContent('Replaces any other Muster rule');
  });

  it('Creeper words on parchment use a purple that is clearly not the ink', () => {
    expect(typeWordColor('creeper').toLowerCase()).not.toBe('#3b2347');
    expect(typeWordColor('rule')).toBe(typeTextColor('rule'));
    expect(typeWordColor('keeper')).toBe(typeTextColor('keeper'));
  });

  it('a Creeper word on a card face uses the word color', () => {
    render(<Card id="a-holy-water" size="hand" />);
    const word = [...document.querySelectorAll<HTMLElement>('.fl-card__word')].find((w) => w.textContent === 'Creeper')!;
    const hex = typeWordColor('creeper').toLowerCase();
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');
    expect(word.style.color).toBe(`rgb(${rgb})`);
  });

  it('Enter in the Home name field creates a room', async () => {
    mocks.callFunction.mockResolvedValue({ ok: true, data: { roomId: ROOM_ID, code: 'KNGHT', seat: 0 } });
    localStorage.clear();
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await user.type(screen.getByLabelText('Your name'), 'Ben{Enter}');
    await waitFor(() => expect(mocks.callFunction).toHaveBeenCalledWith('create-room', { name: 'Ben' }));
  });

  it('Enter in the Home name field joins when a full room code is typed', async () => {
    mocks.callFunction.mockResolvedValue({ ok: true, data: { roomId: ROOM_ID } });
    localStorage.clear();
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    await user.type(screen.getByLabelText('Room code'), 'knght');
    await user.type(screen.getByLabelText('Your name'), 'Ben{Enter}');
    await waitFor(() => expect(mocks.callFunction).toHaveBeenCalledWith('join-room', { code: 'KNGHT', name: 'Ben' }));
  });

  it('a given card in assign-cards keeps full opacity and its pill sits below the card', async () => {
    seed(midView({ hints: none, myPrompts: [{ id: 7, kind: 'assign-cards', options: ['k-bread', 'k-torch'], min: 2, max: 2, targets: ['me', 'ben'], deadline: null }], version: 18 }));
    const user = userEvent.setup();
    render(<Table />);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Bread/ }));
    await user.click(within(dialog).getByRole('button', { name: /^Ben, no card yet/ }));
    const given = within(dialog).getByRole('button', { name: /^Bread, Keeper, to Ben/ });
    const pill = given.parentElement!.querySelector('.fl-prompt__to');
    expect(pill).not.toBeNull();
    // The pill is beside the button, not inside it over the card face.
    expect(given.contains(pill)).toBe(false);
  });
});
