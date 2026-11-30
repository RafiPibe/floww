// The whole discard pile, newest first, over a darkened table. It opens from the pile on the felt. Escape or
// Close shuts it and gives the focus back to the pile, as the card zoom does.
import { useEffect, useId, useRef } from 'react';
import { Card } from '../cards/Card.tsx';
import type { CardId } from '../../supabase/functions/_shared/rules/types.ts';

export function DiscardView({ cards, wheel, onClose }: { cards: CardId[]; wheel: boolean; onClose: () => void }) {
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    close.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
      // Close is the only control, so Tab stays on it.
      if (e.key === 'Tab') {
        e.preventDefault();
        close.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const newestFirst = [...cards].reverse();
  return (
    <div className="fl-zoom fl-discard-view" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="fl-discard-view__box" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="fl-discard-view__head">
          <h2 id={titleId} className="fl-discard-view__title">
            Discard pile <span>{cards.length} {cards.length === 1 ? 'card' : 'cards'}, newest first</span>
          </h2>
          <button ref={close} type="button" className="fl-turn-btn" onClick={onClose}>
            Close
          </button>
        </div>
        <ul className="fl-discard-view__cards" aria-label="Discarded cards">
          {newestFirst.map((id) => (
            <li key={id}>
              <Card id={id} size="hand" wheel={wheel} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
