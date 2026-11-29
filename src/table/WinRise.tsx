// The win sequence: the winning Goal and the winner's Keepers rise from the table to the centre, then
// onDone tells the table that the End screen may take over. Under reduced motion the cards only fade in and
// onDone comes after a short pause.
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { animate, m, useMotionValue } from 'framer-motion';
import { Card } from '../cards/Card.tsx';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { FADE_S, MOVE_S, offsetBetween, useTableMotion } from './motion.tsx';
import { winningCards } from './winningCards.ts';

/** Seconds between one rising card and the next. */
const STAGGER_S = 0.08;
/** How long the risen cards stay before onDone, in ms. */
export const WIN_HOLD_MS = 800;
/** Under reduced motion: the fade, then onDone. */
export const WIN_REDUCED_MS = 320;

/**
 * The cards that rise: every Goal on the table, then the winner's winning cards (their Keepers and a Creeper
 * that a Goal names; other Creepers stay behind). The End screen shows the same cards.
 */
export function risingCards(view: PlayerView): CardId[] {
  return [...view.goals, ...winningCards(view)];
}

function RiseCard({ id, index, wheel }: { id: CardId; index: number; wheel: boolean }) {
  const { reduced } = useTableMotion();
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(1);
  const opacity = useMotionValue(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const delay = reduced ? 0 : index * STAGGER_S;
    const anims = [animate(opacity, 1, { duration: reduced ? FADE_S : MOVE_S * 0.6, delay })];
    // The card leaves its place on the table (Goal area or the winner's row) for the centre.
    const from = reduced ? null : document.querySelector(`[data-card-id="${id}"]`);
    if (from) {
      const { dx, dy } = offsetBetween(from, el);
      x.set(dx);
      y.set(dy);
      scale.set(0.5);
      const t = { duration: MOVE_S + 0.07, delay, ease: [0.22, 0.8, 0.3, 1] as const };
      anims.push(animate(x, 0, t), animate(y, 0, t), animate(scale, 1, t));
    }
    return () => anims.forEach((a) => a.stop());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const isGoal = CARDS[id]?.type === 'goal';
  return (
    <m.div
      ref={ref}
      className={['fl-rise__card', isGoal && 'fl-rise__card--goal'].filter(Boolean).join(' ')}
      data-motion={reduced ? 'fade' : 'move'}
      style={reduced ? { opacity } : { x, y, scale, opacity }}
    >
      <Card id={id} size="hand" wheel={wheel} style={{ '--w': isGoal ? 'var(--fl-rise-goal-w)' : 'var(--fl-rise-w)' } as CSSProperties} />
    </m.div>
  );
}

export function WinRise({ view, wheel, onDone }: { view: PlayerView; wheel: boolean; onDone: () => void }) {
  const { reduced } = useTableMotion();
  const cards = risingCards(view);
  const name = view.players.find((p) => p.id === view.winner)?.name ?? 'Someone';
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const ms = reduced ? WIN_REDUCED_MS : (MOVE_S + STAGGER_S * cards.length) * 1000 + WIN_HOLD_MS;
    const timer = setTimeout(() => done.current(), ms);
    return () => clearTimeout(timer);
    // Once per win.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <m.div
      className="fl-rise"
      data-testid="win-rise"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: FADE_S }}
    >
      {/* Not a live region: the log line "<name> wins!" is read by the table's live region. */}
      <p className="fl-rise__title">{name} wins!</p>
      <div className="fl-rise__cards">
        {cards.map((id, i) => (
          <RiseCard key={id} id={id} index={i} wheel={wheel} />
        ))}
      </div>
    </m.div>
  );
}
