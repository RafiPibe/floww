// The other players: a round badge with their initial, their name, how many cards they hold, and chips for
// the Keepers and Creepers in front of them. A player who has sent no heartbeat for more than 10 minutes
// during a game gets a Remove button; the server checks the time again before it removes anyone.
import { useMemo, type CSSProperties } from 'react';
import { Card } from '../cards/Card.tsx';
import { useSession } from '../state/session.ts';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { useServerTime } from './clock.ts';
import { Movable } from './motion.tsx';
import type { OpenZoom } from './types.ts';

/** A player silent for longer than this may be removed (design 8.5). */
export const REMOVE_AFTER_MS = 10 * 60 * 1000;

/**
 * The ids of the other players I may offer to remove now: the game is running, the player is still in it, and
 * their room row's last heartbeat is more than 10 minutes old by the server's clock.
 */
export function useRemovable(view: PlayerView | null): Set<string> {
  const players = useSession((s) => s.players);
  const running = useSession((s) => s.room?.status === 'playing') && view !== null && !view.ended;
  const ids = useServerTime((now) => {
    if (!running || !view) return '';
    return view.players
      .filter((p) => p.id !== view.me && !p.removed)
      .filter((p) => {
        const row = players.find((r) => r.userId === p.id);
        return row !== undefined && now - row.lastSeen > REMOVE_AFTER_MS;
      })
      .map((p) => p.id)
      .join(',');
  });
  return useMemo(() => new Set(ids ? ids.split(',') : []), [ids]);
}

export interface OpponentsProps {
  view: PlayerView;
  online: Set<string>;
  wheel: boolean;
  onZoom: OpenZoom;
  /** Players who may be removed now. */
  removable?: Set<string>;
  /** Players whose removal is being sent. */
  removing?: Set<string>;
  onRemove?: (id: string) => void;
  /** Names and counts only, without the chips: the collapsed strip on tablets and phones. */
  compact?: boolean;
  /** Seat the players around the arena table: left side, along the top, right side (desktop). */
  seated?: boolean;
  id?: string;
}

export type Side = 'left' | 'top' | 'right';

/** At most this many backs are drawn in a hand fan; the count beside it says the rest. */
export const MAX_BACKS = 12;

/** Cards held at the table are drawn up to this many; the count in the banner says the rest. */
export const MAX_HELD = 10;

/**
 * A seated player's hidden hand, fanned out from behind their banner onto the felt, toward the middle of the
 * table, as if they held it. Decoration only, like HandBacks.
 */
function HeldHand({ count, side }: { count: number; side: Side }) {
  const n = Math.min(count, MAX_HELD);
  if (n === 0) return null;
  return (
    <span className={`fl-held fl-held--${side}`} aria-hidden="true" data-testid="held-hand">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="fl-held__card" style={{ '--tilt': `${(i - (n - 1) / 2) * 8}deg` } as CSSProperties} />
      ))}
    </span>
  );
}

/** A player's hidden hand as a small fan of card backs. Decoration only: the count is read out instead. */
function HandBacks({ count }: { count: number }) {
  const n = Math.min(count, MAX_BACKS);
  if (n === 0) return null;
  return (
    <span className="fl-backs" aria-hidden="true" data-testid="hand-backs">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="fl-backs__card" style={{ '--tilt': `${(i - (n - 1) / 2) * 6}deg` } as CSSProperties} />
      ))}
    </span>
  );
}

/**
 * Seats for the other players, in turn order from the player after me: up the left side, along the top, down
 * the right side. A single opponent sits across the table; two face each other on the sides. Up to five, each
 * side holds one; six or seven (a 7 or 8 player game) put two on each side, so the top keeps at most three.
 */
export function seatPlayers<T extends { id: string }>(players: T[], me: string): Record<Side, T[]> {
  const at = players.findIndex((p) => p.id === me);
  const others = at < 0 ? players : [...players.slice(at + 1), ...players.slice(0, at)];
  if (others.length === 1) return { left: [], top: others, right: [] };
  const side = others.length >= 6 ? 2 : 1;
  // The left side fills from the bottom (nearest me) up, so turn order runs clockwise round the table.
  return { left: others.slice(0, side).reverse(), top: others.slice(side, -side), right: others.slice(-side) };
}

export function Opponents({ view, online, wheel, onZoom, removable, removing, onRemove, compact = false, seated = false, id }: OpponentsProps) {
  const others = view.players.filter((p) => p.id !== view.me);
  const renderPlayer = (p: PlayerView['players'][number], side?: Side) => {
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
            {side && <HeldHand count={p.handCount} side={side} />}
            {/* The badge is where cards from this player's hidden hand fly in from. */}
            <span className="fl-opponent__badge" aria-hidden="true" data-anchor={`player:${p.id}`}>
              {p.name.trim().charAt(0).toUpperCase() || '?'}
            </span>
            <div className="fl-opponent__info">
              <div className="fl-opponent__line">
                <span className="fl-opponent__name">{p.name}</span>
                <span className="fl-opponent__hand">
                  {!side && <HandBacks count={p.handCount} />}
                  <span className="fl-opponent__count">{count}</span>
                </span>
                {compact && p.inPlay.length > 0 && <span className="fl-opponent__count">{p.inPlay.length} in play</span>}
                {state && <span className="fl-opponent__state">{state === 'their turn' ? 'Playing' : state === 'away' ? 'Away' : 'Left'}</span>}
                {onRemove && removable?.has(p.id) && (
                  <button
                    type="button"
                    className="fl-remove-btn"
                    aria-label={`Remove ${p.name} from the game`}
                    title={`${p.name} has been gone for more than 10 minutes`}
                    disabled={removing?.has(p.id)}
                    onClick={() => onRemove(p.id)}
                  >
                    Remove
                  </button>
                )}
              </div>
              {!compact && (
                <div className="fl-chips">
                  {p.inPlay.map((id) => (
                    <Movable key={id} id={id}>
                      <Card id={id} size="chip" wheel={wheel} onActivate={() => onZoom(id, 'table')} />
                    </Movable>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
  };
  const cls = ['fl-opponents', compact && 'fl-opponents--compact', seated && 'fl-opponents--seated'].filter(Boolean).join(' ');
  if (seated) {
    const seats = seatPlayers(view.players, view.me);
    return (
      <section id={id} className={cls} aria-label="Other players" data-count={others.length}>
        {(['left', 'top', 'right'] as const).map((side) => seats[side].length > 0 && (
          <div key={side} className={`fl-seat fl-seat--${side}`} data-count={seats[side].length}>{seats[side].map((p) => renderPlayer(p, side))}</div>
        ))}
      </section>
    );
  }
  return (
    <section id={id} className={cls} aria-label="Other players" data-count={others.length}>
      {others.map((p) => renderPlayer(p))}
    </section>
  );
}
