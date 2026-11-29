// The game table: other players on top, the felt in the middle, the turn bar, then my Keepers and Creepers,
// my hand and the game log. It joins the game's realtime topic while it is shown and sends moves to
// play-move with the version of the view it shows. The server decides everything; this screen only shows
// the view and its hints.
import { useCallback, useEffect, useRef, useState } from 'react';
import { callFunction, errorMessage } from '../lib/api.ts';
import { reloadGame, subscribeGame } from '../lib/realtime.ts';
import { sessionStore, useSession } from '../state/session.ts';
import type { CardId, Move } from '../../supabase/functions/_shared/rules/types.ts';
import { CardZoom } from '../table/CardZoom.tsx';
import { Felt } from '../table/Felt.tsx';
import { GameLog } from '../table/GameLog.tsx';
import { Hand } from '../table/Hand.tsx';
import { InPlay } from '../table/InPlay.tsx';
import { Opponents, useRemovable } from '../table/Opponents.tsx';
import { PromptModal } from '../table/PromptModal.tsx';
import { StatusBar } from '../table/StatusBar.tsx';
import { Timer } from '../table/Timer.tsx';
import { WaitingBanner } from '../table/WaitingBanner.tsx';
import { disabledReason } from '../table/reasons.ts';
import type { ZoomFrom } from '../table/types.ts';
import '../table/table.css';

export const STALE_NOTICE = 'Someone moved first. The table is updated.';

/** How long to wait for the view of my own move over realtime before reading it directly. */
export const BUSY_TIMEOUT_MS = 4000;

const WHEEL: CardId = 'r-fortunes-wheel';

export function Table() {
  const room = useSession((s) => s.room);
  const gameId = room?.currentGameId ?? null;
  const view = useSession((s) => s.view);
  const log = useSession((s) => s.log);
  const notice = useSession((s) => s.notice);
  const online = useSession((s) => s.online);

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

  // After a play from my hand, the focus moves to the card that takes its place (or the hand when empty),
  // because the played card leaves the page.
  const handRef = useRef<HTMLElement>(null);
  const played = useRef<{ id: CardId; index: number } | null>(null);
  const play = useCallback(
    (card: CardId) => {
      if (busyRef.current) return;
      const hand = sessionStore.getState().view?.hand ?? [];
      played.current = { id: card, index: Math.max(0, hand.indexOf(card)) };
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

  return (
    <main className="fl-table" data-testid="table">
      <header className="fl-table__header">
        <div className="fl-table__brand">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#E6C45A" strokeWidth="1.6" aria-hidden="true">
            <path d="M12 3c2 3 2 5 0 7c-2-2-2-4 0-7z" />
            <rect x="9" y="11" width="6" height="10" rx="1" />
          </svg>
          <h1 className="fl-table__title">Floww</h1>
          <span className="fl-table__room">Room {room?.code}</span>
        </div>
        <div className="fl-table__tools" data-slot="timer">
          <Timer view={view} />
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

      <Opponents view={view} online={online} wheel={wheel} onZoom={openZoom} removable={removable} removing={removing} onRemove={(id) => void remove(id)} />
      <div className="fl-felt-wrap">
        <Felt view={view} wheel={wheel} onZoom={openZoom} />
        <WaitingBanner view={view} />
      </div>
      <StatusBar view={view} busy={busy} onMove={(m) => void send(m)} />

      <div className="fl-table__mine">
        <InPlay cards={me?.inPlay ?? []} wheel={wheel} onZoom={openZoom} />
        <Hand view={view} wheel={wheel} onPlay={play} onZoom={openZoom} regionRef={handRef} />
        <GameLog log={log} players={view.players.map((p) => p.name)} />
      </div>

      {/* Task 8 mounts the Action overlay and its animations in the overlay slot. */}
      <div className="fl-table__prompt" data-slot="prompt">
        {prompt && (
          <PromptModal
            key={prompt.id}
            prompt={prompt}
            view={view}
            wheel={wheel}
            busy={busy}
            suspended={zoom !== null}
            onAnswer={(choice) => void send({ type: 'answer', promptId: prompt.id, choice })}
            onZoom={openZoom}
            fallbackFocus={handRef}
          />
        )}
      </div>
      <div className="fl-table__overlay" data-slot="overlay" />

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
    </main>
  );
}
