// Turn timer pause and timeouts (spec 8.3 "Timeouts", 8.6).
import type { GameState, Move, PlayerId, Prompt } from './types.ts';
import { getPlayer } from './zones.ts';
import { randInt } from './rng.ts';
import { randomAnswer } from './prompts.ts';
import { applyMove, checkMove, registerAfterStep, runStack } from './engine.ts';
import { mustPlayRandom } from './optional.ts';
// turn.ts registers the after-step hooks that create off-turn limit prompts. Importing it here makes sure
// they run before the timer hook below, so the timer sees prompts created in the same step.
import './turn.ts';

/** Safety bound for the timeout loops. A turn ends long before this (the step cap is 200). */
const TIMEOUT_LOOP_CAP = 2000;

/**
 * Pauses the turn timer while any prompt is open for a player other than `turn.player`, and restarts it with
 * the same remaining time when those prompts are gone. Idempotent. Does nothing when the timer is off.
 * Runs after every engine step (after-step hook); removal.ts also calls it.
 */
export function updateTurnTimer(s: GameState, now: number): void {
  if (s.settings.turnTimerMs === null || s.ended) return;
  const offTurn = s.pending.some(pr => pr.player !== s.turn.player);
  if (offTurn) {
    if (s.turn.deadline !== null) {
      s.turn.pausedRemainingMs = Math.max(0, s.turn.deadline - now);
      s.turn.deadline = null;
    }
  } else if (s.turn.pausedRemainingMs !== null) {
    s.turn.deadline = now + s.turn.pausedRemainingMs;
    s.turn.pausedRemainingMs = null;
  }
}

registerAfterStep(updateTurnTimer);

function late(s: GameState, now: number) {
  return s.pending.filter(pr => pr.deadline !== null && pr.deadline <= now);
}

/**
 * True while the turn whose deadline passed is still running. A new turn sets `deadline = now + timer`, which
 * is in the future. While paused by prompts this loop created, the remaining time is 0.
 */
function turnOverdue(s: GameState, now: number): boolean {
  if (s.turn.deadline !== null) return s.turn.deadline <= now;
  return s.turn.pausedRemainingMs !== null && s.turn.pausedRemainingMs <= 0;
}

function must(r: ReturnType<typeof applyMove>, what: string): GameState {
  if (!r.ok) throw new Error(`resolveTimeout: ${what} rejected: ${r.error}`);
  return r.state;
}

/** Answers the lowest-id prompt in `from` with a random valid answer. */
function answerFirst(s: GameState, from: Prompt[], now: number): GameState {
  const pr = [...from].sort((x, y) => x.id - y.id)[0]!;
  const choice = randomAnswer(s, pr);
  return must(applyMove(s, pr.player, { type: 'answer', promptId: pr.id, choice }, now), `answer to prompt ${pr.id}`);
}

/** The current player's next move when their time is up: a random legal card play, else end the turn. */
function forcedMove(s: GameState, p: PlayerId): Move | null {
  if (s.turn.phase === 'play') {
    if (mustPlayRandom(s) && checkMove(s, p, { type: 'play-random' }, 0) === null) return { type: 'play-random' };
    const plays: Move[] = getPlayer(s, p).hand
      .map(card => ({ type: 'play', card }) as Move)
      .filter(m => checkMove(s, p, m, 0) === null);
    if (plays.length > 0) return plays[randInt(s, plays.length)]!;
    if (checkMove(s, p, { type: 'end-turn' }, 0) === null) return { type: 'end-turn' };
  }
  return null;
}

/**
 * Resolves passed deadlines (spec 8.3). Returns null when no deadline has passed (or the game is over).
 * 1. Each open prompt past its own deadline (and only those: the turn player's own prompts have no deadline
 *    and stay open) is answered with `randomAnswer`, lowest id first, and the game continues.
 * 2. If the turn deadline has passed: every open prompt is answered at random, the stack runs with random
 *    answers, random legal cards are played until the plays are done or the hand is empty, and the turn ends
 *    (limit discards answered at random). Stops when the next turn has started or the game is over.
 * Deterministic: all choices use the seeded RNG. The result has `version + 1`; the input is not changed.
 */
export function resolveTimeout(s: GameState, now: number): GameState | null {
  if (s.ended) return null;
  if (late(s, now).length === 0 && !turnOverdue(s, now)) return null;

  let n: GameState = JSON.parse(JSON.stringify(s));
  for (let i = 0; i < TIMEOUT_LOOP_CAP && !n.ended && late(n, now).length > 0; i++) n = answerFirst(n, late(n, now), now);

  if (!n.ended && turnOverdue(n, now)) {
    for (let i = 0; i < TIMEOUT_LOOP_CAP && !n.ended && turnOverdue(n, now); i++) {
      if (n.pending.length > 0) {
        n = answerFirst(n, n.pending, now);
        continue;
      }
      const p = n.turn.player;
      const m = forcedMove(n, p);
      if (m) {
        n = must(applyMove(n, p, m, now), `forced ${m.type}`);
        continue;
      }
      // No legal move (should not happen outside the play phase): end the turn directly.
      n.stack.push({ t: 'end-turn' });
      runStack(n, now);
    }
  }

  n.version = s.version + 1;
  return n;
}
