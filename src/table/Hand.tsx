// My hand, fanned. Tab moves from card to card, Enter plays the focused card, Space or a click opens it large.
// Cards the server does not list as playable stay focusable and show why they cannot be played.
import type { CSSProperties, KeyboardEvent, RefObject } from 'react';
import { Card } from '../cards/Card.tsx';
import type { CardId, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { Movable } from './motion.tsx';
import { disabledReason } from './reasons.ts';
import type { OpenZoom } from './types.ts';

/** Tilt in degrees and drop in px for card i of n, so the hand fans out like one held in a hand. */
function fan(i: number, n: number): CSSProperties {
  const off = i - (n - 1) / 2;
  const step = n > 7 ? 2.5 : 4;
  const tilt = Math.max(-14, Math.min(14, off * step));
  const drop = Math.min(24, off * off * (n > 7 ? 1 : 2.5));
  return { '--tilt': `${tilt}deg`, '--drop': `${drop}px` } as CSSProperties;
}

export function Hand({ view, wheel, onPlay, onZoom, regionRef }: { view: PlayerView; wheel: boolean; onPlay: (id: CardId) => void; onZoom: OpenZoom; regionRef?: RefObject<HTMLElement | null> }) {
  const n = view.hand.length;
  return (
    // tabIndex -1 lets the table move the focus here when the last card has been played.
    <section ref={regionRef} className="fl-hand" aria-label="Your hand" tabIndex={-1}>
      {n === 0 && <span className="fl-muted">Your hand is empty</span>}
      {view.hand.map((id, i) => {
        const reason = disabledReason(view, id);
        const onKeyDown = (e: KeyboardEvent) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (!reason) onPlay(id);
          } else if (e.key === ' ' || e.key === 'Spacebar') {
            e.preventDefault();
            onZoom(id, 'hand');
          }
        };
        return (
          <div
            // Card ids are unique, so a played card leaves without remounting the cards after it.
            key={id}
            className="fl-hand__slot"
            style={fan(i, n)}
            onKeyDown={onKeyDown}
            // A disabled card button has no click handler of its own, so its click opens the zoom here.
            onClick={reason ? () => onZoom(id, 'hand') : undefined}
          >
            <Movable id={id}>
              <Card id={id} size="hand" wheel={wheel} style={{ '--w': 'var(--fl-hand-w)' } as CSSProperties} disabledReason={reason} onActivate={() => onZoom(id, 'hand')} />
            </Movable>
          </div>
        );
      })}
    </section>
  );
}
