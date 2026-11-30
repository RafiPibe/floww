// My hand, fanned. Tab moves from card to card, Enter plays the focused card, Space or a click opens it large.
// Cards the server does not list as playable stay focusable and show why they cannot be played.
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { Card } from '../cards/Card.tsx';
import type { CardId, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { Movable } from './motion.tsx';
import { disabledReason } from './reasons.ts';
import type { OpenZoom } from './types.ts';

/** Tilt in degrees and drop in px for card i of n, so the hand fans out like one held in a hand. */
function fan(i: number, n: number): CSSProperties {
  const off = i - (n - 1) / 2;
  // The outer cards drop and tilt; both are kept small enough that the outermost corner stays inside the
  // hand's and the table's bottom padding, so the fan never makes the page scroll.
  const step = n >= MANY_CARDS ? 0.8 : n > 7 ? 2.5 : n > 5 ? 3 : 4;
  const tilt = Math.max(-14, Math.min(14, off * step));
  const drop = Math.min(n >= MANY_CARDS ? 10 : 12, off * off * (n >= MANY_CARDS ? 0.3 : n > 7 ? 1 : n > 5 ? 1.5 : 2.5));
  return { '--tilt': `${tilt}deg`, '--drop': `${drop}px` } as CSSProperties;
}

/** From this many cards the fan is flatter and each card may shrink to a narrower slice. */
export const MANY_CARDS = 10;

/**
 * True when the cards do not fit even at their narrowest slice, so the hand scrolls sideways. The hand only
 * scrolls then, because a scrolling box also clips upward and would cut off the reason tooltip.
 */
function useOverflow(ref: RefObject<HTMLElement | null>, n: number): boolean {
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const check = () => {
      // Measured without the scroll mode, which keeps the same width; a 1 px margin covers rounding.
      setOver(el.scrollWidth > el.clientWidth + 1);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, n]);
  return over;
}

export function Hand({ view, wheel, onPlay, onZoom, regionRef }: { view: PlayerView; wheel: boolean; onPlay: (id: CardId) => void; onZoom: OpenZoom; regionRef?: RefObject<HTMLElement | null> }) {
  const n = view.hand.length;
  const own = useRef<HTMLElement | null>(null);
  const ref = regionRef ?? own;
  const scroll = useOverflow(ref, n);
  return (
    // tabIndex -1 lets the table move the focus here when the last card has been played.
    <section
      ref={ref}
      className={['fl-hand', scroll && 'fl-hand--scroll'].filter(Boolean).join(' ')}
      aria-label="Your hand"
      tabIndex={-1}
      data-many={n >= MANY_CARDS ? 'true' : undefined}
    >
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
