// A table filled from fixture views, for the layout checks in tests/layout. It is only in a build made with
// FLOWW_FIXTURES=1 (see vite.config.ts and main.tsx); a normal build leaves this file out completely.
// It never talks to the server: the room has no current game id, so the table does not subscribe.
//
// Address: /__fixture?screen=home|lobby|end for those screens, or /__fixture?view=big|six|eight|mid|start plus, optionally,
//   prompt=assign|cards   one open prompt for me
//   zoom=<card id>        a card open large
//   log=open              the log strip or the phone's log panel open
//   others=closed|open    the other players' strip closed or open
//   waiting               Ben's turn, waiting for Ben and Cara to choose (the waiting banner)
//   end                   my turn with no plays left: the end-of-turn countdown
//   help=<n>              the How to play guide open at step n
//   action                Ben's Pillage resolving: the Action overlay with the Goal and the Keepers beside it
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { End } from '../screens/End.tsx';
import { Home } from '../screens/Home.tsx';
import { Lobby } from '../screens/Lobby.tsx';
import { Table } from '../screens/Table.tsx';
import { sessionStore } from '../state/session.ts';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { PlayerView, PromptView } from '../../supabase/functions/_shared/rules/types.ts';
import { BIG_LOG, GAME_ID, MID_LOG, ROOM_ID, bigView, midView, sixView, eightView, startView } from '../../tests/web/tableFixtures.ts';

const NO_HINTS = { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] };

function promptFor(kind: string | null): PromptView | null {
  if (kind === 'assign') {
    return { id: 1, kind: 'assign-cards', options: ['k-bread', 'k-torch', 'k-gold'], min: 3, max: 3, targets: ['me', 'ben', 'cara'], deadline: null };
  }
  if (kind === 'cards') {
    return { id: 1, kind: 'choose-cards', options: ['k-bread', 'k-lute', 'a-fair-trade', 'r-two-deeds', 'c-plague', 'g-charge'], min: 2, max: 2, targets: null, deadline: null };
  }
  return null;
}

/** Clicks after the first paint, so the fixture can show a state that needs a user action. */
function click(selector: string, at = 0) {
  document.querySelectorAll<HTMLElement>(selector)[at]?.click();
}

/** The Home, Lobby and End screens, for their own layout checks. */
function renderScreen(root: Root, screen: string) {
  const s = sessionStore.getState();
  s.reset();
  s.setUser('me');
  s.applyRoom({
    id: ROOM_ID, code: 'KNGHT', host_id: 'me', status: screen === 'end' ? 'finished' : 'lobby', settings: { turnTimerMs: 60000 },
    current_game_id: screen === 'end' ? GAME_ID : null, created_at: new Date(0).toISOString(),
  });
  const names = ['Ana', 'Ben', 'Cara', 'Dorian Blackwood', 'Elspeth', 'Fenwick the Bold'];
  s.applyPlayers(names.map((name, seat) => ({
    room_id: ROOM_ID, user_id: seat === 0 ? 'me' : `p${seat}`, name, seat, last_seen: new Date().toISOString(), left_at: null,
  })));
  s.setOnline(['me', 'p1', 'p3']);
  if (screen === 'end') {
    const view = midView({
      ended: 'win',
      winner: 'me',
      goals: ['g-the-feast'],
      players: [
        { id: 'me', name: 'Ana', handCount: 2, inPlay: ['k-ale', 'k-bread', 'k-crown'], removed: false },
        { id: 'ben', name: 'Ben', handCount: 3, inPlay: ['k-torch', 'k-sword'], removed: false },
        { id: 'cara', name: 'Cara', handCount: 4, inPlay: ['k-goose'], removed: false },
      ],
    });
    s.setGame(GAME_ID);
    s.applyView({ game_id: GAME_ID, user_id: 'me', view, version: view.version });
  }
  root.render(
    <MemoryRouter>
      {screen === 'lobby' ? <Lobby /> : screen === 'end' ? <End onLeft={() => {}} /> : <Home />}
    </MemoryRouter>,
  );
  setTimeout(() => {
    // Home with the How to play guide open.
    if (new URLSearchParams(location.search).has('help')) click('.fl-home-help');
    document.body.dataset.fixtureReady = 'true';
  }, 100);
}

export function renderFixture(root: Root) {
  const q = new URLSearchParams(location.search);
  const screen = q.get('screen');
  if (screen) return renderScreen(root, screen);
  const which = q.get('view') ?? 'big';
  let view: PlayerView = which === 'start' ? startView() : which === 'mid' ? midView() : which === 'six' ? sixView() : which === 'eight' ? eightView() : bigView();
  const log = which === 'big' ? BIG_LOG : MID_LOG;
  const prompt = promptFor(q.get('prompt'));
  if (q.has('waiting')) view = { ...view, turn: { ...view.turn, player: 'ben' }, waitingOn: ['ben', 'cara'], hints: NO_HINTS };
  if (prompt) view = { ...view, myPrompts: [prompt], hints: NO_HINTS, resolving: prompt.kind === 'assign-cards' ? ['a-feast-for-all'] : ['a-pillage'] };
  // My turn with nothing left to play: the "End of your turn" countdown.
  if (q.has('end')) view = { ...view, hints: { playable: [], canEndTurn: true, mustPlayRandom: false, usable: [] }, turn: { ...view.turn, plays: 1 } };
  // An Action in play with no prompt for me: the Action overlay with the Goal and Keepers beside it.
  if (q.has('action')) view = { ...view, turn: { ...view.turn, player: 'ben' }, resolving: ['a-pillage'], waitingOn: ['ben'], hints: NO_HINTS };

  const s = sessionStore.getState();
  s.reset();
  s.setUser('me');
  s.applyRoom({
    id: ROOM_ID, code: 'KNGHT', host_id: 'me', status: 'playing', settings: { turnTimerMs: 60000 },
    current_game_id: null, created_at: new Date(0).toISOString(),
  });
  s.setGame(GAME_ID);
  s.applyView({ game_id: GAME_ID, user_id: 'me', view, version: view.version });
  s.applyPlayers(view.players.map((p, seat) => ({
    room_id: ROOM_ID, user_id: p.id, name: p.name, seat, last_seen: new Date().toISOString(), left_at: null,
  })));
  s.setOnline(view.players.filter((p) => p.id !== 'elspeth').map((p) => p.id));
  sessionStore.setState({ log });

  root.render(
    <Table />,
  );

  setTimeout(() => {
    if (q.get('others') === 'closed' || q.get('others') === 'open') {
      const toggle = [...document.querySelectorAll<HTMLButtonElement>('.fl-strip--others .fl-strip__toggle')][0];
      if (toggle && (toggle.getAttribute('aria-expanded') === 'true') !== (q.get('others') === 'open')) toggle.click();
    }
    // The How to play guide, open at step n (1 by default).
    if (q.has('help')) {
      click('.fl-help-btn');
      const step = Number(q.get('help')) || 1;
      setTimeout(() => {
        for (let i = 1; i < step; i++) click('.fl-howto__arrow[aria-label="Next step"]');
      }, 30);
    }
    if (q.get('log') === 'open') {
      click('.fl-log-btn');
      click('.fl-strip--log .fl-strip__toggle');
    }
    if (prompt?.kind === 'assign-cards') {
      // Give Bread to Ben, so the "To Ben" pill shows.
      click('.fl-prompt__pick', 0);
      setTimeout(() => click('.fl-prompt__targets button', 1), 50);
    }
    if (prompt?.kind === 'choose-cards') {
      click('.fl-prompt__pick', 1);
      click('.fl-prompt__pick', 0);
    }
    // Opens the first card on the page with that name (a hand card opens with its Play button).
    const zoom = q.get('zoom');
    const name = zoom ? CARDS[zoom]?.name : undefined;
    if (name) {
      const title = [...document.querySelectorAll('button .fl-card__title')].find((t) => t.textContent === name);
      title?.closest('button')?.click();
    }
    document.body.dataset.fixtureReady = 'true';
  }, 100);
}
