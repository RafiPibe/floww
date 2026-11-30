// Whose turn it is, the turn's numbers and the turn buttons (the turn ends from the table: EndTurnReady). Every number comes from the server's view and
// every button from its hints; nothing here works out a rule.
import { useEffect, useRef, useState } from 'react';
import type { Move, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

type Usable = PlayerView['hints']['usable'][number];

const USE_LABEL: Record<Usable, string> = {
  barter: 'Use Barter',
  'wandering-bard': 'Use Wandering Bard',
  'fortune-teller': 'Use Fortune Teller',
};

/**
 * True when my turn can only end: nothing left to play or choose. The middle of the table then says "End of
 * your turn" and counts down to the next player (EndTurnReady); there is no End turn button in the turn bar.
 */
export function endTurnReady(view: PlayerView): boolean {
  return view.turn.player === view.me && !view.ended && view.hints.canEndTurn && !view.hints.mustPlayRandom;
}

/** Seconds counted down before the turn ends by itself. */
export const END_COUNTDOWN = 3;

/**
 * "End of your turn" over the bottom of the table while endTurnReady holds. It counts 3, 2, 1 and ends the turn.
 * With an optional rule still usable (Wandering Bard, Fortune Teller) it waits for the player instead, with an
 * End turn button, so the countdown never takes that choice away.
 */
export function EndTurnReady({ view, busy, onMove }: { view: PlayerView; busy: boolean; onMove: (m: Move) => void }) {
  if (!endTurnReady(view)) return null;
  if (view.hints.usable.length > 0) {
    return (
      <div className="fl-end-ready">
        <span className="fl-end-ready__title">End of your turn</span>
        <span className="fl-end-ready__note">Use a rule first, or</span>
        <button type="button" className="fl-turn-btn fl-turn-btn--end fl-turn-btn--ready" disabled={busy} onClick={() => onMove({ type: 'end-turn' })}>
          End turn
        </button>
      </div>
    );
  }
  // A new view restarts the count (a choice or a draw may have changed the turn).
  return <EndCountdown key={view.version} busy={busy} onEnd={() => onMove({ type: 'end-turn' })} />;
}

function EndCountdown({ busy, onEnd }: { busy: boolean; onEnd: () => void }) {
  const [left, setLeft] = useState(END_COUNTDOWN);
  const sent = useRef(false);
  useEffect(() => {
    if (left > 0) {
      const timer = setTimeout(() => setLeft((n) => n - 1), 1000);
      return () => clearTimeout(timer);
    }
    if (!sent.current && !busy) {
      sent.current = true;
      onEnd();
    }
  }, [left, busy, onEnd]);
  return (
    <div className="fl-end-ready" data-testid="end-countdown">
      <span className="fl-end-ready__title" role="status">End of your turn</span>
      <span className="fl-end-ready__count" aria-hidden="true">{Math.max(left, 1)}</span>
    </div>
  );
}

export function StatusBar({ view, busy, onMove }: { view: PlayerView; busy: boolean; onMove: (m: Move) => void }) {
  const mine = view.turn.player === view.me;
  const who = view.players.find((p) => p.id === view.turn.player)?.name ?? 'Someone';
  const limit = view.turn.playLimit === 'all' ? 'All' : String(view.turn.playLimit);
  return (
    <section className="fl-status" aria-label="Turn" aria-busy={busy || undefined}>
      <span className={['fl-status__who', mine && 'fl-status__who--mine'].filter(Boolean).join(' ')}>
        {view.ended ? 'The game is over' : mine ? 'Your turn' : `${who}'s turn`}
      </span>
      <span className="fl-pill">Draw {view.turn.drawCount}</span>
      <span className="fl-pill">Play {limit}</span>
      <span className="fl-pill">Played {view.turn.plays} of {limit}</span>
      {view.limits.hand !== null && <span className="fl-pill fl-pill--limit">Hand limit {view.limits.hand}</span>}
      {view.limits.keeper !== null && <span className="fl-pill fl-pill--limit">Keeper limit {view.limits.keeper}</span>}
      {view.hints.mustPlayRandom && (
        <button type="button" className="fl-turn-btn" disabled={busy} onClick={() => onMove({ type: 'play-random' })}>
          Play a random card
        </button>
      )}
      {view.hints.usable.map((rule) => (
        <button key={rule} type="button" className="fl-turn-btn fl-turn-btn--rule" disabled={busy} onClick={() => onMove({ type: 'use', rule })}>
          {USE_LABEL[rule]}
        </button>
      ))}
    </section>
  );
}
