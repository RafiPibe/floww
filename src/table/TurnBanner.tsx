// The turn banner: "Ben's turn!" (or "Your turn!") in the middle of the table for a moment, whenever the turn
// passes to another player and when a game starts, so everyone sees who goes first. It never takes input and
// is hidden from screen readers, which hear the log's "<name>'s turn." line and "Your turn" instead.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'framer-motion';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { isLiveStep } from './liveStep.ts';
import { overlayMotion, useTableMotion } from './motion.tsx';

/** How long the banner stays up, in ms. */
export const TURN_BANNER_MS = 1600;

export interface TurnBannerShown {
  key: string;
  text: string;
  mine: boolean;
}

/**
 * The banner a new view brings, or null. A new game (version 0) shows who goes first; a live step to another
 * turn player shows the new player. A view that jumped versions (a reconnect) and an ended game show nothing.
 */
export function turnBannerFor(prev: PlayerView | null, view: PlayerView): TurnBannerShown | null {
  if (view.ended) return null;
  const newGame = view.version === 0 && (prev === null || prev.version !== 0);
  const passed = prev !== null && prev.turn.player !== view.turn.player && isLiveStep(prev, view);
  if (!newGame && !passed) return null;
  const mine = view.turn.player === view.me;
  const name = view.players.find((p) => p.id === view.turn.player)?.name ?? 'Someone';
  return { key: `${view.turn.player}@${view.version}`, text: mine ? 'Your turn!' : `${name}'s turn!`, mine };
}

export function TurnBanner({ view }: { view: PlayerView }) {
  const { reduced } = useTableMotion();
  const prev = useRef<PlayerView | null>(null);
  const [shown, setShown] = useState<TurnBannerShown | null>(null);

  useEffect(() => {
    const next = turnBannerFor(prev.current, view);
    prev.current = view;
    if (next) setShown(next);
    else if (view.ended) setShown(null);
  }, [view]);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(null), TURN_BANNER_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  return (
    <AnimatePresence>
      {shown && (
        <m.div
          key={shown.key}
          className={['fl-turn-banner', shown.mine && 'fl-turn-banner--mine'].filter(Boolean).join(' ')}
          aria-hidden="true"
          data-testid="turn-banner"
          {...overlayMotion(reduced)}
        >
          {shown.text}
        </m.div>
      )}
    </AnimatePresence>
  );
}
