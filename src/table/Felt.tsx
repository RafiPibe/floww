// The middle of the table. At game start the Basic Rules sit alone in the middle and the Goal area waits for a
// Goal. Once a New Rule is in play the Basic Rules move to the Charter on the left, the New Rules get the
// middle, the Goal (two with Double Quest) sits to their right, and the deck and discard pile on the far right.
import type { CSSProperties } from 'react';
import { Card, CardBack } from '../cards/Card.tsx';
import type { CardId, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import { Movable } from './motion.tsx';
import type { OpenZoom } from './types.ts';

const BASIC_RULES_ID: CardId = 'basic-rules';

const w = (v: string) => ({ '--w': v }) as CSSProperties;

/** A tilt and nudge fixed by the card id, so a discarded card lies the same way on every render. */
export function scatter(id: CardId): CSSProperties {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  const pick = (n: number, span: number) => ((Math.abs(h >> n) % (span * 2 + 1)) - span);
  return { transform: `translate(${pick(0, 6)}px, ${pick(4, 4)}px) rotate(${pick(8, 14)}deg)` };
}

/** A face-up table card. It moves between places with its card id; the Basic Rules slide to the Charter that way. */
function TableCard({ id, width, wheel, onZoom, size = 'hand', shared = true, onOpen }: { id: CardId; width: string; wheel: boolean; onZoom: OpenZoom; size?: 'hand' | 'small'; shared?: boolean; onOpen?: () => void }) {
  return (
    <Movable id={id} shared={shared} arrive={shared}>
      <Card id={id} size={size} wheel={wheel} style={w(width)} onActivate={onOpen ?? (() => onZoom(id, 'table'))} />
    </Movable>
  );
}

export function Felt({ view, wheel, onZoom, onOpenDiscard }: { view: PlayerView; wheel: boolean; onZoom: OpenZoom; onOpenDiscard?: () => void }) {
  const start = view.rules.length === 0;
  const top = view.discard[view.discard.length - 1];
  // An Action reaches the pile from the Action overlay, which flies its own copy here.
  const topIsAction = top !== undefined && CARDS[top]?.type === 'action';
  const manyRules = view.rules.length > 3;
  // More than two rows of small cards: the area keeps two rows' height and scrolls.
  const scrollRules = view.rules.length > 8;
  return (
    <section className={['fl-felt', start && 'fl-felt--start', manyRules && 'fl-felt--crowded'].filter(Boolean).join(' ')} aria-label="Table">
      {start ? (
        <section className="fl-area fl-area--start" aria-label="The Rules">
          <span className="fl-area__label">The Rules</span>
          <TableCard id={BASIC_RULES_ID} width="var(--fl-basic-big-w)" wheel={wheel} onZoom={onZoom} />
          <span className="fl-area__note">New Rules will gather here</span>
        </section>
      ) : (
        <>
          <section className="fl-area" aria-label="Charter">
            <span className="fl-area__label">Charter</span>
            <TableCard id={BASIC_RULES_ID} width="var(--fl-charter-w)" wheel={wheel} onZoom={onZoom} />
          </section>
          <section className="fl-area fl-area--rules" aria-label="New Rules">
            <span className="fl-area__label">New Rules</span>
            <div
              className={['fl-area__cards', manyRules && 'fl-area__cards--many', scrollRules && 'fl-area__cards--scroll'].filter(Boolean).join(' ')}
              data-testid="rules-cards"
            >
              {view.rules.map((id) => (
                <TableCard key={id} id={id} width={manyRules ? 'var(--fl-rule-many-w)' : 'var(--fl-rule-w)'} wheel={wheel} onZoom={onZoom} />
              ))}
            </div>
          </section>
        </>
      )}
      <section className="fl-area fl-area--goal" aria-label={view.goals.length > 1 ? 'Goals' : 'Goal'}>
        <span className="fl-area__label">{view.goals.length > 1 ? 'Goals' : 'Goal'}</span>
        {view.goals.length === 0 ? (
          <div className="fl-area__empty">No Goal yet. Play one to set it.</div>
        ) : (
          <div className="fl-area__cards">
            {view.goals.map((id) => (
              <TableCard key={id} id={id} width={view.goals.length > 1 ? 'var(--fl-goal2-w)' : 'var(--fl-goal-w)'} wheel={wheel} onZoom={onZoom} />
            ))}
          </div>
        )}
      </section>
      <div className="fl-piles">
        <div className="fl-pile" data-anchor="deck">
          <CardBack size="small" style={w('var(--fl-pile-w)')} />
          <span>Deck {view.deckCount}</span>
        </div>
        <section className="fl-pile" aria-label="Discard" data-anchor="discard">
          {top ? (
            <div className="fl-pile__scatter">
              {/* The two cards below the top one peek out, as on a real discard pile. */}
              {view.discard.slice(-3, -1).map((id) => (
                <span key={id} className="fl-pile__under" style={scatter(id)} aria-hidden="true">
                  <Card id={id} size="small" wheel={wheel} style={w('var(--fl-pile-w)')} />
                </span>
              ))}
              <span className="fl-pile__top" style={scatter(top)}>
                <TableCard key={top} id={top} size="small" width="var(--fl-pile-w)" wheel={wheel} onZoom={onZoom} shared={!topIsAction} onOpen={onOpenDiscard} />
              </span>
            </div>
          ) : (
            <div className="fl-pile__empty">Empty</div>
          )}
          <span>Discard</span>
        </section>
      </div>
    </section>
  );
}
