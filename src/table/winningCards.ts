// The winner's cards that count, shared by the win rise and the End screen.
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId, PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

/**
 * The winner's Keepers, plus any Creeper that a Goal on the table names (Slay the Dragon needs the Dragon).
 * Other Creepers are left out.
 */
export function winningCards(view: PlayerView): CardId[] {
  const winner = view.players.find((p) => p.id === view.winner);
  const named = new Set<CardId>();
  for (const g of view.goals) {
    const goal = CARDS[g]?.goal;
    if (goal?.kind === 'pair') for (const c of goal.cards) named.add(c);
  }
  return (winner?.inPlay ?? []).filter((id) => CARDS[id]?.type === 'keeper' || (CARDS[id]?.type === 'creeper' && named.has(id)));
}
