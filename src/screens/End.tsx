// The End screen: who won and with which cards, or that too few players were left. The host (or the
// server's pick when the host is gone, the same rule as Start) sees Rematch; a rematch moves everyone back to
// the Table through Realtime, because the room's current game changes. Leave needs no confirm here: the
// game is already over.
import { useState } from 'react';
import { Card } from '../cards/Card.tsx';
import { callFunction, errorMessage, serverNow } from '../lib/api.ts';
import { canStart } from '../lib/hostPick.ts';
import { sessionStore, useSession } from '../state/session.ts';
import { typeColor } from '../theme.ts';
import { winningCards } from '../table/winningCards.ts';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId } from '../../supabase/functions/_shared/rules/types.ts';
import { ErrorLine, useClock } from './shared.tsx';
import './screens.css';

const WHEEL: CardId = 'r-fortunes-wheel';

function TypeWord({ type, children }: { type: 'goal' | 'keeper' | 'creeper'; children: string }) {
  return <span style={{ color: typeColor(type) }}>{children}</span>;
}

export interface EndProps {
  /** Called after leaving, once the store is cleared. */
  onLeft: () => void;
}

export function End({ onLeft }: EndProps) {
  const room = useSession((s) => s.room);
  const players = useSession((s) => s.players);
  const me = useSession((s) => s.user);
  const view = useSession((s) => s.view);
  const now = useClock();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!room || !view) return null;
  const wheel = view.rules.includes(WHEEL);
  const won = view.ended === 'win' && view.winner !== null;
  const mine = view.winner === view.me;
  const winnerName = view.players.find((p) => p.id === view.winner)?.name ?? 'Someone';
  const mayRematch = canStart(players, room.hostId, me, Math.max(now, serverNow()));
  // Players who left are gone for good (a finished room takes no new members), so with fewer than 2 still
  // here a rematch cannot start. The button stays, as the design asks, but waits.
  const tooFew = players.filter((p) => !p.left).length < 2;
  const cards = won ? winningCards(view) : [];
  const withCreeper = cards.some((id) => CARDS[id]?.type === 'creeper');
  // Double Quest: two Goals and the view does not say which one was met, so both are shown.
  const quest = view.goals.length > 1;

  async function rematch() {
    if (!room) return;
    setBusy(true);
    setError(null);
    const result = await callFunction('rematch', { roomId: room.id });
    setBusy(false);
    // On success the room's current game changes and the Room screen goes back to the Table.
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
    onLeft();
  }

  return (
    <main className="fl-page fl-end" data-testid="end" data-ended={view.ended ?? undefined}>
      <h1 className="fl-title fl-end__title">{won ? (mine ? 'You win!' : `${winnerName} wins!`) : 'Not enough players left'}</h1>
      <p className="fl-tagline">
        {won ? `Room ${room.code}` : 'Too few players were left, so the game ended with no winner.'}
      </p>
      <div className={won ? 'fl-panel fl-end__panel' : 'fl-panel'}>
        {won && (
          <div className="fl-end__groups">
            {view.goals.length > 0 && (
              <section className="fl-end__group" aria-labelledby="fl-end-goal">
                <h2 id="fl-end-goal">
                  {quest ? (
                    <>
                      <TypeWord type="goal">Goals</TypeWord> in play
                    </>
                  ) : (
                    <>
                      Winning <TypeWord type="goal">Goal</TypeWord>
                    </>
                  )}
                </h2>
                {quest && <p className="fl-hint">One of these Goals was met.</p>}
                <ul className="fl-end__cards">
                  {view.goals.map((id) => (
                    <li key={id}>
                      <Card id={id} size="hand" wheel={wheel} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {cards.length > 0 && (
              <section className="fl-end__group" aria-labelledby="fl-end-keepers">
                <h2 id="fl-end-keepers">
                  {mine ? 'Your' : `${winnerName}'s`} <TypeWord type="keeper">Keepers</TypeWord>
                  {withCreeper && (
                    <>
                      {' and '}
                      <TypeWord type="creeper">Creepers</TypeWord>
                    </>
                  )}
                </h2>
                <ul className="fl-end__cards">
                  {cards.map((id) => (
                    <li key={id}>
                      <Card id={id} size="small" wheel={wheel} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {tooFew ? (
          <p className="fl-hint fl-end__wait">A rematch needs at least 2 players. Start a new room from Home.</p>
        ) : (
          !mayRematch && <p className="fl-hint fl-end__wait">Waiting for the host to start a rematch</p>
        )}
        <ErrorLine text={error} />
        <div className="fl-actions fl-end__actions">
          {mayRematch && (
            <button type="button" className="fl-btn" onClick={rematch} disabled={busy || tooFew}>
              Rematch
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
