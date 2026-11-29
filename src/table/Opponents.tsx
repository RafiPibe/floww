// The other players: a round badge with their initial, their name, how many cards they hold, and chips for
// the Keepers and Creepers in front of them.
import { Card } from '../cards/Card.tsx';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import type { OpenZoom } from './types.ts';

export function Opponents({ view, online, wheel, onZoom }: { view: PlayerView; online: Set<string>; wheel: boolean; onZoom: OpenZoom }) {
  const others = view.players.filter((p) => p.id !== view.me);
  return (
    <section className="fl-opponents" aria-label="Other players">
      {others.map((p) => {
        const theirTurn = view.turn.player === p.id && !view.ended;
        const count = `${p.handCount} ${p.handCount === 1 ? 'card' : 'cards'}`;
        const state = p.removed ? 'left the game' : theirTurn ? 'their turn' : online.has(p.id) ? null : 'away';
        const label = [p.name, count, state].filter(Boolean).join(', ');
        return (
          <div
            key={p.id}
            role="group"
            aria-label={label}
            className={['fl-opponent', theirTurn && 'fl-opponent--turn', p.removed && 'fl-opponent--removed'].filter(Boolean).join(' ')}
          >
            <span className="fl-opponent__badge" aria-hidden="true">
              {p.name.trim().charAt(0).toUpperCase() || '?'}
            </span>
            <div className="fl-opponent__info">
              <div className="fl-opponent__line">
                <span className="fl-opponent__name">{p.name}</span>
                <span className="fl-opponent__count">{count}</span>
                {state && <span className="fl-opponent__state">{state === 'their turn' ? 'Playing' : state === 'away' ? 'Away' : 'Left'}</span>}
              </div>
              <div className="fl-chips">
                {p.inPlay.map((id) => (
                  <Card key={id} id={id} size="chip" wheel={wheel} onActivate={() => onZoom(id, 'table')} />
                ))}
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
