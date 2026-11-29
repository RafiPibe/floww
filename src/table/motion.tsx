// Card motion on the table. Motion only decorates: the view in the store is the truth, every card is in its
// new place in the same render as the view, and nothing waits for an animation. A card that was visible
// before and is visible now moves from its old place with a shared layoutId (its card id). A card that comes
// from a hidden place (the deck, or another player's hand) flies in from the deck or from that player's
// badge. With prefers-reduced-motion the cards only fade.
import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { animate, m, useMotionValue, type FeatureBundle, type TargetAndTransition, type Transition } from 'framer-motion';
import type { CardId, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

/** Durations in seconds; short so the table never feels slow. */
export const MOVE_S = 0.38;
export const FADE_S = 0.25;
const EASE: Transition['ease'] = [0.22, 0.8, 0.3, 1];

const QUERY = '(prefers-reduced-motion: reduce)';

/**
 * The motion features (animation, exit, layout and layoutId), loaded in their own chunk so the first load
 * stays small. The table uses m.* components inside LazyMotion, which start working once this resolves.
 */
export const loadMotionFeatures = (): Promise<FeatureBundle> => import('./motionFeatures.ts').then((r) => r.default);

function reducedNow(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches;
}

/** True when the player asks for reduced motion. Follows the setting live where the browser reports changes. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
      const mq = window.matchMedia(QUERY);
      mq.addEventListener?.('change', cb);
      return () => mq.removeEventListener?.('change', cb);
    },
    reducedNow,
    () => false,
  );
}

/** Where a card that was hidden comes from: the deck, or the badge of the player whose hand it left. */
export type Origin = 'deck' | `player:${string}`;

export interface TableMotion {
  reduced: boolean;
  /** Cards that came from a hidden place in the latest view, with the place they came from. */
  arrivals: ReadonlyMap<CardId, Origin>;
}

const Ctx = createContext<TableMotion>({ reduced: false, arrivals: new Map() });

export function TableMotionProvider({ value, children }: { value: TableMotion; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTableMotion(): TableMotion {
  return useContext(Ctx);
}

/** Every card whose face I can see on the table: my hand, rules, Goals, the top of the discard pile, cards in play and resolving Actions. */
export function visibleCards(v: PlayerView): Set<CardId> {
  const ids = new Set<CardId>([...v.hand, ...v.rules, ...v.goals, ...v.resolving]);
  const top = v.discard[v.discard.length - 1];
  if (top) ids.add(top);
  for (const p of v.players) for (const id of p.inPlay) ids.add(id);
  return ids;
}

/**
 * The cards that are visible in the next view but were not in the previous one, and where each came from.
 * A card that lands in another player's in-play row came from that player's hand. Any other new card came
 * from the deck on my turn, or from the turn player's hand on someone else's turn. The first view has none.
 */
export function arrivals(prev: PlayerView | null, next: PlayerView): Map<CardId, Origin> {
  const out = new Map<CardId, Origin>();
  if (!prev) return out;
  const before = visibleCards(prev);
  const turn = next.turn.player;
  const fallback: Origin = turn === next.me ? 'deck' : `player:${turn}`;
  for (const id of visibleCards(next)) if (!before.has(id)) out.set(id, fallback);
  for (const p of next.players) {
    if (p.id === next.me) continue;
    for (const id of p.inPlay) if (out.has(id)) out.set(id, `player:${p.id}`);
  }
  return out;
}

/** The element an origin points at, if it is on the page. My own badge does not exist, so I fall back to the deck. */
export function anchorFor(origin: Origin): Element | null {
  return document.querySelector(`[data-anchor="${origin}"]`) ?? document.querySelector('[data-anchor="deck"]');
}

/** The motion props of a table card: a shared layoutId when moving, a plain fade under reduced motion. */
export function cardMotion(reduced: boolean, id?: CardId): { layoutId?: string; initial?: TargetAndTransition | false; animate?: TargetAndTransition; exit?: TargetAndTransition; transition: Transition } {
  if (reduced) {
    return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: FADE_S } };
  }
  return { layoutId: id, initial: false, transition: { duration: MOVE_S, ease: EASE } };
}

/** The motion props of the Action overlay's big card: it grows in, or only fades under reduced motion. */
export function overlayMotion(reduced: boolean): { initial: TargetAndTransition; animate: TargetAndTransition; exit: TargetAndTransition; transition: Transition } {
  if (reduced) {
    return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: FADE_S } };
  }
  return {
    initial: { opacity: 0, scale: 0.7 },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, scale: 0.35 },
    transition: { duration: MOVE_S, ease: EASE },
  };
}

/** Offset in px from the centre of one element to the centre of another. */
export function offsetBetween(from: Element, to: Element): { dx: number; dy: number } {
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  return { dx: a.left + a.width / 2 - (b.left + b.width / 2), dy: a.top + a.height / 2 - (b.top + b.height / 2) };
}

/** Where each card was last seen on the table when it left, so a copy elsewhere (the Action overlay) can fly from there. */
const lastSeen = new Map<CardId, { rect: DOMRect; at: number }>();

/**
 * The place a card left within the last moment, if any. It is not removed on reading, because development
 * mode runs effects twice; the age limit keeps an old place from being used later.
 */
export function takeLastRect(id: CardId, maxAgeMs = 1000): DOMRect | null {
  const seen = lastSeen.get(id);
  return seen && Date.now() - seen.at <= maxAgeMs ? seen.rect : null;
}

export interface MovableProps {
  id: CardId;
  children: ReactNode;
  className?: string;
  /** False for a copy of a card that another element shows at the same time (an Action in the overlay and on the discard pile). */
  shared?: boolean;
  /** False when a new card should simply appear here (the overlay shows how it arrived). */
  arrive?: boolean;
}

/**
 * Wraps one table card. It carries the card's layoutId, so the card moves when it changes place, and flies in
 * from the deck or a player's badge when it was hidden before. data-card-id lets the win sequence find it.
 */
export function Movable({ id, children, className, shared = true, arrive = true }: MovableProps) {
  const { reduced, arrivals: arrived } = useTableMotion();
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const opacity = useMotionValue(1);
  // Read once, on mount: only a card that appears in this view's render flies in.
  const origin = useRef(arrive ? arrived.get(id) : undefined).current;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!origin || !el) return;
    if (reduced) {
      opacity.set(0);
      const a = animate(opacity, 1, { duration: FADE_S });
      return () => a.stop();
    }
    const anchor = anchorFor(origin);
    if (!anchor) return;
    const { dx, dy } = offsetBetween(anchor, el);
    x.set(dx);
    y.set(dy);
    opacity.set(0.3);
    const anims = [
      animate(x, 0, { duration: MOVE_S, ease: EASE }),
      animate(y, 0, { duration: MOVE_S, ease: EASE }),
      animate(opacity, 1, { duration: MOVE_S }),
    ];
    return () => anims.forEach((a) => a.stop());
    // Mount only.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Remember where the card was when it leaves. React runs this before it takes the element off the page.
  useLayoutEffect(() => () => {
    const el = ref.current;
    if (el && el.isConnected) lastSeen.set(id, { rect: el.getBoundingClientRect(), at: Date.now() });
  }, [id]);

  const { layoutId, transition } = cardMotion(reduced, shared ? id : undefined);
  return (
    <m.div
      ref={ref}
      className={['fl-move', className].filter(Boolean).join(' ')}
      data-card-id={id}
      data-motion={reduced ? 'fade' : 'move'}
      layoutId={layoutId}
      transition={transition}
      style={reduced ? { opacity } : { x, y, opacity }}
    >
      {children}
    </m.div>
  );
}
