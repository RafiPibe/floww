// The game table: other players around the felt (seated on its edge on desktops, in a strip otherwise), the turn bar, then my Keepers and Creepers,
// my hand and the game log. It joins the game's realtime topic while it is shown and sends moves to
// play-move with the version of the view it shows. The server decides everything; this screen only shows
// the view and its hints.
//
// The layout follows the screen (data-layout, from src/lib/media.ts): on desktops everything is open as in
// the mockup; on tablets the other players and the log sit in strips that open and close; on phones the
// strips start closed and the log opens from a Log button in the header.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { LazyMotion, MotionConfig } from 'framer-motion';
import { callFunction, errorMessage } from '../lib/api.ts';
import { useLayout } from '../lib/media.ts';
import { reloadGame, subscribeGame } from '../lib/realtime.ts';
import { sessionStore, useSession } from '../state/session.ts';
import type { CardId, Move, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { installAudioUnlock, play as playSound } from '../sound/sound.ts';
import { ActionOverlay } from '../table/ActionOverlay.tsx';
import { useAnnouncer } from '../table/announcer.ts';
import { CardZoom } from '../table/CardZoom.tsx';
import { DiscardView } from '../table/DiscardView.tsx';
import { Felt } from '../table/Felt.tsx';
import { GameLog } from '../table/GameLog.tsx';
import { Hand } from '../table/Hand.tsx';
import { InPlay } from '../table/InPlay.tsx';
import { MuteButton } from '../table/MuteButton.tsx';
import { HowToPlay, HowToPlayButton } from '../table/HowToPlay.tsx';
import { isLiveStep } from '../table/liveStep.ts';
import { arrivals, loadMotionFeatures, TableMotionProvider, usePrefersReducedMotion, type Origin } from '../table/motion.tsx';
import { Opponents, useRemovable } from '../table/Opponents.tsx';
import { PromptModal } from '../table/PromptModal.tsx';
import { EndTurnReady, StatusBar } from '../table/StatusBar.tsx';
import { Timer } from '../table/Timer.tsx';
import { TurnBanner } from '../table/TurnBanner.tsx';
import { WaitingBanner } from '../table/WaitingBanner.tsx';
import { disabledReason } from '../table/reasons.ts';
import type { ZoomFrom } from '../table/types.ts';
import { WinRise } from '../table/WinRise.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { CandleMark } from './shared.tsx';
import { RotateNotice } from './RotateNotice.tsx';
import '../table/table.css';

export const STALE_NOTICE = 'Someone moved first. The table is updated.';

/** How long to wait for the view of my own move over realtime before reading it directly. */
export const BUSY_TIMEOUT_MS = 4000;

const WHEEL: CardId = 'r-fortunes-wheel';

/** How long the "Play a random card" hint shows before the table plays it (Blindfolded Joust), in ms. */
export const AUTO_RANDOM_MS = 1200;

/** Delay between the turn sound and the draw sound when both come with the same view, in ms. */
const DRAW_AFTER_TURN_MS = 180;

/**
 * Table sounds from view changes: 'turn' when my turn starts, 'draw' when my hand grows at the start of my
 * turn, and 'win' when someone wins. 'play' and 'action' are played where those happen. A view that jumps
 * more than MAX_LIVE_STEP versions (a reconnect or reload) updates the table without a sound.
 */
function useTableSounds(view: PlayerView | null) {
  const prev = useRef<PlayerView | null>(null);
  // The draw sound that follows the turn sound. A newer view does not cancel it; only leaving the table does.
  const drawTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (drawTimer.current) clearTimeout(drawTimer.current);
  }, []);
  useEffect(() => {
    const p = prev.current;
    prev.current = view;
    if (!p || !view || !isLiveStep(p, view)) return;
    if (view.winner && !p.winner) {
      playSound('win');
      return;
    }
    if (view.ended) return;
    const mine = view.turn.player === view.me;
    const started = mine && p.turn.player !== view.me;
    if (started) playSound('turn');
    const drew = mine && view.hand.length > p.hand.length && (started || (view.turn.plays === 0 && p.turn.plays === 0));
    if (!drew) return;
    if (!started) return playSound('draw');
    if (drawTimer.current) clearTimeout(drawTimer.current);
    drawTimer.current = setTimeout(() => {
      drawTimer.current = null;
      playSound('draw');
    }, DRAW_AFTER_TURN_MS);
  }, [view]);
}

export interface TableProps {
  /** Called once the win sequence has finished; the End screen takes over from there. */
  onWinDone?: () => void;
  /** Called after I have left the game and the store is cleared; the Room goes Home. */
  onLeft?: () => void;
}

/** The leave confirmation. */
export const LEAVE_TITLE = 'Leave the game?';
export const LEAVE_BODY = 'You will be removed from this game.';

/** The remove confirmation. */
export const removeTitle = (name: string) => `Remove ${name} from this game?`;
export const REMOVE_BODY = 'Their hand and cards in play are discarded.';

/** The open or closed mark on a strip's button. */
function Chevron({ open }: { open: boolean }) {
  return (
    <svg className="fl-strip__chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={open ? { transform: 'rotate(90deg)' } : undefined}>
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

export function Table({ onWinDone, onLeft }: TableProps = {}) {
  const room = useSession((s) => s.room);
  const gameId = room?.currentGameId ?? null;
  // Once the room names its current game, the view counts only when it belongs to that game. After a rematch
  // the old, ended view is still in the store for one render, until the effect below switches the store to
  // the new game. (The dev fixture page names no game and shows the view it put in the store.)
  const storeView = useSession((s) => s.view);
  const viewGame = useSession((s) => s.gameId);
  const view = gameId === null || viewGame === gameId ? storeView : null;
  const log = useSession((s) => s.log);
  const notice = useSession((s) => s.notice);
  const online = useSession((s) => s.online);
  const layout = useLayout();

  // The one polite live region: "Your turn", the newest log line and a played Action, kept as a short list.
  const [said, say] = useAnnouncer(view, log);

  // Strips and the log button. The other players start open on tablets with up to three of them, and closed
  // on phones and on a crowded tablet table; null means that default.
  const [othersChoice, setOthersOpen] = useState<boolean | null>(null);
  const othersCount = view ? view.players.length - 1 : 0;
  const othersOpen = othersChoice ?? (layout === 'tablet' && othersCount < 4);
  // The tablet's log strip and the phone's log panel keep their own state, so turning a tablet into the
  // phone layout (or back) never opens the panel or moves the focus.
  const [stripLogOpen, setStripLogOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const othersId = useId();
  const logId = useId();
  const logButton = useRef<HTMLButtonElement>(null);
  const logPanel = useRef<HTMLDivElement>(null);
  const closeLog = useCallback(() => {
    setPanelOpen(false);
    logButton.current?.focus();
  }, []);
  // A change of layout closes the panel.
  const [panelLayout, setPanelLayout] = useState(layout);
  if (panelLayout !== layout) {
    setPanelLayout(layout);
    setPanelOpen(false);
  }
  // The phone's log panel takes the focus when it opens. Escape inside it (or on its button) closes it and
  // gives the focus to the button; a click outside it, or the focus moving out of it, closes it and leaves
  // the focus where the player put it.
  const phoneLog = layout === 'phone' && panelOpen;
  useEffect(() => {
    if (!phoneLog) return;
    const panel = logPanel.current;
    panel?.querySelector<HTMLElement>('.fl-log')?.focus();
    const inside = (t: EventTarget | null) => t instanceof Node && (panel?.contains(t) || logButton.current?.contains(t));
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (inside(document.activeElement)) {
        e.preventDefault();
        closeLog();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (!inside(e.target)) setPanelOpen(false);
    };
    // A null relatedTarget (a click on nothing focusable, or the window losing focus) is left to the
    // pointer handler.
    const onFocusOut = (e: FocusEvent) => {
      if (e.relatedTarget && !inside(e.relatedTarget)) setPanelOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    panel?.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      panel?.removeEventListener('focusout', onFocusOut);
    };
  }, [phoneLog, closeLog]);

  // Set while the Action overlay is up; the waiting banner moves to the bottom of the screen then. It is the
  // fallback for browsers without :has().
  const [actionOpen, setActionOpen] = useState(false);

  // Motion: the cards that came from a hidden place in this view, worked out while rendering so they fly in
  // in the same commit as the view. The view stays the truth; motion only decorates it.
  const reduced = usePrefersReducedMotion();
  const [moved, setMoved] = useState<{ view: PlayerView | null; arrivals: Map<CardId, Origin> }>(() => ({ view, arrivals: new Map() }));
  let arrived = moved.arrivals;
  if (moved.view !== view) {
    arrived = view ? arrivals(moved.view, view) : new Map();
    setMoved({ view, arrivals: arrived });
  }
  const motionValue = useMemo(() => ({ reduced, arrivals: arrived }), [reduced, arrived]);

  // Sound: unlocked by the first gesture on the page, then played on view changes.
  useEffect(() => installAudioUnlock(), []);
  useTableSounds(view);

  // The win sequence runs once per game; the End screen (Task 9) follows onWinDone.
  const [winDone, setWinDone] = useState(false);
  const winDoneRef = useRef(onWinDone);
  winDoneRef.current = onWinDone;
  const finishWin = useCallback(() => {
    setWinDone(true);
    winDoneRef.current?.();
  }, []);
  useEffect(() => setWinDone(false), [gameId]);

  // Follow the room's current game: its view and log come in over realtime.
  useEffect(() => {
    if (!gameId) return;
    sessionStore.getState().setGame(gameId);
    return subscribeGame(gameId);
  }, [gameId]);

  // A move is in flight from the moment it is sent until the view shows its result: the call returns the
  // new version, and the view with that version comes in over realtime. Until then no other move is sent,
  // so a double press cannot go out with the old version and come back as a false "Someone moved first".
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const waitFor = useRef<{ version: number; timer: ReturnType<typeof setTimeout> } | null>(null);

  const release = useCallback(() => {
    if (waitFor.current) clearTimeout(waitFor.current.timer);
    waitFor.current = null;
    busyRef.current = false;
    setBusy(false);
  }, []);

  // The awaited view has arrived.
  const viewVersion = view?.version ?? -1;
  useEffect(() => {
    if (waitFor.current && viewVersion >= waitFor.current.version) release();
  }, [viewVersion, release]);

  // Leaving the table drops any wait.
  useEffect(() => () => {
    if (waitFor.current) clearTimeout(waitFor.current.timer);
  }, []);

  /** Sends one move with the version of the latest view. A 409 reloads the view; other errors become the notice. */
  const send = useCallback(async (move: Move) => {
    const s = sessionStore.getState();
    if (busyRef.current || !s.view || !s.room) return;
    busyRef.current = true;
    setBusy(true);
    let result;
    try {
      result = await callFunction<{ version: number }>('play-move', {
        roomId: s.room.id,
        expectedVersion: s.view.version,
        move,
      });
    } catch {
      result = { ok: false as const, error: 'server-error', status: 0 };
    }
    const store = sessionStore.getState();
    if (result.ok) {
      store.setNotice(null);
      const version = result.data?.version;
      if (typeof version !== 'number' || (store.view?.version ?? -1) >= version) return release();
      // Wait for realtime; if it lags, read the view directly, then free the table either way.
      const timer = setTimeout(() => {
        const id = sessionStore.getState().gameId;
        void (id ? reloadGame(id) : Promise.resolve()).catch(() => {}).finally(release);
      }, BUSY_TIMEOUT_MS);
      waitFor.current = { version, timer };
      return;
    }
    if (result.error === 'stale-version' || result.status === 409) {
      const id = store.gameId;
      if (id) await reloadGame(id).catch(() => {});
      sessionStore.getState().setNotice(STALE_NOTICE);
    } else {
      store.setNotice(errorMessage(result.error));
    }
    release();
  }, [release]);

  // Blindfolded Joust: my first play each turn must be a random card, so the table plays it for me a moment
  // after the hint appears (long enough to see why). Once per view version; the button stays as a fallback
  // if that move fails.
  const autoRandomFor = useRef(-1);
  const mustRandom = view !== null && !view.ended && view.hints.mustPlayRandom;
  useEffect(() => {
    if (!mustRandom || busy || autoRandomFor.current === viewVersion) return;
    const timer = setTimeout(() => {
      if (busyRef.current) return;
      autoRandomFor.current = viewVersion;
      playSound('play');
      void send({ type: 'play-random' });
    }, AUTO_RANDOM_MS);
    return () => clearTimeout(timer);
  }, [mustRandom, busy, viewVersion, send]);

  // After a play from my hand, the focus moves to the card that takes its place (or the hand when empty),
  // because the played card leaves the page.
  const handRef = useRef<HTMLElement>(null);
  const played = useRef<{ id: CardId; index: number } | null>(null);
  const play = useCallback(
    (card: CardId) => {
      if (busyRef.current) return;
      const hand = sessionStore.getState().view?.hand ?? [];
      played.current = { id: card, index: Math.max(0, hand.indexOf(card)) };
      playSound('play');
      void send({ type: 'play', card });
    },
    [send],
  );
  const handKey = view?.hand.join(',') ?? '';
  useEffect(() => {
    const p = played.current;
    if (!p || !view) return;
    played.current = null;
    // The card is still in my hand (the play failed): its button keeps the focus.
    if (view.hand.includes(p.id)) return;
    const region = handRef.current;
    if (!region) return;
    const buttons = [...region.querySelectorAll<HTMLElement>('button.fl-card')];
    const target = buttons[Math.min(p.index, buttons.length - 1)] ?? region;
    // Only move the focus if the player was still in the hand or lost it with the played card.
    const active = document.activeElement;
    if (!active || active === document.body || region.contains(active)) target.focus();
  }, [handKey, viewVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // The zoomed card and the element to give the focus back to when it closes.
  const [zoom, setZoom] = useState<{ id: CardId; from: ZoomFrom } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const zoomOpen = useRef(false);
  const openZoom = useCallback((id: CardId, from: ZoomFrom) => {
    // Space on a card can also click it; the second open is ignored so the opener stays the card.
    if (zoomOpen.current) return;
    zoomOpen.current = true;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setZoom({ id, from });
  }, []);
  const closeZoom = useCallback(() => {
    zoomOpen.current = false;
    setZoom(null);
    const el = opener.current;
    opener.current = null;
    if (el && el.isConnected) el.focus();
  }, []);

  // The How to play guide; the focus goes back to its button when it closes.
  const [helpOpen, setHelpOpen] = useState(false);
  const helpOpener = useRef<HTMLElement | null>(null);
  const openHelp = useCallback(() => {
    helpOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setHelpOpen(true);
  }, []);
  const closeHelp = useCallback(() => {
    setHelpOpen(false);
    const el = helpOpener.current;
    helpOpener.current = null;
    if (el && el.isConnected) el.focus();
  }, []);

  // The whole discard pile, opened from the pile; the focus goes back to what opened it.
  const [discardOpen, setDiscardOpen] = useState(false);
  const discardOpener = useRef<HTMLElement | null>(null);
  const openDiscard = useCallback(() => {
    discardOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDiscardOpen(true);
  }, []);
  const closeDiscard = useCallback(() => {
    setDiscardOpen(false);
    const el = discardOpener.current;
    discardOpener.current = null;
    if (el && el.isConnected) el.focus();
  }, []);

  // Removing a player who has been gone for more than 10 minutes. The server checks the time again.
  const [removing, setRemoving] = useState<Set<string>>(() => new Set());
  const remove = useCallback(async (target: string) => {
    const roomId = sessionStore.getState().room?.id;
    if (!roomId) return;
    setRemoving((cur) => new Set(cur).add(target));
    let result;
    try {
      result = await callFunction<{ version: number }>('remove-player', { roomId, target });
    } catch {
      result = { ok: false as const, error: 'server-error', status: 0 };
    }
    if (!result.ok) sessionStore.getState().setNotice(errorMessage(result.error));
    setRemoving((cur) => {
      const next = new Set(cur);
      next.delete(target);
      return next;
    });
  }, []);
  const removable = useRemovable(view);
  // Removing someone discards their hand and cards in play, so it asks first.
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  // Leaving during a game asks first, then leave-room marks me gone and the Room goes Home. While the call
  // is in flight the store's leavingGame flag keeps this Table (and the dialog) on screen, even if my view
  // ends first (a 2 player game ends with not-enough-players as I leave), so I never see the End screen.
  const [leaving, setLeaving] = useState<{ busy: boolean; error: string | null } | null>(null);
  const openLeave = useCallback(() => setLeaving({ busy: false, error: null }), []);
  const leave = useCallback(async () => {
    const roomId = sessionStore.getState().room?.id;
    if (!roomId) return;
    setLeaving({ busy: true, error: null });
    sessionStore.getState().setLeavingGame(true);
    let result;
    try {
      result = await callFunction('leave-room', { roomId });
    } catch {
      result = { ok: false as const, error: 'server-error', status: 0 };
    }
    if (!result.ok && result.error !== 'not-a-member') {
      sessionStore.getState().setLeavingGame(false);
      setLeaving({ busy: false, error: errorMessage(result.error) });
      return;
    }
    // reset() also clears leavingGame.
    sessionStore.getState().reset();
    onLeft?.();
  }, [onLeft]);

  if (!view) {
    return (
      <main className="fl-page" data-testid="table">
        <h1 className="fl-title">Room {room?.code}</h1>
        <p className="fl-center">Dealing the cards...</p>
      </main>
    );
  }

  const wheel = view.rules.includes(WHEEL);
  const me = view.players.find((p) => p.id === view.me);
  const zoomInHand = zoom !== null && zoom.from === 'hand' && view.hand.includes(zoom.id);
  // My open prompt, one at a time; the server lists them in the order they were made.
  const prompt = view.ended ? undefined : view.myPrompts[0];
  const won = view.ended === 'win' && view.winner !== null;

  return (
    <TableMotionProvider value={motionValue}>
    <LazyMotion features={loadMotionFeatures} strict>
    <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>
    <main
      className={['fl-table', actionOpen && 'fl-table--action'].filter(Boolean).join(' ')}
      data-testid="table"
      data-layout={layout}
      // For the end-to-end test: which view is shown and whose turn it is, so it can wait for a change.
      data-version={view.version}
      data-game={gameId ?? undefined}
      data-turn-player={view.turn.player}
      data-my-turn={view.turn.player === view.me && !view.ended ? 'true' : 'false'}
      data-crowd={othersCount >= 4 ? 'true' : undefined}
      data-win={won ? (winDone ? 'done' : 'rising') : undefined}
    >
      <header className="fl-table__header">
        <div className="fl-table__brand">
          <CandleMark size={30} />
          <h1 className="fl-table__title">Floww</h1>
          <span className="fl-table__room">Room {room?.code}</span>
        </div>
        <div className="fl-table__tools" data-slot="timer">
          <Timer view={view} />
          <HowToPlayButton onOpen={openHelp} />
          <MuteButton />
          {layout === 'phone' && (
            <button
              ref={logButton}
              type="button"
              className="fl-leave fl-log-btn"
              aria-expanded={panelOpen}
              aria-controls={panelOpen ? logId : undefined}
              onClick={() => (panelOpen ? closeLog() : setPanelOpen(true))}
            >
              Log
            </button>
          )}
          <button type="button" className="fl-leave" aria-label="Leave game" onClick={openLeave}>
            Leave
          </button>
        </div>
      </header>

      {notice && (
        <div className="fl-notice" role="status">
          <span>{notice}</span>
          <button type="button" className="fl-notice__close" aria-label="Dismiss" onClick={() => sessionStore.getState().setNotice(null)}>
            &times;
          </button>
        </div>
      )}

      {phoneLog && (
        <div ref={logPanel} className="fl-log-pop">
          <GameLog id={logId} log={log} players={view.players.map((p) => p.name)} />
        </div>
      )}

      {layout === 'desktop' ? (
        // The arena: the other players seated around the table's edge, the felt in the middle.
        <div className="fl-arena">
          <Opponents seated view={view} online={online} wheel={wheel} onZoom={openZoom} removable={removable} removing={removing} onRemove={setConfirmRemove} />
          <div className="fl-felt-wrap">
            <Felt view={view} wheel={wheel} onZoom={openZoom} onOpenDiscard={openDiscard} />
            <WaitingBanner view={view} />
            <EndTurnReady view={view} busy={busy} onMove={(m) => void send(m)} />
          </div>
        </div>
      ) : (
        <div className={['fl-strip', 'fl-strip--others', othersOpen && 'fl-strip--open'].filter(Boolean).join(' ')}>
          <h2 className="fl-strip__head">
            <button type="button" className="fl-strip__toggle" aria-expanded={othersOpen} aria-controls={othersId} onClick={() => setOthersOpen(!othersOpen)}>
              <Chevron open={othersOpen} />
              Other players
            </button>
          </h2>
          <Opponents
            id={othersId}
            compact={!othersOpen}
            view={view}
            online={online}
            wheel={wheel}
            onZoom={openZoom}
            removable={removable}
            removing={removing}
            onRemove={setConfirmRemove}
          />
        </div>
      )}
      {layout !== 'desktop' && (
        <div className="fl-felt-wrap">
          <Felt view={view} wheel={wheel} onZoom={openZoom} onOpenDiscard={openDiscard} />
          <WaitingBanner view={view} />
          <EndTurnReady view={view} busy={busy} onMove={(m) => void send(m)} />
        </div>
      )}
      <StatusBar
        view={view}
        busy={busy}
        onMove={(m) => {
          if (m.type === 'play-random' && !busyRef.current) playSound('play');
          void send(m);
        }}
      />

      <div className="fl-table__mine">
        <InPlay cards={me?.inPlay ?? []} wheel={wheel} onZoom={openZoom} />
        <Hand view={view} wheel={wheel} onPlay={play} onZoom={openZoom} regionRef={handRef} />
        {layout === 'desktop' && <GameLog log={log} players={view.players.map((p) => p.name)} />}
        {layout === 'tablet' && (
          <div className={['fl-strip', 'fl-strip--log', stripLogOpen && 'fl-strip--open'].filter(Boolean).join(' ')}>
            <h2 className="fl-strip__head">
              <button type="button" className="fl-strip__toggle" aria-expanded={stripLogOpen} aria-controls={logId} onClick={() => setStripLogOpen(!stripLogOpen)}>
                <Chevron open={stripLogOpen} />
                Tavern talk
              </button>
            </h2>
            <GameLog id={logId} log={log} players={view.players.map((p) => p.name)} collapsed={!stripLogOpen} title={false} />
          </div>
        )}
      </div>

      <div className="fl-table__prompt" data-slot="prompt">
        {prompt && (
          <PromptModal
            key={prompt.id}
            prompt={prompt}
            view={view}
            wheel={wheel}
            busy={busy}
            suspended={zoom !== null || leaving !== null}
            onAnswer={(choice) => void send({ type: 'answer', promptId: prompt.id, choice })}
            onZoom={openZoom}
            fallbackFocus={handRef}
            onLeave={openLeave}
          />
        )}
      </div>
      {/* The Action overlay and the win sequence: decoration only, below prompts, the notice and the zoom. */}
      <div className="fl-table__overlay" data-slot="overlay">
        <ActionOverlay view={view} wheel={wheel} onAnnounce={say} onOpenChange={setActionOpen} />
        <TurnBanner view={view} />
        {won && <WinRise key={`${gameId}:${view.winner}`} view={view} wheel={wheel} onDone={finishWin} />}
      </div>

      {zoom && (
        <CardZoom
          id={zoom.id}
          wheel={wheel}
          hand={zoomInHand ? { reason: disabledReason(view, zoom.id) } : undefined}
          onPlay={(id) => {
            closeZoom();
            play(id);
          }}
          onClose={closeZoom}
        />
      )}
      {helpOpen && <HowToPlay onClose={closeHelp} />}
      {discardOpen && <DiscardView cards={view.discard} wheel={wheel} onClose={closeDiscard} />}
      {leaving && (
        <ConfirmDialog
          title={LEAVE_TITLE}
          body={LEAVE_BODY}
          confirmLabel="Leave"
          cancelLabel="Stay"
          busy={leaving.busy}
          error={leaving.error}
          onConfirm={() => void leave()}
          onCancel={() => setLeaving(null)}
        />
      )}
      {confirmRemove !== null && (
        <ConfirmDialog
          title={removeTitle(view.players.find((p) => p.id === confirmRemove)?.name ?? 'this player')}
          body={REMOVE_BODY}
          confirmLabel="Remove"
          cancelLabel="Cancel"
          onConfirm={() => {
            const target = confirmRemove;
            setConfirmRemove(null);
            void remove(target);
          }}
          onCancel={() => setConfirmRemove(null)}
        />
      )}
      <RotateNotice />
      {/* The last few announcements, each keyed, so a new one is added (and read) without removing the one
          before it, and the same words twice are read twice. */}
      <div className="fl-sr-only" aria-live="polite" aria-relevant="additions text" data-testid="announcer">
        {said.map((a) => (
          <p key={a.n}>{a.text}</p>
        ))}
      </div>
    </main>
    </MotionConfig>
    </LazyMotion>
    </TableMotionProvider>
  );
}
