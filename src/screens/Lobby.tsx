// The waiting room: the room code, who is here, Creepers on or off, the turn timer and Start. Everything it shows comes from
// the session store, which the lobby subscription keeps live. The server decides every rule; a refused
// Start or Leave shows the server's reason.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { callFunction, errorMessage, serverNow } from '../lib/api.ts';
import { canStart } from '../lib/hostPick.ts';
import { sessionStore, useSession } from '../state/session.ts';
import { Picture } from '../cards/Picture.tsx';
import { ErrorLine, useClock } from './shared.tsx';
import './screens.css';

type Timer = null | 60000 | 120000;

const TIMER_CHOICES: Array<{ label: string; value: Timer }> = [
  { label: 'Off', value: null },
  { label: '60 s', value: 60000 },
  { label: '120 s', value: 120000 },
];

function timerText(ms: number | null): string {
  return ms === null ? 'Off' : `${ms / 1000} s`;
}

export function Lobby() {
  const navigate = useNavigate();
  const room = useSession((s) => s.room);
  const players = useSession((s) => s.players);
  const online = useSession((s) => s.online);
  const me = useSession((s) => s.user);
  const [chosen, setChosen] = useState<Timer | undefined>(undefined);
  const [creeperChoice, setCreeperChoice] = useState<boolean | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const now = useClock();

  if (!room) return null;
  const present = players.filter((p) => !p.left);
  const mayStart = canStart(players, room.hostId, me, Math.max(now, serverNow()));
  const timer: Timer = chosen !== undefined ? chosen : ((room.turnTimerMs as Timer) ?? null);
  const creepers = creeperChoice ?? room.creepers;
  const link = `${window.location.origin}/r/${room.code}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Could not copy. Select the link and copy it by hand.');
    }
  }

  async function start() {
    if (!room) return;
    setBusy(true);
    setError(null);
    const result = await callFunction('start-game', { roomId: room.id, turnTimerMs: timer, creepers });
    setBusy(false);
    // On success the room turns 'playing' and the Room screen switches to the table.
    if (!result.ok) setError(errorMessage(result.error));
  }

  async function leave() {
    if (!room) return;
    setBusy(true);
    setError(null);
    const result = await callFunction('leave-room', { roomId: room.id });
    setBusy(false);
    if (!result.ok && result.error !== 'not-a-member') return setError(errorMessage(result.error));
    sessionStore.getState().reset();
    navigate('/');
  }

  return (
    <main className="fl-page" data-testid="lobby">
      <h1 className="fl-title fl-lobby__title">Waiting room</h1>
      <div className="fl-panel">
        <div className="fl-code-card">
          <div className="fl-code-line">
            <div>
              <div className="fl-label fl-label--caps">Room code</div>
              <div className="fl-code-badge" aria-label={`Room code ${room.code.split('').join(' ')}`}>
                {room.code}
              </div>
            </div>
            <button type="button" className="fl-btn fl-secondary" onClick={copy}>
              Copy link
            </button>
          </div>
          <p className={['fl-hint', copied && 'fl-hint--ok'].filter(Boolean).join(' ')} aria-live="polite">
            {copied ? 'Link copied' : 'Share the link or the code. Up to 8 players can sit down.'}
          </p>
        </div>

        <h2>At the table</h2>
        <ul className="fl-players">
          {[...present]
            .sort((a, b) => a.seat - b.seat)
            .map((p) => {
              const isOnline = online.has(p.userId);
              return (
                <li key={p.userId} className={['fl-player', p.userId === me && 'fl-player--me'].filter(Boolean).join(' ')} data-name={p.name}>
                  <span className="fl-seat">{p.seat + 1}</span>
                  <span className="fl-name">
                    {p.name}
                    {p.userId === me ? ' (you)' : ''}
                  </span>
                  {p.userId === room.hostId && (
                    <span className="fl-crown" role="img" aria-label="Host">
                      <Picture k="crown" />
                    </span>
                  )}
                  {/* The word is the label; the dot before it only repeats it. */}
                  <span className={isOnline ? 'fl-dot fl-on' : 'fl-dot'}>{isOnline ? 'Online' : 'Offline'}</span>
                </li>
              );
            })}
        </ul>

        {mayStart ? (
          <>
          <fieldset className="fl-timer-pick" role="radiogroup" aria-label="Creepers">
            <legend>Creepers</legend>
            {[{ label: 'On', value: true }, { label: 'Off', value: false }].map((c) => (
              <label key={c.label} className="fl-choice">
                <input type="radio" name="creepers" checked={creepers === c.value} onChange={() => setCreeperChoice(c.value)} />
                {c.label}
              </label>
            ))}
          </fieldset>
          <fieldset className="fl-timer-pick" role="radiogroup" aria-label="Turn timer">
            <legend>Turn timer</legend>
            {TIMER_CHOICES.map((c) => (
              <label key={c.label} className="fl-choice">
                <input
                  type="radio"
                  name="turn-timer"
                  checked={timer === c.value}
                  onChange={() => setChosen(c.value)}
                />
                {c.label}
              </label>
            ))}
          </fieldset>
          </>
        ) : (
          <p className="fl-hint">
            Creepers: {room.creepers ? 'On' : 'Off'}. Turn timer: {timerText(room.turnTimerMs)}. Waiting for the host to start.
          </p>
        )}

        <ErrorLine text={error} />
        <div className="fl-actions">
          {mayStart && (
            <button type="button" className="fl-btn fl-btn--grow" onClick={start} disabled={busy}>
              Start
            </button>
          )}
          <button type="button" className="fl-btn fl-secondary" onClick={leave} disabled={busy}>
            Leave
          </button>
        </div>
      </div>
    </main>
  );
}
