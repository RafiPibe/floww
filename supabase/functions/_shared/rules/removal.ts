// Removing a player who left during a game (spec 8.5). The backend decides when (10 minutes gone).
import type { GameState, PlayerId } from './types.ts';
import { activePlayers } from './zones.ts';
import { addLog, flushLimbo, resolvePrompt, runStack, settle } from './engine.ts';
import { MIN_PLAYERS } from './setup.ts';

/**
 * Removes player p and returns a new state (`version + 1`); the input is not changed. Unknown or already
 * removed players, and a game that is over, give back `s` itself.
 * - p's hand and in-play cards go to the discard pile.
 * - Fewer than 2 active players left: the game ends 'not-enough-players' with no winner; stack, prompts, and
 *   cards in limbo (resolving, staging) are cleared to the discard pile.
 * - p is the current player: stack and all prompts are cleared, limbo goes to the discard pile, any owed extra
 *   turn is dropped, and `end-turn` runs (p has no cards, so no limit prompts); the next active player starts.
 * - Otherwise only p's prompts are cancelled: a prompt with min 0 resumes with an empty answer, others are
 *   skipped. Then the game continues.
 */
export function removePlayer(s: GameState, p: PlayerId, now: number): GameState {
  const orig = s.players.find(x => x.id === p);
  if (s.ended || !orig || orig.removed) return s;

  const n: GameState = JSON.parse(JSON.stringify(s));
  n.version += 1;
  const pl = n.players.find(x => x.id === p)!;
  pl.removed = true;
  n.discard.push(...pl.hand, ...pl.inPlay);
  pl.hand = [];
  pl.inPlay = [];
  addLog(n, `${pl.name} left the game.`);

  if (activePlayers(n).length < MIN_PLAYERS) {
    n.ended = 'not-enough-players';
    n.winner = null;
    n.stack = [];
    n.pending = [];
    flushLimbo(n);
    addLog(n, 'Not enough players. The game is over.');
    return n;
  }

  if (n.turn.player === p) {
    n.stack = [];
    n.pending = [];
    flushLimbo(n);
    n.turn.extraTurns = 0;
    n.turn.pausedRemainingMs = null;
    n.stack.push({ t: 'end-turn' });
    runStack(n, now);
    return n;
  }

  for (const pr of n.pending.filter(x => x.player === p)) {
    if (!n.pending.some(x => x.id === pr.id)) continue;
    if (pr.min === 0) {
      resolvePrompt(n, pr, [], now);
    } else {
      n.pending = n.pending.filter(x => x.id !== pr.id);
    }
  }
  // One settle step: after-step hooks (goal normalising, the turn timer) and the win check see the new state.
  settle(n, now);
  runStack(n, now);
  return n;
}
