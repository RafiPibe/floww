// The Action overlay. When anyone plays an Action, every player sees it large in the centre over a darkened
// table ("Ben plays an Action") while it resolves; when it is done the card flies to the discard pile. An
// Action that resolves at once (no prompt) is in the discard pile in the very next view, so the overlay also
// opens for a played Action that lands straight on the pile, and holds it for a moment. The overlay never
// takes input and sits below prompts, the waiting banner, the notice and the zoom; the view stays the truth.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, type Variants } from 'framer-motion';
import { Card } from '../cards/Card.tsx';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { play } from '../sound/sound.ts';
import { FADE_S, MOVE_S, offsetBetween, overlayMotion, takeLastRect, useTableMotion } from './motion.tsx';

/** How long the overlay stays at least, once opened, after the Action has left the resolving list. */
export const ACTION_HOLD_MS = 1200;

export interface ShownAction {
  /** The resolving Actions, oldest first; the last one is shown large. */
  cards: CardId[];
  /** The turn player's name. */
  player: string;
  openedAt: number;
  key: string;
}

/**
 * What the overlay shows for a new view, given the previous view and what it showed. Resolving Actions are
 * shown as they are; a played Action that went straight to the discard pile opens it too; an ended game
 * closes it. Otherwise it keeps what it showed until its hold time has passed.
 */
export function nextShown(prev: PlayerView | null, view: PlayerView, shown: ShownAction | null, now: number): ShownAction | null {
  if (view.ended) return null;
  const player = view.players.find((p) => p.id === view.turn.player)?.name ?? 'Someone';
  if (view.resolving.length > 0) {
    const key = view.resolving.join(',');
    if (shown && shown.key === key) return shown;
    return { cards: [...view.resolving], player, openedAt: now, key };
  }
  if (prev) {
    const top = view.discard[view.discard.length - 1];
    const playedNow =
      top !== undefined &&
      top !== prev.discard[prev.discard.length - 1] &&
      CARDS[top]?.type === 'action' &&
      !prev.resolving.includes(top) &&
      view.turn.player === prev.turn.player &&
      view.turn.plays > prev.turn.plays;
    if (playedNow) return { cards: [top], player, openedAt: now, key: `${top}@${view.version}` };
  }
  return shown;
}

/**
 * The big card. A card I just played flies here from the place it left in my hand; a card from a hidden hand
 * grows in. On close it flies to the discard pile. Under reduced motion it only fades.
 */
function MainCard({ id, wheel }: { id: CardId; wheel: boolean }) {
  const { reduced } = useTableMotion();
  const ref = useRef<HTMLDivElement>(null);
  const m = overlayMotion(reduced);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(1);
  const opacity = useMotionValue(0);

  useLayoutEffect(() => {
    const el = ref.current;
    const from = takeLastRect(id);
    if (!el) return;
    if (reduced) {
      const a = animate(opacity, 1, { duration: FADE_S });
      return () => a.stop();
    }
    const box = el.getBoundingClientRect();
    if (from && box.width > 0) {
      x.set(from.left + from.width / 2 - (box.left + box.width / 2));
      y.set(from.top + from.height / 2 - (box.top + box.height / 2));
      scale.set(from.width / box.width);
      opacity.set(1);
    } else {
      scale.set(0.7);
    }
    const t = m.transition;
    const anims = [animate(x, 0, t), animate(y, 0, t), animate(scale, 1, t), animate(opacity, 1, { duration: FADE_S })];
    return () => anims.forEach((a) => a.stop());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const variants: Variants = {
    away: () => {
      const pile = document.querySelector('[data-anchor="discard"]');
      const el = ref.current;
      if (reduced || !pile || !el) return { opacity: 0, transition: { duration: FADE_S } };
      const { dx, dy } = offsetBetween(pile, el);
      return { x: dx, y: dy, scale: 0.3, opacity: 0.2, transition: { duration: MOVE_S, ease: 'easeIn' } };
    },
  };
  return (
    <motion.div
      ref={ref}
      className="fl-action__main"
      data-testid="action-main"
      data-motion={reduced ? 'fade' : 'move'}
      style={reduced ? { opacity } : { x, y, scale, opacity }}
      exit="away"
      variants={variants}
    >
      <Card id={id} size="large" wheel={wheel} style={{ '--w': 'var(--fl-action-w)' } as CSSProperties} />
    </motion.div>
  );
}

export function ActionOverlay({ view, wheel }: { view: PlayerView; wheel: boolean }) {
  const { reduced } = useTableMotion();
  const [state, setState] = useState<{ view: PlayerView | null; shown: ShownAction | null }>(() => ({
    view,
    shown: nextShown(null, view, null, Date.now()),
  }));
  // Worked out while rendering, so the overlay opens in the same commit as the view that played the card
  // and the card can move from my hand to the centre.
  let shown = state.shown;
  if (state.view !== view) {
    shown = nextShown(state.view, view, state.shown, Date.now());
    setState({ view, shown });
  }

  // Close after the hold time once nothing is resolving.
  const resolvingNow = view.resolving.length > 0;
  useEffect(() => {
    if (!shown || resolvingNow) return;
    const left = Math.max(0, ACTION_HOLD_MS - (Date.now() - shown.openedAt));
    const timer = setTimeout(() => setState((s) => (s.shown === shown ? { ...s, shown: null } : s)), left);
    return () => clearTimeout(timer);
  }, [shown, resolvingNow]);

  // The bell, once per newly shown Action.
  const key = shown?.key;
  useEffect(() => {
    if (key) play('action');
  }, [key]);

  const main = shown ? shown.cards[shown.cards.length - 1]! : null;
  const behind = shown ? shown.cards.slice(0, -1) : [];
  const fade = { duration: FADE_S };

  return (
    <>
      {/* Screen readers hear the Action, since the overlay itself is decoration. */}
      <div className="fl-sr-only" aria-live="polite">
        {shown && main ? `${shown.player} plays an Action: ${CARDS[main]?.name ?? main}` : ''}
      </div>
      {/* An ended game drops the overlay at once; the win sequence takes the centre. */}
      {!view.ended && <AnimatePresence>
        {shown && main && (
          <motion.div
            key="action"
            className="fl-action"
            data-testid="action-overlay"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: FADE_S, delay: reduced ? 0 : 0.12 } }}
            transition={fade}
          >
            <div className="fl-action__stage">
              <p className="fl-action__title">{shown.player} plays an Action</p>
              <div className="fl-action__cards">
                {behind.map((id, i) => (
                  <motion.div
                    key={id}
                    className="fl-action__behind"
                    data-testid="action-behind"
                    data-motion={reduced ? 'fade' : 'move'}
                    style={{ '--i': behind.length - i } as CSSProperties}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 0.85 }}
                    transition={fade}
                  >
                    <Card id={id} size="hand" wheel={wheel} />
                  </motion.div>
                ))}
                <MainCard key={main} id={main} wheel={wheel} />
              </div>
            </div>
            <div className="fl-action__hint">
              <svg width="160" height="70" viewBox="0 0 160 70" fill="none" stroke="#8FB3E8" strokeWidth="3" strokeLinecap="round" strokeDasharray="6 8" aria-hidden="true">
                <path d="M6 60C40 6 110 6 150 40" />
                <path d="M138 30l12 10-15 4" />
              </svg>
              <span>
                When it is done, the card goes to the <strong>Discard</strong> pile.
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>}
    </>
  );
}
