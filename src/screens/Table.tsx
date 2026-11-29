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
import { Opponents } from '../table/Opponents.tsx';
import { StatusBar } from '../table/StatusBar.tsx';
import { disabledReason } from '../table/reasons.ts';
import type { ZoomFrom } from '../table/types.ts';
import '../table/table.css';

export const STALE_NOTICE = 'Someone moved first. The table is updated.';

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

  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);

  /** Sends one move with the version of the latest view. A 409 reloads the view; other errors become the notice. */
  const send = useCallback(async (move: Move) => {
    const s = sessionStore.getState();
    if (busyRef.current || !s.view || !s.room) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await callFunction<{ version: number }>('play-move', {
        roomId: s.room.id,
        expectedVersion: s.view.version,
        move,
      });
      if (result.ok) {
        sessionStore.getState().setNotice(null);
      } else if (result.error === 'stale-version' || result.status === 409) {
        const id = sessionStore.getState().gameId;
        if (id) await reloadGame(id).catch(() => {});
        sessionStore.getState().setNotice(STALE_NOTICE);
      } else {
        sessionStore.getState().setNotice(errorMessage(result.error));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const play = useCallback((card: CardId) => void send({ type: 'play', card }), [send]);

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
        {/* Task 7 mounts the turn timer here. */}
        <div className="fl-table__tools" data-slot="timer" />
      </header>

      {notice && (
        <div className="fl-notice" role="status">
          <span>{notice}</span>
          <button type="button" className="fl-notice__close" aria-label="Dismiss" onClick={() => sessionStore.getState().setNotice(null)}>
            &times;
          </button>
        </div>
      )}

      <Opponents view={view} online={online} wheel={wheel} onZoom={openZoom} />
      <Felt view={view} wheel={wheel} onZoom={openZoom} />
      <StatusBar view={view} busy={busy} onMove={(m) => void send(m)} />

      <div className="fl-table__mine">
        <InPlay cards={me?.inPlay ?? []} wheel={wheel} onZoom={openZoom} />
        <Hand view={view} wheel={wheel} onPlay={play} onZoom={openZoom} />
        <GameLog log={log} players={view.players.map((p) => p.name)} />
      </div>

      {/* Task 7 mounts the prompt panel here; Task 8 mounts the Action overlay and its animations. */}
      <div className="fl-table__prompt" data-slot="prompt" />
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
