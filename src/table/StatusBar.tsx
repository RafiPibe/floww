// Whose turn it is, the turn's numbers and the turn buttons. Every number comes from the server's view and
// every button from its hints; nothing here works out a rule.
import type { Move, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

type Usable = PlayerView['hints']['usable'][number];

const USE_LABEL: Record<Usable, string> = {
  barter: 'Use Barter',
  'wandering-bard': 'Use Wandering Bard',
  'fortune-teller': 'Use Fortune Teller',
};

/**
 * True when my turn can only end: nothing left to play or choose. End turn then leaves the turn bar for a big
 * button in the middle of the table (EndTurnReady), so the player sees the turn is done.
 */
export function endTurnReady(view: PlayerView): boolean {
  return view.turn.player === view.me && !view.ended && view.hints.canEndTurn && !view.hints.mustPlayRandom;
}

/** The big End turn button over the bottom of the table, shown while endTurnReady holds. */
export function EndTurnReady({ view, busy, onMove }: { view: PlayerView; busy: boolean; onMove: (m: Move) => void }) {
  if (!endTurnReady(view)) return null;
  return (
    <div className="fl-end-ready">
      <span className="fl-end-ready__note">No plays left</span>
      <button type="button" className="fl-turn-btn fl-turn-btn--end fl-turn-btn--ready" disabled={busy} onClick={() => onMove({ type: 'end-turn' })}>
        End turn
      </button>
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
      {mine && !view.ended && !endTurnReady(view) && (
        <button
          type="button"
          className="fl-turn-btn fl-turn-btn--end"
          disabled={busy || !view.hints.canEndTurn}
          title={view.hints.canEndTurn ? undefined : 'You still have plays or a choice to make'}
          onClick={() => onMove({ type: 'end-turn' })}
        >
          End turn
        </button>
      )}
    </section>
  );
}
