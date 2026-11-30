// The front door: a name, then either a new room or a room code.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { callFunction, errorMessage } from '../lib/api.ts';
import { findCurrentRoom } from '../lib/realtime.ts';
import { supabaseConfigError } from '../lib/supabase.ts';
import { CODE_LENGTH, CandleMark, ErrorLine, NameField, NAME_MAX, cleanCode, useRememberedName } from './shared.tsx';
import { HowToPlay } from '../table/HowToPlay.tsx';
import './screens.css';

export function Home() {
  const navigate = useNavigate();
  const [name, setName] = useRememberedName();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const codeId = useId();
  // The How to play guide; the focus goes back to its button when it closes.
  const [helpOpen, setHelpOpen] = useState(false);
  const helpButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    findCurrentRoom()
      .then((room) => {
        if (!cancelled) setCurrent(room?.code ?? null);
      })
      .catch(() => {
        // Offline or not configured: there is simply no way back to show.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const trimmed = name.trim();
  const nameOk = trimmed.length >= 1 && trimmed.length <= NAME_MAX;

  async function create(e?: FormEvent) {
    e?.preventDefault();
    if (!nameOk) return setError(errorMessage('bad-name'));
    setBusy(true);
    setError(null);
    const result = await callFunction<{ roomId: string; code: string }>('create-room', { name: trimmed });
    setBusy(false);
    if (!result.ok) return setError(errorMessage(result.error));
    navigate(`/r/${result.data.code}`);
  }

  async function join(e?: FormEvent) {
    e?.preventDefault();
    if (!nameOk) return setError(errorMessage('bad-name'));
    if (code.length !== CODE_LENGTH) return setError(errorMessage('not-found'));
    setBusy(true);
    setError(null);
    const result = await callFunction<{ roomId: string }>('join-room', { code, name: trimmed });
    setBusy(false);
    if (!result.ok) return setError(errorMessage(result.error));
    navigate(`/r/${code}`);
  }

  return (
    <main className="fl-page" data-testid="home">
      <div className="fl-hero">
        <CandleMark size={44} className="fl-candle-mark" />
        <h1 className="fl-title">Floww</h1>
        <p className="fl-tagline">Gather round. The rules are about to change.</p>
        <div className="fl-ornament" aria-hidden="true" />
      </div>
      <div className="fl-panel">
        {supabaseConfigError && <p className="fl-error">{supabaseConfigError}</p>}
        {/* Enter in the name field joins when a whole code is typed, and otherwise creates a room. */}
        <NameField value={name} onChange={setName} onEnter={() => void (busy ? undefined : code.length === CODE_LENGTH ? join() : create())} />
        <form onSubmit={create}>
          <button type="submit" className="fl-btn fl-btn--block" disabled={busy}>
            Create room
          </button>
        </form>
        <div className="fl-divider-row" role="separator">
          <span>or join a table</span>
        </div>
        <form className="fl-row" onSubmit={join}>
          <div className="fl-field">
            <label htmlFor={codeId}>Room code</label>
            <input
              id={codeId}
              className="fl-input fl-code"
              value={code}
              placeholder="ABCDE"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              onChange={(e) => setCode(cleanCode(e.target.value))}
            />
          </div>
          <button type="submit" className="fl-btn fl-secondary" disabled={busy}>
            Join room
          </button>
        </form>
        <ErrorLine text={error} />
      </div>
      <button ref={helpButton} type="button" className="fl-link fl-link-pill fl-home-help" onClick={() => setHelpOpen(true)}>
        How to play
      </button>
      {helpOpen && (
        <HowToPlay
          onClose={() => {
            setHelpOpen(false);
            helpButton.current?.focus();
          }}
        />
      )}
      {current && (
        <Link className="fl-link fl-link-pill" to={`/r/${current}`}>
          Back to your room {current}
        </Link>
      )}
    </main>
  );
}
