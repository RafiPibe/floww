import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { Table } from '../../src/screens/Table.tsx';
import { sessionStore } from '../../src/state/session.ts';
import { ACTION_HOLD_MS, nextShown } from '../../src/table/ActionOverlay.tsx';
import { isLiveStep, MAX_LIVE_STEP } from '../../src/table/liveStep.ts';
import { TURN_BANNER_MS, turnBannerFor } from '../../src/table/TurnBanner.tsx';
import { Card } from '../../src/cards/Card.tsx';
import { cardMotion, overlayMotion } from '../../src/table/motion.tsx';
import * as sound from '../../src/sound/sound.ts';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { GAME_ID, MID_LOG, ROOM_ID, midView } from './tableFixtures.ts';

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

function update(view: PlayerView) {
  act(() => {
    sessionStore.getState().applyView({ game_id: GAME_ID, user_id: 'me', view, version: view.version });
  });
}

const noHints = { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] } as PlayerView['hints'];
const bensTurn = (over: Partial<PlayerView> = {}) => {
  const base = midView();
  return midView({ turn: { ...base.turn, player: 'ben' }, hints: noHints, ...over });
};

/** A stand-in for the Web Audio API that records every tone it is asked to play. */
class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state = 'running';
  currentTime = 0;
  destination = {};
  freqs: number[] = [];
  constructor() {
    FakeAudioContext.instances.push(this);
  }
  createOscillator() {
    const freqs = this.freqs;
    return {
      type: 'sine',
      frequency: {
        setValueAtTime: (f: number) => { freqs.push(f); },
        exponentialRampToValueAtTime: () => {},
        linearRampToValueAtTime: () => {},
      },
      connect: (n: unknown) => n,
      start: () => {},
      stop: () => {},
    };
  }
  createGain() {
    return {
      gain: { value: 1, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {}, linearRampToValueAtTime: () => {} },
      connect: (n: unknown) => n,
    };
  }
  resume() {
    return Promise.resolve();
  }
}

/** The tones played so far, as the first frequency of each sound. */
const firstNotes = () => FakeAudioContext.instances.flatMap((c) => c.freqs);
const played = (name: sound.SoundName) => firstNotes().includes(sound.SOUNDS[name][0]!.f);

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

beforeEach(() => {
  mocks.callFunction.mockReset().mockImplementation((_name: string, body: { expectedVersion: number }) =>
    Promise.resolve({ ok: true, data: { version: body.expectedVersion } }),
  );
  mocks.subscribeGame.mockReset().mockReturnValue(mocks.stopGame);
  mocks.stopGame.mockReset();
  mocks.reloadGame.mockReset().mockResolvedValue(undefined);
  localStorage.clear();
  FakeAudioContext.instances = [];
  (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
  sound.resetSoundForTests();
});

afterEach(() => {
  cleanup();
  sessionStore.getState().reset();
  delete (globalThis as { AudioContext?: unknown }).AudioContext;
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe('Action overlay', () => {
  it('shows the resolving Action large with the turn player name, then leaves after it is done', async () => {
    seed(bensTurn({ resolving: ['a-fair-trade'] }));
    render(<Table />);
    const overlay = screen.getByTestId('action-overlay');
    expect(overlay).toHaveTextContent('Ben plays an Action');
    expect(within(screen.getByTestId('action-main')).getByText('Fair Trade')).toBeInTheDocument();

    // The Action is done and in the discard pile: the overlay stays briefly, then goes.
    const base = bensTurn();
    update(bensTurn({ resolving: [], discard: [...base.discard, 'a-fair-trade'], version: base.version + 1 }));
    expect(screen.getByTestId('action-overlay')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('action-overlay')).toBeNull(), { timeout: ACTION_HOLD_MS + 2000 });
  });

  it('stays while the Action is still resolving', async () => {
    seed(bensTurn({ resolving: ['a-fair-trade'] }));
    render(<Table />);
    await new Promise((r) => setTimeout(r, ACTION_HOLD_MS + 200));
    expect(screen.getByTestId('action-overlay')).toBeInTheDocument();
  });

  it('shows the newest Action large and earlier ones small behind it', () => {
    seed(bensTurn({ resolving: ['a-pillage', 'a-fair-trade'] }));
    render(<Table />);
    expect(within(screen.getByTestId('action-main')).getByText('Fair Trade')).toBeInTheDocument();
    const behind = screen.getAllByTestId('action-behind');
    expect(behind).toHaveLength(1);
    expect(within(behind[0]!).getByText('Pillage')).toBeInTheDocument();
  });

  it('shows an Action that resolved at once, from a play that went straight to the discard pile', () => {
    const before = midView();
    seed(before);
    render(<Table />);
    expect(screen.queryByTestId('action-overlay')).toBeNull();
    update(midView({
      hand: before.hand.filter((id) => id !== 'a-fair-trade'),
      discard: [...before.discard, 'a-fair-trade'],
      turn: { ...before.turn, plays: 1 },
      version: before.version + 1,
    }));
    expect(screen.getByTestId('action-overlay')).toHaveTextContent('Ana plays an Action');
    expect(within(screen.getByTestId('action-main')).getByText('Fair Trade')).toBeInTheDocument();
  });

  it('does not show for an Action discarded without being played', () => {
    const before = midView();
    seed(before);
    render(<Table />);
    update(midView({
      hand: before.hand.filter((id) => id !== 'a-fair-trade'),
      discard: [...before.discard, 'a-fair-trade'],
      version: before.version + 1,
    }));
    expect(screen.queryByTestId('action-overlay')).toBeNull();
  });

  it('never takes input and sits below prompts, the waiting banner, the notice and the zoom', () => {
    const css = readFileSync('src/table/table.css', 'utf8');
    const z = (sel: string) => {
      const m = new RegExp(`\\${sel} \\{[^}]*?z-index: (\\d+)`).exec(css);
      return Number(m?.[1]);
    };
    const overlay = z('.fl-action');
    expect(overlay).toBeGreaterThan(0);
    expect(overlay).toBeLessThan(z('.fl-waiting-region'));
    expect(overlay).toBeLessThan(z('.fl-prompt'));
    expect(overlay).toBeLessThan(z('.fl-notice'));
    expect(overlay).toBeLessThan(z('.fl-zoom'));
    expect(/\.fl-action \{[^}]*pointer-events: none/.exec(css)).not.toBeNull();

    // A hand card can still be played while the overlay is up.
    seed(midView({ resolving: ['a-pillage'] }));
    render(<Table />);
    expect(screen.getByTestId('action-overlay')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('region', { name: 'Your hand' })).getByRole('button', { name: /Bread/ }));
    expect(mocks.callFunction).not.toHaveBeenCalled(); // A click opens the zoom; Enter plays.
  });

  it('is gone when the game ends', () => {
    seed(bensTurn({ resolving: ['a-fair-trade'] }));
    render(<Table />);
    update(bensTurn({ resolving: [], winner: 'ben', ended: 'win', version: 30 }));
    expect(screen.queryByTestId('action-overlay')).toBeNull();
  });
});

describe('Nested Actions', () => {
  const bells = () => firstNotes().filter((f) => f === sound.SOUNDS.action[0]!.f).length;
  // The newest line in the table's live region.
  const live = () => document.querySelector('.fl-sr-only[aria-live]')?.lastElementChild?.textContent ?? '';

  it('rings and announces once per new Action, not when a nested one finishes, and the finished one leaves', async () => {
    sound.unlockAudio();
    const base = bensTurn();
    seed(base);
    render(<Table />);
    update(bensTurn({ resolving: ['a-pillage'], version: base.version + 1 }));
    expect(bells()).toBe(1);
    expect(live()).toBe('Ben plays an Action: Pillage');
    update(bensTurn({ resolving: ['a-pillage', 'a-fair-trade'], version: base.version + 2 }));
    expect(bells()).toBe(2);
    expect(live()).toBe('Ben plays an Action: Fair Trade');

    // Fair Trade is done; Pillage is still resolving.
    update(bensTurn({ resolving: ['a-pillage'], discard: [...base.discard, 'a-fair-trade'], version: base.version + 3 }));
    expect(bells()).toBe(2);
    expect(live()).toBe('Ben plays an Action: Fair Trade');
    await waitFor(() => {
      const mains = screen.getAllByTestId('action-main');
      expect(mains).toHaveLength(1);
      expect(within(mains[0]!).getByText('Pillage')).toBeInTheDocument();
    }, { timeout: 2000 });
    expect(screen.queryAllByTestId('action-behind')).toHaveLength(0);
  });

  it('keeps the open time, bell and announcement when the list shrinks', () => {
    const base = bensTurn();
    const two = bensTurn({ resolving: ['a-pillage', 'a-fair-trade'], version: base.version + 1 });
    const opened = nextShown(base, two, null, 1000)!;
    const one = bensTurn({ resolving: ['a-pillage'], version: base.version + 2 });
    const after = nextShown(two, one, opened, 9000)!;
    expect(after.cards).toEqual(['a-pillage']);
    expect(after.openedAt).toBe(1000);
    expect(after.ringKey).toBe(opened.ringKey);
    expect(after.announce).toBe(opened.announce);
    // A new Action on top is a new ring.
    const again = nextShown(one, bensTurn({ resolving: ['a-pillage', 'a-lucky-find'], version: base.version + 3 }), after, 9500)!;
    expect(again.ringKey).not.toBe(opened.ringKey);
    expect(again.openedAt).toBe(9500);
  });

  it('does not ring for an Action already resolving when the table opens', async () => {
    sound.unlockAudio();
    seed(bensTurn({ resolving: ['a-fair-trade'] }));
    render(<Table />);
    expect(screen.getByTestId('action-overlay')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(bells()).toBe(0);
  });
});

describe('Double Quest Goal waiting in resolving', () => {
  const bells = () => firstNotes().filter((f) => f === sound.SOUNDS.action[0]!.f).length;
  const quest = (over: Partial<PlayerView> = {}) =>
    bensTurn({ rules: [...midView().rules, 'r-double-quest'], goals: ['g-the-feast', 'g-charge'], ...over });

  it('is not shown as an Action: no overlay, no bell, no announcement', async () => {
    sound.unlockAudio();
    const base = quest();
    seed(base);
    render(<Table />);
    update(quest({ resolving: ['g-hatching-fire'], turn: { ...base.turn, plays: 1 }, version: base.version + 1 }));
    expect(screen.queryByTestId('action-overlay')).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(bells()).toBe(0);
    expect(screen.getByTestId('announcer')).not.toHaveTextContent('plays an Action');
    // The old Goal is discarded and the new one takes its place: still no overlay.
    update(quest({ goals: ['g-charge', 'g-hatching-fire'], discard: [...base.discard, 'g-the-feast'], turn: { ...base.turn, plays: 1 }, version: base.version + 2 }));
    expect(screen.queryByTestId('action-overlay')).toBeNull();
    expect(bells()).toBe(0);
  });

  it('nextShown leaves the Goal out and shows only the Actions in resolving', () => {
    const base = quest();
    expect(nextShown(base, quest({ resolving: ['g-hatching-fire'], version: base.version + 1 }), null, 0)).toBeNull();
    const shown = nextShown(base, quest({ resolving: ['a-pillage', 'g-hatching-fire'], version: base.version + 1 }), null, 0)!;
    expect(shown.cards).toEqual(['a-pillage']);
    expect(shown.announce).toBe('Ben plays an Action: Pillage');
  });
});

describe('Reduced motion', () => {
  it('uses movement by default', () => {
    mockReducedMotion(false);
    seed(bensTurn({ resolving: ['a-fair-trade'] }));
    render(<Table />);
    expect(screen.getByTestId('action-main')).toHaveAttribute('data-motion', 'move');
    const hand = screen.getByRole('region', { name: 'Your hand' });
    expect(hand.querySelector('[data-card-id="k-bread"]')).toHaveAttribute('data-motion', 'move');
  });

  it('fades only, with no movement, when the player asks for reduced motion', () => {
    mockReducedMotion(true);
    seed(bensTurn({ resolving: ['a-fair-trade'] }));
    render(<Table />);
    expect(screen.getByTestId('action-main')).toHaveAttribute('data-motion', 'fade');
    const hand = screen.getByRole('region', { name: 'Your hand' });
    expect(hand.querySelector('[data-card-id="k-bread"]')).toHaveAttribute('data-motion', 'fade');
    for (const el of document.querySelectorAll('[data-motion]')) expect(el).toHaveAttribute('data-motion', 'fade');
  });

  it('motion props hold no movement under reduced motion', () => {
    const moving = ['x', 'y', 'scale', 'rotate'];
    const still = cardMotion(true);
    expect(still.layoutId).toBeUndefined();
    for (const props of [still, overlayMotion(true)]) {
      for (const state of [props.initial, props.animate, props.exit]) {
        if (state && typeof state === 'object') for (const k of moving) expect(state).not.toHaveProperty(k);
      }
    }
    expect(cardMotion(false, 'k-bread').layoutId).toBe('k-bread');
    expect(overlayMotion(false).initial).toHaveProperty('scale');
  });
});

describe('Win sequence', () => {
  const won = (over: Partial<PlayerView> = {}) => bensTurn({ winner: 'ben', ended: 'win', version: 40, ...over });

  it('raises the winning Goal and the winner Keepers to the centre, then calls onWinDone', async () => {
    const onWinDone = vi.fn();
    seed(bensTurn());
    render(<Table onWinDone={onWinDone} />);
    update(won());
    const rise = screen.getByTestId('win-rise');
    expect(rise).toHaveTextContent('Ben wins');
    expect(within(rise).getByText('The Feast')).toBeInTheDocument();
    expect(within(rise).getByText('Torch')).toBeInTheDocument();
    expect(within(rise).getByText('Sword')).toBeInTheDocument();
    expect(onWinDone).not.toHaveBeenCalled();
    await waitFor(() => expect(onWinDone).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(screen.getByTestId('table')).toHaveAttribute('data-win', 'done');
  });

  it('leaves Creepers out of the rising cards', () => {
    seed(won({ players: midView().players.map((p) => (p.id === 'ben' ? { ...p, inPlay: ['k-torch', 'c-taxes'] } : p)) }));
    render(<Table />);
    expect(within(screen.getByTestId('win-rise')).queryByText('Taxes')).toBeNull();
  });

  it('under reduced motion fades and reaches the end quickly', async () => {
    mockReducedMotion(true);
    const onWinDone = vi.fn();
    seed(won());
    render(<Table onWinDone={onWinDone} />);
    for (const el of screen.getByTestId('win-rise').querySelectorAll('[data-motion]')) expect(el).toHaveAttribute('data-motion', 'fade');
    await waitFor(() => expect(onWinDone).toHaveBeenCalledTimes(1), { timeout: 700 });
  });

  it('has no rise for a game that ended without a winner', () => {
    seed(bensTurn({ ended: 'not-enough-players', version: 40 }));
    render(<Table />);
    expect(screen.queryByTestId('win-rise')).toBeNull();
  });
});

describe('Turn banner', () => {
  it('names the new turn player on a live turn change, says "Your turn!" for me, and shows who goes first', () => {
    const theirs = bensTurn();
    const mine = midView({ version: theirs.version + 1 });
    expect(turnBannerFor(theirs, mine)?.text).toBe('Your turn!');
    expect(turnBannerFor(mine, { ...theirs, version: mine.version + 1 })?.text).toBe("Ben's turn!");
    // The start of a game: version 0, from no view or from the last game's view (a rematch).
    expect(turnBannerFor(null, { ...theirs, version: 0 })?.text).toBe("Ben's turn!");
    expect(turnBannerFor(mine, { ...theirs, version: 0 })?.text).toBe("Ben's turn!");
  });

  it('shows nothing for the same player, a jump in versions, a reload mid-game or an ended game', () => {
    const mine = midView();
    expect(turnBannerFor(mine, { ...mine, version: mine.version + 1 })).toBeNull();
    expect(turnBannerFor(mine, bensTurn({ version: mine.version + MAX_LIVE_STEP + 1 }))).toBeNull();
    expect(turnBannerFor(null, mine)).toBeNull();
    expect(turnBannerFor(mine, bensTurn({ version: mine.version + 1, ended: 'win', winner: 'b' }))).toBeNull();
  });

  it('appears on the table when the turn passes and goes after a moment', async () => {
    vi.useFakeTimers();
    try {
      const mine = midView();
      seed(mine);
      render(<Table />);
      expect(screen.queryByTestId('turn-banner')).toBeNull();
      update(bensTurn({ version: mine.version + 1 }));
      expect(screen.getByTestId('turn-banner')).toHaveTextContent("Ben's turn!");
      await act(async () => {
        vi.advanceTimersByTime(TURN_BANNER_MS + 1000);
      });
      expect(screen.queryByTestId('turn-banner')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Sound', () => {
  it('plays a tap when a card is clicked, and a tick when the mouse moves over it, at most once per gap', async () => {
    sound.unlockAudio();
    render(<Card id="k-bread" size="hand" onActivate={() => {}} />);
    const card = screen.getByRole('button', { name: /Bread/ });
    await userEvent.click(card);
    expect(played('click')).toBe(true);
    FakeAudioContext.instances = [];
    sound.resetSoundForTests();
    sound.unlockAudio();
    fireEvent.pointerEnter(card, { pointerType: 'mouse' });
    fireEvent.pointerEnter(card, { pointerType: 'mouse' });
    expect(firstNotes().filter((f) => f === sound.SOUNDS.hover[0]!.f)).toHaveLength(1);
    // Touch: no hover tick.
    FakeAudioContext.instances = [];
    sound.resetSoundForTests();
    sound.unlockAudio();
    fireEvent.pointerEnter(card, { pointerType: 'touch' });
    expect(played('hover')).toBe(false);
  });


  it('stays silent before the first user gesture, then plays soft generated tones', () => {
    sound.installAudioUnlock();
    sound.play('turn');
    expect(FakeAudioContext.instances).toHaveLength(0);
    fireEvent.pointerDown(window);
    sound.play('turn');
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(played('turn')).toBe(true);
  });

  it('does nothing without the Web Audio API', () => {
    delete (globalThis as { AudioContext?: unknown }).AudioContext;
    sound.unlockAudio();
    expect(() => sound.play('win')).not.toThrow();
  });

  it('plays nothing while muted', () => {
    sound.unlockAudio();
    sound.setMuted(true);
    sound.play('draw');
    expect(firstNotes()).toHaveLength(0);
  });

  it('the mute button is a toggle that persists across reloads', async () => {
    seed(midView());
    const { unmount } = render(<Table />);
    const btn = screen.getByRole('button', { name: 'Mute sound' });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(btn);
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('floww.muted')).toBe('1');
    unmount();

    // A reload reads the saved setting.
    vi.resetModules();
    const fresh = await import('../../src/sound/sound.ts');
    expect(fresh.isMuted()).toBe(true);
    sound.resetSoundForTests();
    render(<Table />);
    expect(screen.getByRole('button', { name: 'Mute sound' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('plays turn and draw when my turn starts with new cards, action when the overlay opens, play when I play', async () => {
    sound.unlockAudio();
    const theirs = bensTurn({ hand: ['k-bread', 'k-lute'] });
    seed(theirs);
    render(<Table />);
    expect(firstNotes()).toHaveLength(0);

    const mine = midView({ hand: ['k-bread', 'k-lute', 'a-fair-trade', 'g-charge'], version: theirs.version + 1 });
    update(mine);
    expect(played('turn')).toBe(true);
    await waitFor(() => expect(played('draw')).toBe(true));

    update(midView({ ...mine, resolving: ['a-pillage'], version: mine.version + 1 }));
    expect(played('action')).toBe(true);

    update(midView({ ...mine, version: mine.version + 2 }));
    const card = within(screen.getByRole('region', { name: 'Your hand' })).getByRole('button', { name: /Bread/ });
    card.focus();
    await userEvent.keyboard('{Enter}');
    expect(played('play')).toBe(true);
  });

  it('plays win when someone wins', () => {
    sound.unlockAudio();
    seed(bensTurn());
    render(<Table />);
    update(bensTurn({ winner: 'ben', ended: 'win', version: bensTurn().version + 1 }));
    expect(played('win')).toBe(true);
  });

  it('keeps the draw sound when another view comes within the delay after my turn starts', async () => {
    sound.unlockAudio();
    const theirs = bensTurn({ hand: ['k-bread', 'k-lute'] });
    seed(theirs);
    render(<Table />);
    const mine = midView({ hand: ['k-bread', 'k-lute', 'a-fair-trade'], version: theirs.version + 1 });
    update(mine);
    update(midView({ ...mine, version: mine.version + 1, deckCount: 60 }));
    await new Promise((r) => setTimeout(r, 300));
    expect(played('turn')).toBe(true);
    expect(played('draw')).toBe(true);
  });

  it('stays silent for a view that jumps versions, as after a reconnect', async () => {
    sound.unlockAudio();
    const theirs = bensTurn({ hand: ['k-bread', 'k-lute'] });
    seed(theirs);
    render(<Table />);
    // Away for a while: my turn has started and I drew, and someone else is resolving an Action.
    update(midView({ hand: ['k-bread', 'k-lute', 'a-fair-trade'], resolving: ['a-pillage'], version: theirs.version + 12 }));
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.getByTestId('action-overlay')).toBeInTheDocument();
    expect(firstNotes()).toHaveLength(0);
  });

  it('isLiveStep allows steps of 1 to MAX_LIVE_STEP only', () => {
    const v = midView();
    expect(isLiveStep(v, { ...v, version: v.version + 1 })).toBe(true);
    expect(isLiveStep(v, { ...v, version: v.version + MAX_LIVE_STEP })).toBe(true);
    expect(isLiveStep(v, { ...v, version: v.version + MAX_LIVE_STEP + 1 })).toBe(false);
    expect(isLiveStep(v, v)).toBe(false);
  });
});
