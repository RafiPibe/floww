// Prompts, the waiting banner, the timers and player removal on the game table. Every answer goes through the
// table's own send path, so these tests read the move that play-move receives.
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

import { Table } from '../../src/screens/Table.tsx';
import { resetClaimedDeadlines } from '../../src/table/Timer.tsx';
import { REMOVE_AFTER_MS } from '../../src/table/Opponents.tsx';
import { sessionStore } from '../../src/state/session.ts';
import { errorMessage } from '../../src/lib/api.ts';
import type { PlayerView, PromptView } from '../../supabase/functions/_shared/rules/types.ts';
import { GAME_ID, MID_LOG, ROOM_ID, midView } from './tableFixtures.ts';

const T0 = Date.parse('2026-11-29T12:00:00Z');
const MIN = 60_000;

function prompt(over: Partial<PromptView>): PromptView {
  return { id: 7, kind: 'choose-cards', options: [], min: 1, max: 1, targets: null, deadline: null, ...over };
}

/** A mid-game view where I owe the given prompt, so the hints are empty. */
function withPrompt(p: PromptView, over: Partial<PlayerView> = {}): PlayerView {
  return midView({ myPrompts: [p], hints: { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] }, ...over });
}

function seed(view: PlayerView, opts: { status?: 'playing' | 'finished'; lastSeen?: Record<string, number> } = {}) {
  const s = sessionStore.getState();
  s.reset();
  s.setUser('me');
  s.applyRoom({
    id: ROOM_ID, code: 'KNGHT', host_id: 'me', status: opts.status ?? 'playing', settings: { turnTimerMs: 60000 },
    current_game_id: GAME_ID, created_at: new Date(0).toISOString(),
  });
  const seen = { me: Date.now(), ben: Date.now(), cara: Date.now(), ...opts.lastSeen };
  s.applyPlayers(
    (['me', 'ben', 'cara'] as const).map((id, seat) => ({
      room_id: ROOM_ID, user_id: id, name: id, seat, last_seen: new Date(seen[id]).toISOString(), left_at: null,
    })),
  );
  s.setOnline(['me', 'ben', 'cara']);
  s.setGame(GAME_ID);
  s.applyView({ game_id: GAME_ID, user_id: 'me', view, version: view.version });
  sessionStore.setState({ log: MID_LOG });
}

function update(view: PlayerView) {
  act(() => {
    sessionStore.getState().applyView({ game_id: GAME_ID, user_id: 'me', view, version: view.version });
  });
}

const dialog = () => screen.getByRole('dialog');
const confirm = () => within(dialog()).getByRole('button', { name: 'Confirm' });
const option = (name: RegExp | string) => within(dialog()).getByRole('button', { name });

/** The answer moves play-move received. */
function answers() {
  return mocks.callFunction.mock.calls
    .filter(([name]) => name === 'play-move')
    .map(([, body]) => (body as { move: unknown }).move);
}
const calls = (fn: string) => mocks.callFunction.mock.calls.filter(([name]) => name === fn);

beforeEach(() => {
  mocks.callFunction.mockReset().mockImplementation((_name: string, body: { expectedVersion?: number }) =>
    Promise.resolve({ ok: true, data: { version: body.expectedVersion ?? 0 } }),
  );
  mocks.subscribeGame.mockReset().mockReturnValue(mocks.stopGame);
  mocks.stopGame.mockReset();
  mocks.reloadGame.mockReset().mockResolvedValue(undefined);
  resetClaimedDeadlines();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  sessionStore.getState().reset();
});

describe('PromptModal: one test per prompt kind, each checking the shape of the sent choice', () => {
  it('choose-player: one player id; Confirm waits for a pick', async () => {
    seed(withPrompt(prompt({ kind: 'choose-player', options: ['ben', 'cara'] })));
    const user = userEvent.setup();
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Choose a player');
    expect(confirm()).toBeDisabled();
    await user.click(option(/^Ben/));
    expect(option(/^Ben/)).toHaveAttribute('aria-pressed', 'true');
    // A second pick replaces the first when only one is allowed.
    await user.click(option(/^Cara/));
    expect(option(/^Ben/)).toHaveAttribute('aria-pressed', 'false');
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: ['cara'] }]);
  });

  it('choose-cards with min = max = 2: exactly two card ids, in the order picked', async () => {
    seed(withPrompt(prompt({ kind: 'choose-cards', options: ['k-bread', 'k-lute', 'k-torch'], min: 2, max: 2 })));
    const user = userEvent.setup();
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Choose 2 cards');
    await user.click(option(/^Lute, Keeper/));
    expect(confirm()).toBeDisabled();
    await user.click(option(/^Bread, Keeper/));
    expect(confirm()).toBeEnabled();
    // A third card cannot be added once the maximum is reached.
    await user.click(option(/^Torch, Keeper/));
    expect(option(/^Torch, Keeper/)).toHaveAttribute('aria-pressed', 'false');
    // Taking one back frees a place.
    await user.click(option(/^Lute, Keeper/));
    expect(confirm()).toBeDisabled();
    await user.click(option(/^Torch, Keeper/));
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: ['k-bread', 'k-torch'] }]);
  });

  it('choose-cards with min 0: an empty choice is allowed', async () => {
    seed(withPrompt(prompt({ kind: 'choose-cards', options: ['g-the-feast', 'g-charge'], min: 0, max: 2 })));
    const user = userEvent.setup();
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Choose up to 2 cards');
    expect(confirm()).toBeEnabled();
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: [] }]);
  });

  it("choose-direction: ['left'] or ['right']", async () => {
    seed(withPrompt(prompt({ kind: 'choose-direction', options: ['left', 'right'] })));
    const user = userEvent.setup();
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Choose a direction');
    expect(confirm()).toBeDisabled();
    await user.click(option('Right'));
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: ['right'] }]);
  });

  it('assign-cards: tap a card then a player; one card per target, in target order', async () => {
    seed(withPrompt(prompt({ kind: 'assign-cards', options: ['k-bread', 'k-lute', 'k-torch'], min: 3, max: 3, targets: ['me', 'ben', 'cara'] })));
    const user = userEvent.setup();
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Give each player a card');
    expect(option(/^You, no card yet/)).toBeInTheDocument();
    await user.click(option(/^Torch, Keeper/));
    expect(option(/^Torch, Keeper/)).toHaveAttribute('aria-pressed', 'true');
    await user.click(option(/^Ben, no card yet/));
    expect(option(/^Ben, gets Torch/)).toBeInTheDocument();
    await user.click(option(/^Bread, Keeper/));
    await user.click(option(/^You,/));
    expect(confirm()).toBeDisabled();
    // Moving a card that is already given takes it from its old place.
    await user.click(option(/^Bread, Keeper/));
    await user.click(option(/^Cara,/));
    expect(option(/^You, no card yet/)).toBeInTheDocument();
    expect(confirm()).toBeDisabled();
    await user.click(option(/^Lute, Keeper/));
    await user.click(option(/^You,/));
    expect(confirm()).toBeEnabled();
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: ['k-lute', 'k-torch', 'k-bread'] }]);
  });

  it('assign-cards: a target listed twice gets two slots, and tapping a filled slot empties it', async () => {
    seed(withPrompt(prompt({ kind: 'assign-cards', options: ['k-bread', 'k-lute', 'k-torch'], min: 3, max: 3, targets: ['me', 'ben', 'me'] })));
    const user = userEvent.setup();
    render(<Table />);
    const yours = within(dialog()).getAllByRole('button', { name: /^You, / });
    expect(yours).toHaveLength(2);
    await user.click(option(/^Bread, Keeper/));
    await user.click(yours[1]!);
    await user.click(option(/^Lute, Keeper/));
    await user.click(yours[0]!);
    await user.click(option(/^Torch, Keeper/));
    await user.click(option(/^Ben,/));
    expect(confirm()).toBeEnabled();
    await user.click(option(/^Ben, gets Torch/));
    expect(option(/^Ben, no card yet/)).toBeInTheDocument();
    expect(confirm()).toBeDisabled();
    await user.click(option(/^Torch, Keeper/));
    await user.click(option(/^Ben,/));
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: ['k-lute', 'k-torch', 'k-bread'] }]);
  });

  it('discard-to-limit: exactly the excess number of card ids, and names the Hand limit', async () => {
    const view = withPrompt(prompt({ kind: 'discard-to-limit', options: ['k-bread', 'a-fair-trade', 'k-lute'], min: 2, max: 2 }));
    seed({ ...view, hand: ['k-bread', 'a-fair-trade', 'k-lute'], limits: { hand: 1, keeper: null } });
    const user = userEvent.setup();
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Discard 2 cards');
    expect(dialog()).toHaveTextContent('You are over the Hand limit of 1.');
    await user.click(option(/^Bread, Keeper/));
    expect(confirm()).toBeDisabled();
    await user.click(option(/^Fair Trade, Action/));
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: ['k-bread', 'a-fair-trade'] }]);
  });

  it('discard-to-limit on Keepers names the Keeper limit with the word in its type color', () => {
    seed(withPrompt(prompt({ kind: 'discard-to-limit', options: ['k-ale'], min: 1, max: 1 }), { limits: { hand: null, keeper: 1 } }));
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Discard 1 card');
    expect(dialog()).toHaveTextContent('You are over the Keeper limit of 1.');
    const word = within(dialog()).getByText('Keeper', { selector: '[data-type]' });
    expect(word).toHaveAttribute('data-type', 'keeper');
  });

  it('choose-goal-to-keep: one Goal id', async () => {
    seed(withPrompt(prompt({ kind: 'choose-goal-to-keep', options: ['g-the-feast', 'g-charge'] }), { goals: ['g-the-feast', 'g-charge'] }));
    const user = userEvent.setup();
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Choose the Goal to keep');
    await user.click(option(/^Charge!, Goal/));
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: ['g-charge'] }]);
  });

  it('Double Quest replace: names the old Goal to discard and the new Goal coming in', async () => {
    const rules = [...midView().rules, 'r-double-quest'];
    seed(
      withPrompt(prompt({ kind: 'choose-cards', options: ['g-the-feast', 'g-charge'] }), {
        rules, goals: ['g-the-feast', 'g-charge'], resolving: ['g-hatching-fire'],
      }),
    );
    const user = userEvent.setup();
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Choose the old Goal to discard');
    expect(dialog()).toHaveAccessibleDescription(/Hatching Fire/);
    const goal = within(dialog()).getByText('Hatching Fire', { selector: '[data-type]' });
    expect(goal).toHaveAttribute('data-type', 'goal');
    // The new Goal is not an Action asking, so no eyebrow names it.
    expect(dialog().querySelector('.fl-prompt__from')).toBeNull();
    await user.click(option(/^Charge!, Goal/));
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: ['g-charge'] }]);
  });

  it('a choose-cards prompt from an Action keeps the plain heading and names the Action', () => {
    seed(withPrompt(prompt({ kind: 'choose-cards', options: ['g-the-feast'] }), { resolving: ['a-pillage'] }));
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Choose a card');
    expect(dialog().querySelector('.fl-prompt__from')).toHaveTextContent('Pillage');
  });

  it('plague-discard: one card id from in front of me', async () => {
    seed(withPrompt(prompt({ kind: 'plague-discard', options: ['k-ale'] })));
    const user = userEvent.setup();
    render(<Table />);
    expect(dialog()).toHaveAccessibleName('Discard a card for the Plague');
    await user.click(option(/^Ale, Keeper/));
    await user.click(confirm());
    expect(answers()).toEqual([{ type: 'answer', promptId: 7, choice: ['k-ale'] }]);
  });
});

describe('PromptModal as a dialog', () => {
  it('is a labelled modal dialog that takes the focus and keeps it while open', async () => {
    seed(withPrompt(prompt({ kind: 'choose-player', options: ['ben', 'cara'] })));
    const user = userEvent.setup();
    render(<Table />);
    const d = dialog();
    expect(d).toHaveAttribute('aria-modal', 'true');
    expect(d.contains(document.activeElement)).toBe(true);
    // Tab and Shift+Tab never leave the dialog.
    for (let i = 0; i < 6; i += 1) {
      await user.tab();
      expect(d.contains(document.activeElement)).toBe(true);
    }
    for (let i = 0; i < 6; i += 1) {
      await user.tab({ shift: true });
      expect(d.contains(document.activeElement)).toBe(true);
    }
  });

  it('Escape does not close it, because an answer is needed', async () => {
    seed(withPrompt(prompt({ kind: 'choose-player', options: ['ben', 'cara'] })));
    const user = userEvent.setup();
    render(<Table />);
    await user.keyboard('{Escape}');
    expect(dialog()).toBeInTheDocument();
  });

  it('a card option can be opened large, and closing the zoom returns to the prompt', async () => {
    seed(withPrompt(prompt({ kind: 'choose-cards', options: ['k-bread', 'k-lute'] })));
    const user = userEvent.setup();
    render(<Table />);
    const read = within(dialog()).getByRole('button', { name: 'Read Lute' });
    await user.click(read);
    const zoom = screen.getByRole('dialog', { name: 'Lute' });
    expect(zoom).toHaveTextContent('Knows four songs');
    // The zoom keeps Tab while it is open.
    await user.tab();
    expect(zoom.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Lute' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Choose a card' })).toBeInTheDocument();
    expect(read).toHaveFocus();
  });

  it('Confirm is disabled while the answer is in flight, and the prompt closes when the view drops it', async () => {
    let resolve!: (v: unknown) => void;
    mocks.callFunction.mockImplementation(() => new Promise((r) => { resolve = r; }));
    const view = withPrompt(prompt({ kind: 'choose-player', options: ['ben', 'cara'] }));
    seed(view);
    const user = userEvent.setup();
    render(<Table />);
    await user.click(option(/^Ben/));
    await user.click(confirm());
    expect(confirm()).toBeDisabled();
    await user.click(confirm());
    expect(answers()).toHaveLength(1);
    await act(async () => resolve({ ok: true, data: { version: 18 } }));
    update(midView({ version: 18 }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows a server error as the notice and keeps the prompt open', async () => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'invalid-choice', status: 400 });
    seed(withPrompt(prompt({ kind: 'choose-player', options: ['ben', 'cara'] })));
    const user = userEvent.setup();
    render(<Table />);
    await user.click(option(/^Ben/));
    await user.click(confirm());
    expect(await screen.findByText(errorMessage('invalid-choice'))).toBeInTheDocument();
    expect(dialog()).toBeInTheDocument();
    expect(confirm()).toBeEnabled();
  });

  it('a new prompt starts with nothing chosen', async () => {
    seed(withPrompt(prompt({ id: 7, kind: 'choose-player', options: ['ben', 'cara'] })));
    const user = userEvent.setup();
    render(<Table />);
    await user.click(option(/^Ben/));
    update(withPrompt(prompt({ id: 8, kind: 'choose-player', options: ['ben', 'cara'] }), { version: 18 }));
    expect(option(/^Ben/)).toHaveAttribute('aria-pressed', 'false');
    expect(confirm()).toBeDisabled();
  });
});

describe('WaitingBanner', () => {
  it('names the players the game waits on, not me', () => {
    seed(midView({ waitingOn: ['ben'] }));
    render(<Table />);
    expect(screen.getByText('Waiting for Ben to choose...')).toBeInTheDocument();
  });

  it('joins several names in plain English and leaves me out', () => {
    seed(withPrompt(prompt({ kind: 'choose-player', options: ['ben'] }), { waitingOn: ['ben', 'me', 'cara'] }));
    render(<Table />);
    expect(screen.getByText('Waiting for Ben and Cara to choose...')).toBeInTheDocument();
  });

  it('three names use commas and "and"', () => {
    const base = midView();
    seed(midView({
      players: [...base.players, { id: 'dan', name: 'Dan', handCount: 2, inPlay: [], removed: false }],
      waitingOn: ['ben', 'cara', 'dan'],
    }));
    render(<Table />);
    expect(screen.getByText('Waiting for Ben, Cara and Dan to choose...')).toBeInTheDocument();
  });

  it('is not shown when the game waits only on me or on nobody', () => {
    seed(midView({ waitingOn: ['me'] }));
    render(<Table />);
    expect(screen.queryByText(/Waiting for/)).toBeNull();
  });
});

describe('Timers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });

  it('counts down the turn from view.turn.deadline', () => {
    seed(midView({ turn: { ...midView().turn, deadline: T0 + 42_000 } }));
    render(<Table />);
    const timer = screen.getByRole('timer', { name: 'Turn timer' });
    expect(timer).toHaveTextContent('0:42');
    act(() => vi.advanceTimersByTime(2000));
    expect(timer).toHaveTextContent('0:40');
    act(() => vi.advanceTimersByTime(60_000));
    expect(timer).toHaveTextContent('0:00');
  });

  it('shows Paused with the frozen time left', () => {
    seed(midView({ turn: { ...midView().turn, deadline: null, pausedRemainingMs: 65_000 } }));
    render(<Table />);
    const timer = screen.getByRole('timer', { name: 'Turn timer' });
    expect(timer).toHaveTextContent('Paused');
    expect(timer).toHaveTextContent('1:05');
    act(() => vi.advanceTimersByTime(10_000));
    expect(timer).toHaveTextContent('1:05');
    expect(calls('claim-timeout')).toHaveLength(0);
  });

  it('shows no timer when the turn timer is off', () => {
    seed(midView());
    render(<Table />);
    expect(screen.queryByRole('timer', { name: 'Turn timer' })).toBeNull();
  });

  it('counts down my prompt from its own deadline', () => {
    seed(withPrompt(prompt({ kind: 'choose-player', options: ['ben'], deadline: T0 + 30_000 })));
    render(<Table />);
    const t = within(dialog()).getByRole('timer');
    expect(t).toHaveTextContent('0:30');
    act(() => vi.advanceTimersByTime(5000));
    expect(t).toHaveTextContent('0:25');
  });

  it('an expired turn deadline makes exactly one claim-timeout, after 1 s of grace', async () => {
    seed(midView({ turn: { ...midView().turn, deadline: T0 + 3000 } }));
    render(<Table />);
    await act(async () => vi.advanceTimersByTime(3900));
    expect(calls('claim-timeout')).toHaveLength(0);
    await act(async () => vi.advanceTimersByTime(600));
    expect(calls('claim-timeout')).toEqual([['claim-timeout', { roomId: ROOM_ID }]]);
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(calls('claim-timeout')).toHaveLength(1);
  });

  it('claims again for a new deadline value, not for the same one after a remount', async () => {
    seed(midView({ turn: { ...midView().turn, deadline: T0 - 5000 } }));
    const { unmount } = render(<Table />);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(calls('claim-timeout')).toHaveLength(1);
    unmount();
    render(<Table />);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(calls('claim-timeout')).toHaveLength(1);
    update(midView({ version: 18, turn: { ...midView().turn, deadline: T0 - 4000 } }));
    await act(async () => vi.advanceTimersByTime(1000));
    expect(calls('claim-timeout')).toHaveLength(2);
  });

  it('an expired prompt deadline also claims once', async () => {
    seed(withPrompt(prompt({ kind: 'choose-player', options: ['ben'], deadline: T0 + 1000 })));
    render(<Table />);
    await act(async () => vi.advanceTimersByTime(5000));
    expect(calls('claim-timeout')).toHaveLength(1);
  });

  it('too-early is ignored silently; other errors become the notice', async () => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'too-early', status: 400 });
    seed(midView({ turn: { ...midView().turn, deadline: T0 - 5000 } }));
    render(<Table />);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(calls('claim-timeout')).toHaveLength(1);
    expect(sessionStore.getState().notice).toBeNull();

    mocks.callFunction.mockResolvedValue({ ok: false, error: 'server-error', status: 500 });
    update(midView({ version: 18, turn: { ...midView().turn, deadline: T0 - 3000 } }));
    await act(async () => vi.advanceTimersByTime(1000));
    expect(calls('claim-timeout')).toHaveLength(2);
    expect(screen.getByText(errorMessage('server-error'))).toBeInTheDocument();
  });

  it('makes no claim once the game is over', async () => {
    seed(midView({ ended: 'win', winner: 'ben', turn: { ...midView().turn, deadline: T0 - 5000 } }));
    render(<Table />);
    await act(async () => vi.advanceTimersByTime(3000));
    expect(calls('claim-timeout')).toHaveLength(0);
  });

  it('stops ticking on unmount', () => {
    seed(midView({ turn: { ...midView().turn, deadline: T0 + 42_000 } }));
    const { unmount } = render(<Table />);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('Remove button', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(T0);
  });

  const ben = () => within(screen.getByRole('region', { name: 'Other players' })).getByRole('group', { name: /Ben/ });

  it('appears only once a player has been silent for more than 10 minutes', () => {
    seed(midView(), { lastSeen: { ben: T0 - 9 * MIN } });
    render(<Table />);
    expect(within(ben()).queryByRole('button', { name: /Remove/ })).toBeNull();
    act(() => vi.advanceTimersByTime(MIN + 1000));
    expect(within(ben()).getByRole('button', { name: 'Remove Ben from the game' })).toBeInTheDocument();
    expect(REMOVE_AFTER_MS).toBe(10 * MIN);
  });

  it('a fresh heartbeat hides it again', () => {
    seed(midView(), { lastSeen: { ben: T0 - 11 * MIN } });
    render(<Table />);
    expect(within(ben()).getByRole('button', { name: /Remove/ })).toBeInTheDocument();
    act(() => {
      sessionStore.getState().upsertPlayer({ room_id: ROOM_ID, user_id: 'ben', name: 'Ben', seat: 1, last_seen: new Date(T0).toISOString(), left_at: null });
    });
    expect(within(ben()).queryByRole('button', { name: /Remove/ })).toBeNull();
  });

  const removeDialog = () => screen.getByRole('dialog', { name: 'Remove Ben from this game?' });

  it('asks first; Cancel keeps the player and sends nothing', async () => {
    seed(midView(), { lastSeen: { ben: T0 - 11 * MIN } });
    render(<Table />);
    const opener = within(ben()).getByRole('button', { name: /Remove/ });
    fireEvent.click(opener);
    expect(removeDialog()).toHaveAttribute('aria-modal', 'true');
    expect(removeDialog()).toHaveAccessibleDescription('Their hand and cards in play are discarded.');
    fireEvent.click(within(removeDialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => {});
    expect(calls('remove-player')).toEqual([]);
  });

  it('sends remove-player with the room and the target once confirmed', async () => {
    seed(midView(), { lastSeen: { ben: T0 - 11 * MIN } });
    render(<Table />);
    fireEvent.click(within(ben()).getByRole('button', { name: /Remove/ }));
    expect(calls('remove-player')).toEqual([]);
    fireEvent.click(within(removeDialog()).getByRole('button', { name: 'Remove' }));
    await act(async () => {});
    expect(calls('remove-player')).toEqual([['remove-player', { roomId: ROOM_ID, target: 'ben' }]]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('not-gone shows its message', async () => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'not-gone', status: 400 });
    seed(midView(), { lastSeen: { ben: T0 - 11 * MIN } });
    render(<Table />);
    fireEvent.click(within(ben()).getByRole('button', { name: /Remove/ }));
    fireEvent.click(within(removeDialog()).getByRole('button', { name: 'Remove' }));
    await act(async () => {});
    expect(screen.getByText(errorMessage('not-gone'))).toBeInTheDocument();
  });

  it('is not offered for a removed player, after the game, or outside a running game', () => {
    const base = midView();
    const removed = base.players.map((p) => (p.id === 'ben' ? { ...p, removed: true } : p));
    seed(midView({ players: removed }), { lastSeen: { ben: T0 - 30 * MIN } });
    const { unmount } = render(<Table />);
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    unmount();

    seed(midView({ ended: 'win', winner: 'cara' }), { lastSeen: { ben: T0 - 30 * MIN } });
    const second = render(<Table />);
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    second.unmount();

    seed(midView(), { status: 'finished', lastSeen: { ben: T0 - 30 * MIN } });
    render(<Table />);
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });
});

describe('Fix round 1', () => {
  it('a prompt that arrives while a card zoom is open leaves the focus in the zoom until it closes', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    // A card on the table, so the zoom has no Play button that the new view could take away.
    await user.click(screen.getByRole('button', { name: 'Torch, Keeper' }));
    const zoom = screen.getByRole('dialog', { name: 'Torch' });
    expect(zoom.contains(document.activeElement)).toBe(true);
    update(withPrompt(prompt({ kind: 'choose-player', options: ['ben', 'cara'] }), { version: 18 }));
    const promptDialog = screen.getByRole('dialog', { name: 'Choose a player' });
    expect(zoom.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Torch' })).toBeNull();
    expect(promptDialog.contains(document.activeElement)).toBe(true);
  });

  it('a zoom from my hand keeps the focus on Close when a new view takes its Play button away', async () => {
    seed(midView());
    const user = userEvent.setup();
    render(<Table />);
    await user.click(within(screen.getByRole('region', { name: 'Your hand' })).getByRole('button', { name: /Lute/ }));
    const zoom = screen.getByRole('dialog', { name: 'Lute' });
    // The zoom opens on Close; the player moves to Play before the new view takes it away.
    expect(within(zoom).getByRole('button', { name: 'Close' })).toHaveFocus();
    within(zoom).getByRole('button', { name: 'Play Lute' }).focus();
    update(withPrompt(prompt({ kind: 'choose-player', options: ['ben', 'cara'] }), { version: 18 }));
    expect(within(zoom).getByRole('button', { name: 'Close' })).toHaveFocus();
  });

  it('after answering, the focus goes to the hand when the element it came from is gone', async () => {
    seed(withPrompt(prompt({ kind: 'choose-player', options: ['ben', 'cara'] })));
    const user = userEvent.setup();
    render(<Table />);
    await user.click(option(/^Ben/));
    await user.click(confirm());
    update(midView({ version: 18 }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: 'Your hand' })).toHaveFocus();
  });

  it('after answering, the focus goes back to the element it came from when that is still there', async () => {
    const none = { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] };
    seed(midView({ hints: none }));
    const user = userEvent.setup();
    render(<Table />);
    const lute = within(screen.getByRole('region', { name: 'Your hand' })).getByRole('button', { name: /Lute/ });
    lute.focus();
    update(withPrompt(prompt({ kind: 'choose-player', options: ['ben', 'cara'] }), { version: 18 }));
    await user.click(option(/^Ben/));
    await user.click(confirm());
    update(midView({ version: 19, hints: none }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Your hand' })).getByRole('button', { name: /Lute/ })).toHaveFocus();
  });
});

describe('Fix round 1: claims', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });

  it("claims another player's passed prompt deadline from view.waitingDeadline", async () => {
    seed(midView({ waitingOn: ['ben'], waitingDeadline: T0 + 2000, turn: { ...midView().turn, deadline: null, pausedRemainingMs: 30_000 } }));
    render(<Table />);
    await act(async () => vi.advanceTimersByTime(2900));
    expect(calls('claim-timeout')).toHaveLength(0);
    await act(async () => vi.advanceTimersByTime(500));
    expect(calls('claim-timeout')).toEqual([['claim-timeout', { roomId: ROOM_ID }]]);
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(calls('claim-timeout')).toHaveLength(1);
  });

  it('retries a failed claim (offline, server-error, stale-version) no more than once every 2 s', async () => {
    const results = [
      { ok: false, error: 'offline', status: 0 },
      { ok: false, error: 'server-error', status: 500 },
      { ok: false, error: 'stale-version', status: 409 },
      { ok: true, data: { version: 18 } },
    ];
    mocks.callFunction.mockImplementation(() => Promise.resolve(results.shift() ?? { ok: true, data: { version: 18 } }));
    seed(midView({ turn: { ...midView().turn, deadline: T0 - 5000 } }));
    render(<Table />);
    await act(async () => vi.advanceTimersByTime(500));
    expect(calls('claim-timeout')).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(1250));
    expect(calls('claim-timeout')).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(calls('claim-timeout')).toHaveLength(2);
    await act(async () => vi.advanceTimersByTime(2000));
    expect(calls('claim-timeout')).toHaveLength(3);
    await act(async () => vi.advanceTimersByTime(2000));
    expect(calls('claim-timeout')).toHaveLength(4);
    // Once the server took it, the deadline is done.
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(calls('claim-timeout')).toHaveLength(4);
  });

  it('does not retry after too-early or another error', async () => {
    mocks.callFunction.mockResolvedValue({ ok: false, error: 'not-a-member', status: 400 });
    seed(midView({ turn: { ...midView().turn, deadline: T0 - 5000 } }));
    render(<Table />);
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(calls('claim-timeout')).toHaveLength(1);
    expect(screen.getByText(errorMessage('not-a-member'))).toBeInTheDocument();
  });
});

