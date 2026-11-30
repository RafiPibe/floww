// The Action overlay. When anyone plays an Action, every player sees it large in the centre over a darkened
// table ("Ben plays an Action") while it resolves; when it is done the card flies to the discard pile. An
// Action that resolves at once (no prompt) is in the discard pile in the very next view, so the overlay also
// opens for a played Action that lands straight on the pile, and holds it for a moment. The overlay never
// takes input and sits below prompts, the waiting banner, the notice and the zoom; the view stays the truth.
// Only Actions count: with Double Quest a new Goal also waits in `resolving` while its player picks the old
// Goal to discard, and that Goal is not shown here.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from 'react';
import { AnimatePresence, animate, m, useMotionValue, type Variants } from 'framer-motion';
import { Card } from '../cards/Card.tsx';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { play } from '../sound/sound.ts';
import { isLiveStep } from './liveStep.ts';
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
  /** Changes only when a new Action comes on top; the bell and the announcement follow it. */
  ringKey: string;
  /** What screen readers hear for the newest Action. */
  announce: string;
  /** True when the newest Action came with a view that jumped versions (a reconnect): no bell then. */
  quiet: boolean;
}

/** The Actions in a view's resolving list, oldest first; any other card waiting there is left out. */
export function resolvingActions(view: PlayerView): CardId[] {
  return view.resolving.filter((id) => CARDS[id]?.type === 'action');
}

/** True when list is the start of other (a nested Action finished and left the top). */
function isPrefix(list: CardId[], other: CardId[]): boolean {
  return list.length <= other.length && list.every((id, i) => other[i] === id);
}

/**
 * What the overlay shows for a new view, given the previous view and what it showed. Resolving Actions are
 * shown as they are; a played Action that went straight to the discard pile opens it too; an ended game
 * closes it. Otherwise it keeps what it showed until its hold time has passed. When a nested Action
 * finishes, the list shrinks: the open time, the bell and the announcement stay as they were.
 */
export function nextShown(prev: PlayerView | null, view: PlayerView, shown: ShownAction | null, now: number): ShownAction | null {
  if (view.ended) return null;
  const player = view.players.find((p) => p.id === view.turn.player)?.name ?? 'Someone';
  const quiet = prev !== null && !isLiveStep(prev, view);
  const resolving = resolvingActions(view);
  const fresh = (top: CardId, key: string): ShownAction => ({
    cards: resolving.length > 0 ? [...resolving] : [top],
    player,
    openedAt: now,
    key,
    ringKey: `${top}@${view.version}`,
    announce: `${player} plays an Action: ${CARDS[top]?.name ?? top}`,
    quiet,
  });
  if (resolving.length > 0) {
    const key = resolving.join(',');
    if (shown && shown.key === key) return shown;
    const top = resolving[resolving.length - 1]!;
    if (shown && shown.cards.includes(top)) {
      // The top card was already shown: no new bell or announcement.
      const openedAt = isPrefix(resolving, shown.cards) ? shown.openedAt : now;
      return { ...shown, cards: [...resolving], key, openedAt };
    }
    return fresh(top, key);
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
    if (playedNow) return fresh(top, `${top}@${view.version}`);
  }
  return shown;
}

/**
 * The big card. A card I just played flies here from the place it left in my hand; a card from a hidden hand
 * grows in. On close it flies to the discard pile. Under reduced motion it only fades.
 */
function MainCard({ id, wheel, ref: outer }: { id: CardId; wheel: boolean; ref?: Ref<HTMLDivElement> }) {
  const { reduced } = useTableMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  // AnimatePresence in popLayout mode passes its own ref; both see the element.
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      ref.current = el;
      if (typeof outer === 'function') outer(el);
      else if (outer) outer.current = el;
    },
    [outer],
  );
  const om = overlayMotion(reduced);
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
    const t = om.transition;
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
    <m.div
      ref={setRef}
      className="fl-action__main"
      data-testid="action-main"
      data-motion={reduced ? 'fade' : 'move'}
      style={reduced ? { opacity } : { x, y, scale, opacity }}
      exit="away"
      variants={variants}
    >
      <Card id={id} size="large" wheel={wheel} style={{ '--w': 'var(--fl-action-w)' } as CSSProperties} />
    </m.div>
  );
}

export interface ActionOverlayProps {
  view: PlayerView;
  wheel: boolean;
  /** Called with "Ben plays an Action: Pillage" once per new Action on top; the table's live region reads it. */
  onAnnounce?: (text: string) => void;
  /** Called when the overlay opens or closes, so the table can mark itself (the waiting banner moves then). */
  onOpenChange?: (open: boolean) => void;
}

export function ActionOverlay({ view, wheel, onAnnounce, onOpenChange }: ActionOverlayProps) {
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
  const resolvingNow = resolvingActions(view).length > 0;
  useEffect(() => {
    if (!shown || resolvingNow) return;
    const left = Math.max(0, ACTION_HOLD_MS - (Date.now() - shown.openedAt));
    const timer = setTimeout(() => setState((s) => (s.shown === shown ? { ...s, shown: null } : s)), left);
    return () => clearTimeout(timer);
  }, [shown, resolvingNow]);

  // The bell, once per new Action on top. What was showing when the table mounted (a rejoin in the middle
  // of an Action) has already rung for the others, so it stays silent here.
  const rung = useRef(state.shown?.ringKey ?? null);
  // The announcement follows the same key, so a rejoin in the middle of an Action says nothing either.
  const ringKey = shown?.ringKey ?? null;
  const quiet = shown?.quiet ?? false;
  const announce = shown?.announce ?? '';
  const announceRef = useRef(onAnnounce);
  announceRef.current = onAnnounce;
  useEffect(() => {
    if (!ringKey || ringKey === rung.current) return;
    rung.current = ringKey;
    if (!quiet) play('action');
    announceRef.current?.(announce);
  }, [ringKey, quiet]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = shown !== null && !view.ended;
  const openRef = useRef(onOpenChange);
  openRef.current = onOpenChange;
  useEffect(() => {
    openRef.current?.(open);
  }, [open]);

  const main = shown ? shown.cards[shown.cards.length - 1]! : null;
  const behind = shown ? shown.cards.slice(0, -1) : [];
  const fade = { duration: FADE_S };

  return (
    <>
      {/* Screen readers hear the Action through onAnnounce and the table's live region; this is decoration. */}
      {/* An ended game drops the overlay at once; the win sequence takes the centre. */}
      {!view.ended && <AnimatePresence>
        {shown && main && (
          <m.div
            key="action"
            className="fl-action"
            data-testid="action-overlay"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: FADE_S, delay: reduced ? 0 : 0.12 } }}
            transition={fade}
          >
            {/* What the Action may touch: the Goal on the left, everyone's Keepers and Creepers on the right. */}
            <section className="fl-action__side fl-action__side--goal">
              <p className="fl-action__side-title">{view.goals.length > 1 ? 'Goals' : 'Goal'}</p>
              {view.goals.length === 0 ? (
                <p className="fl-action__side-empty">No Goal yet</p>
              ) : (
                view.goals.map((id) => <Card key={id} id={id} size="small" wheel={wheel} />)
              )}
            </section>
            <div className="fl-action__stage">
              <p className="fl-action__title">{shown.player} plays an Action</p>
              <div className="fl-action__cards">
                {behind.map((id, i) => (
                  <m.div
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
                  </m.div>
                ))}
                {/* A nested Action that finishes leaves the top and flies to the pile on its own; propagate
                    lets the big card fly there too when the whole overlay closes. */}
                <AnimatePresence mode="popLayout" propagate>
                  <MainCard key={main} id={main} wheel={wheel} />
                </AnimatePresence>
              </div>
              <p className="fl-action__hint">When it is done, the card goes to the <strong>Discard</strong> pile.</p>
            </div>
            <section className="fl-action__side fl-action__side--keepers">
              <p className="fl-action__side-title">On the table</p>
              {view.players.filter((p) => !p.removed).map((p) => (
                <div key={p.id} className="fl-action__player">
                  <span className="fl-action__player-name">{p.id === view.me ? 'You' : p.name}</span>
                  <div className="fl-chips">
                    {p.inPlay.length === 0 && <span className="fl-muted">Nothing yet</span>}
                    {p.inPlay.map((id) => <Card key={id} id={id} size="chip" wheel={wheel} />)}
                  </div>
                </div>
              ))}
            </section>
          </m.div>
        )}
      </AnimatePresence>}
    </>
  );
}
