// The /r/:code page. It finds out whether I am in this room, offers Join when I am not, and while I am a
// member it runs the heartbeat and the lobby subscription and shows the Lobby, or the Table once the room
// is no longer in the lobby.
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { callFunction, errorMessage } from '../lib/api.ts';
import { startHeartbeat } from '../lib/heartbeat.ts';
import { findCurrentRoom, subscribeLobby } from '../lib/realtime.ts';
import { ensureSignedIn } from '../lib/supabase.ts';
import { sessionStore, useSession } from '../state/session.ts';
import { Lobby } from './Lobby.tsx';
import { ErrorLine, NameField, NAME_MAX, useRememberedName } from './shared.tsx';
import { Table } from './Table.tsx';
import './screens.css';

type Phase = { kind: 'checking' } | { kind: 'join' } | { kind: 'member'; roomId: string };

export function Room() {
  const code = (useParams<{ code: string }>().code ?? '').toUpperCase();
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });

  // Work out whether I am already in this room.
  useEffect(() => {
    let cancelled = false;
    setPhase({ kind: 'checking' });
    (async () => {
      const store = sessionStore.getState();
      // Drop what an earlier room left in the store.
      if (store.room && store.room.code !== code) store.reset();
      try {
        store.setUser(await ensureSignedIn());
      } catch {
        // Not signed in: Join will show the reason.
      }
      let current = null;
      try {
        current = await findCurrentRoom();
      } catch {
        // Offline: fall through to the join form.
      }
      if (cancelled) return;
      setPhase(current && current.code === code ? { kind: 'member', roomId: current.roomId } : { kind: 'join' });
    })();
    return () => {
      cancelled = true;
    };
  }, [code]);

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

  if (phase.kind === 'checking') {
    return (
      <main className="fl-page" data-testid="room-checking">
        <p className="fl-center">Looking for room {code}...</p>
      </main>
    );
  }
  if (phase.kind === 'join') {
    return <JoinRoom code={code} onJoined={(id) => setPhase({ kind: 'member', roomId: id })} />;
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
  return room.status === 'lobby' ? <Lobby /> : <Table />;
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
