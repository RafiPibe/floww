// The /r/:code page. It finds out whether I am in this room, offers Join when I am not, and while I am a
// member it runs the heartbeat and the lobby subscription and shows the Lobby, the Table once the room is no
// longer in the lobby, and the End screen once the current game has ended. A finished room is still shown to
// its members, so the End screen is there after a reload too.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { callFunction, errorMessage } from '../lib/api.ts';
import { noteReachable, noteUnreachable, setRetry } from '../lib/health.ts';
import { startHeartbeat } from '../lib/heartbeat.ts';
import { findRoomByCode, subscribeLobby } from '../lib/realtime.ts';
import { ensureSignedIn } from '../lib/supabase.ts';
import { play as playSound } from '../sound/sound.ts';
import { sessionStore, useSession } from '../state/session.ts';
import { usePrefersReducedMotion } from '../table/motion.tsx';
import { End } from './End.tsx';
import { Lobby } from './Lobby.tsx';
import { ErrorLine, NameField, NAME_MAX, useRememberedName } from './shared.tsx';
import { Table } from './Table.tsx';
import './screens.css';

type Phase = { kind: 'checking' } | { kind: 'join' } | { kind: 'unreachable' } | { kind: 'member'; roomId: string };

export function Room() {
  const code = (useParams<{ code: string }>().code ?? '').toUpperCase();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  // Bumped by Retry in the connection banner to run the lookup again.
  const [attempt, setAttempt] = useState(0);

  // Work out whether I am already in this room.
  useEffect(() => {
    let cancelled = false;
    let dropRetry = () => {};
    setPhase({ kind: 'checking' });
    (async () => {
      const store = sessionStore.getState();
      // Drop what an earlier room (or a closed one) left in the store.
      if (store.room ? store.room.code !== code : store.roomClosed) store.reset();
      try {
        store.setUser(await ensureSignedIn());
      } catch {
        // Not signed in: the lookup below fails the same way and says so.
      }
      let current;
      try {
        current = await findRoomByCode(code);
      } catch {
        // The server could not be asked. This is not "not a member", so no join form: the banner offers Retry.
        if (cancelled) return;
        noteUnreachable();
        dropRetry = setRetry(() => setAttempt((n) => n + 1));
        setPhase({ kind: 'unreachable' });
        return;
      }
      if (cancelled) return;
      noteReachable();
      setPhase(current ? { kind: 'member', roomId: current.roomId } : { kind: 'join' });
    })();
    return () => {
      cancelled = true;
      dropRetry();
    };
  }, [code, attempt]);

  const roomId = phase.kind === 'member' ? phase.roomId : null;
  useEffect(() => {
    if (!roomId) return;
    const stopBeat = startHeartbeat(roomId);
    const stopLobby = subscribeLobby(roomId);
    return () => {
      stopBeat();
      stopLobby();
    };
  }, [roomId]);

  const room = useSession((s) => s.room);
  const roomClosed = useSession((s) => s.roomClosed);
  const view = useSession((s) => s.view);
  const viewGame = useSession((s) => s.gameId);
  const leavingGame = useSession((s) => s.leavingGame);
  const reduced = usePrefersReducedMotion();
  const currentGame = room?.currentGameId ?? null;

  // Games whose view I saw before it ended. A game that is already over when I first see it (a reload) goes
  // straight to the End screen; one I watched end shows the win rise first.
  const watched = useRef(new Set<string>());
  useEffect(() => {
    if (view && !view.ended && viewGame) watched.current.add(viewGame);
  }, [view, viewGame]);
  // The game whose win rise has finished.
  const [risen, setRisen] = useState<string | null>(null);
  const onWinDone = useCallback(() => setRisen(currentGame), [currentGame]);

  // The view only counts when it belongs to the room's current game: after a rematch the old, ended view is
  // still in the store until the Table switches to the new game.
  const ended = view && viewGame !== null && viewGame === currentGame ? view.ended : null;
  const live = currentGame !== null && watched.current.has(currentGame);
  const rises = ended === 'win' && view?.winner != null && live && !reduced;
  // While my own leave is in flight the Table stays, so an ending caused by my leaving is never shown to me.
  const showEnd = ended !== null && (!rises || risen === currentGame) && !leavingGame;

  // Under reduced motion the Table never shows the ended view, so the win sound is played here.
  const sounded = useRef<string | null>(null);
  useEffect(() => {
    if (!showEnd || ended !== 'win' || !live || !reduced || sounded.current === currentGame) return;
    sounded.current = currentGame;
    playSound('win');
  }, [showEnd, ended, live, reduced, currentGame]);

  const goHome = useCallback(() => navigate('/'), [navigate]);

  if (phase.kind === 'checking') {
    return (
      <main className="fl-page" data-testid="room-checking">
        <p className="fl-center">Looking for room {code}...</p>
      </main>
    );
  }
  if (phase.kind === 'unreachable') {
    return (
      <main className="fl-page" data-testid="room-unreachable">
        <p className="fl-center">Room {code} cannot be opened while the server is out of reach.</p>
        <Link className="fl-link" to="/">
          Back to the front door
        </Link>
      </main>
    );
  }
  if (phase.kind === 'join') {
    return <JoinRoom code={code} onJoined={(id) => setPhase({ kind: 'member', roomId: id })} />;
  }
  if (!room && roomClosed) {
    return (
      <main className="fl-page" data-testid="room-closed">
        <p className="fl-center">This room is closed.</p>
        <Link className="fl-btn" to="/" style={{ display: 'inline-flex', alignItems: 'center' }}>
          Home
        </Link>
      </main>
    );
  }
  if (!room || room.id !== phase.roomId) {
    return (
      <main className="fl-page" data-testid="room-loading">
        <p className="fl-center">Lighting the candles...</p>
        <Link className="fl-link" to="/">
          Back to the front door
        </Link>
      </main>
    );
  }
  if (room.status === 'lobby') return <Lobby />;
  if (showEnd) return <End onLeft={goHome} />;
  return <Table onWinDone={onWinDone} onLeft={goHome} />;
}

function JoinRoom(props: { code: string; onJoined: (roomId: string) => void }) {
  const [name, setName] = useRememberedName();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();

  async function join(e: FormEvent) {
    e.preventDefault();
    if (trimmed.length < 1 || trimmed.length > NAME_MAX) return setError(errorMessage('bad-name'));
    setBusy(true);
    setError(null);
    const result = await callFunction<{ roomId: string }>('join-room', { code: props.code, name: trimmed });
    setBusy(false);
    if (!result.ok) return setError(errorMessage(result.error));
    props.onJoined(result.data.roomId);
  }

  return (
    <main className="fl-page" data-testid="room-join">
      <h1 className="fl-title">Room {props.code}</h1>
      <form className="fl-panel" onSubmit={join}>
        <NameField value={name} onChange={setName} />
        <ErrorLine text={error} />
        <div className="fl-actions">
          <button type="submit" className="fl-btn" disabled={busy}>
            Join
          </button>
          <Link className="fl-btn fl-secondary" to="/" style={{ display: 'inline-flex', alignItems: 'center' }}>
            Home
          </Link>
        </div>
      </form>
    </main>
  );
}
