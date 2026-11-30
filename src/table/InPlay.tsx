// My Keepers and Creepers, as chips that open large.
import { Card } from '../cards/Card.tsx';
import type { CardId } from '../../supabase/functions/_shared/rules/types.ts';
import { Movable } from './motion.tsx';
import type { OpenZoom } from './types.ts';

export function InPlay({ cards, wheel, onZoom }: { cards: CardId[]; wheel: boolean; onZoom: OpenZoom }) {
  return (
    <section className="fl-inplay" aria-label="In front of you">
      <span className="fl-label">In front of you</span>
      <div className="fl-chips">
        {cards.length === 0 && <span className="fl-muted">Nothing yet</span>}
        {cards.map((id) => (
          <Movable key={id} id={id}>
            <Card id={id} size="chip" wheel={wheel} onActivate={() => onZoom(id, 'table')} />
          </Movable>
        ))}
      </div>
    </section>
  );
}
