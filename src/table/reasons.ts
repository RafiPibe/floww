// Why a card in my hand cannot be played now. Playable cards come only from the server's hints; the reason
// is picked from the view so the player knows what to do instead.
import type { CardId, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

export const REASON = {
  notYourTurn: 'Not your turn',
  openChoice: 'Answer the open choice first',
  random: 'Play a random card first (Blindfolded Joust)',
  noPlays: 'No plays left',
  over: 'The game is over',
} as const;

/** The reason a card cannot be played, or undefined when hints.playable lists it. */
export function disabledReason(view: PlayerView, id: CardId): string | undefined {
  if (view.hints.playable.includes(id)) return undefined;
  if (view.ended || view.winner) return REASON.over;
  if (view.turn.player !== view.me) return REASON.notYourTurn;
  if (view.myPrompts.length > 0 || view.waitingOn.length > 0) return REASON.openChoice;
  if (view.hints.mustPlayRandom) return REASON.random;
  return REASON.noPlays;
}
