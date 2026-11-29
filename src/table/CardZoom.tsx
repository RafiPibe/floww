// A card shown large with its full rules text, over a darkened table. Escape or Close shuts it and gives the
// focus back to the card that opened it. A card from my hand can be played from here when it is playable.
import { useEffect, useId, useRef } from 'react';
import { Card } from '../cards/Card.tsx';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId } from '../../supabase/functions/_shared/rules/types.ts';

export interface CardZoomProps {
  id: CardId;
  wheel: boolean;
  /** Set for a card in my hand: undefined when playable, else the reason it is not. */
  hand?: { reason: string | undefined };
  onPlay: (id: CardId) => void;
  onClose: () => void;
}

export function CardZoom({ id, wheel, hand, onPlay, onClose }: CardZoomProps) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  // The focus starts on Close, so a stray Enter only closes the card and never plays it.
  const close = useRef<HTMLButtonElement>(null);
  const name = CARDS[id]?.name ?? id;
  const playable = hand !== undefined && hand.reason === undefined;

  useEffect(() => {
    close.current?.focus();
  }, []);

  // When the Play button goes (a new view made the card unplayable) while it had the focus, Close takes it.
  useEffect(() => {
    if (box.current && !box.current.contains(document.activeElement)) close.current?.focus();
  }, [playable]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      // Keep Tab inside the dialog.
      if (e.key === 'Tab' && box.current) {
        const items = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
        if (items.length === 0) return;
        const at = items.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
        e.preventDefault();
        items[next]!.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fl-zoom" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="fl-zoom__box" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="fl-zoom__title">{name}</h2>
        <Card id={id} size="large" wheel={wheel} />
        {hand && hand.reason && <p className="fl-zoom__reason">{hand.reason}</p>}
        <div className="fl-zoom__actions">
          {playable && (
            <button type="button" className="fl-turn-btn fl-turn-btn--end" onClick={() => onPlay(id)}>
              Play {name}
            </button>
          )}
          <button ref={close} type="button" className="fl-turn-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
