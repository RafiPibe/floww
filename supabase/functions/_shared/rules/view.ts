// What one player may see (spec 8.2): the player view, legal moves, and the logs.
import type { GameState, LogEntry, Move, PlayerId, PlayerView } from './types.ts';
import { getPlayer } from './zones.ts';
import { drawCount, handLimit, keeperLimit, playLimit } from './numbers.ts';
import { randomAnswer } from './prompts.ts';
import { checkMove } from './engine.ts';

function copy<T>(x: T): T { return JSON.parse(JSON.stringify(x)) as T; }

/**
 * The view for player p. Other hands are counts only, the deck is a count only, and `staging` is shown only to
 * `turn.player`. `myPrompts` are p's open prompts without their resume handler and data; `waitingOn` lists every player with an open prompt (seat order), and
 * `waitingDeadline` is the earliest deadline among all open prompts (null when none has one).
 * JSON-only. Throws for an unknown player.
 */
export function toPlayerView(s: GameState, p: PlayerId): PlayerView {
  const me = getPlayer(s, p);
  const waiting = new Set(s.pending.map(pr => pr.player));
  const deadlines = s.pending.flatMap(pr => (pr.deadline === null ? [] : [pr.deadline]));
  // Hints come from legalMoves. With any prompt open, legalMoves gives answers only, so hints stay empty then.
  const moves = s.pending.length > 0 ? [] : legalMoves(s, p);
  const hints: PlayerView['hints'] = {
    playable: moves.flatMap(m => (m.type === 'play' ? [m.card] : [])),
    canEndTurn: moves.some(m => m.type === 'end-turn'),
    mustPlayRandom: moves.some(m => m.type === 'play-random'),
    usable: moves.flatMap(m => (m.type === 'use' ? [m.rule] : [])),
  };
  return {
    me: p,
    hand: [...me.hand],
    players: s.players.map(x => ({ id: x.id, name: x.name, handCount: x.hand.length, inPlay: [...x.inPlay], removed: x.removed })),
    rules: [...s.rules],
    goals: [...s.goals],
    deckCount: s.deck.length,
    discard: [...s.discard],
    staging: s.turn.player === p ? [...s.staging] : null,
    turn: {
      player: s.turn.player,
      plays: s.turn.plays,
      playLimit: playLimit(s, s.turn.player),
      drawCount: drawCount(s, s.turn.player),
      deadline: s.turn.deadline,
      pausedRemainingMs: s.turn.pausedRemainingMs,
      phase: s.turn.phase,
      usedOnce: [...s.turn.usedOnce],
    },
    resolving: [...s.resolving],
    limits: { hand: handLimit(s), keeper: keeperLimit(s) },
    hints,
    myPrompts: s.pending.filter(pr => pr.player === p).map(pr => ({
      id: pr.id, kind: pr.kind, options: [...pr.options], min: pr.min, max: pr.max,
      targets: pr.targets ? [...pr.targets] : null, deadline: pr.deadline,
    })),
    waitingOn: s.players.filter(x => waiting.has(x.id)).map(x => x.id),
    waitingDeadline: deadlines.length > 0 ? Math.min(...deadlines) : null,
    winner: s.winner,
    ended: s.ended,
    version: s.version,
  };
}

/**
 * Moves applyMove would accept from p now. None when the game is over or p is removed or unknown. With open
 * prompts: one sample answer (from randomAnswer) per prompt of p, and nothing else. Otherwise, for the turn
 * player: plays, play-random, use, and end-turn, each checked with the engine's own validation. Does not change `s`.
 */
export function legalMoves(s: GameState, p: PlayerId): Move[] {
  const pl = s.players.find(x => x.id === p);
  if (s.ended || !pl || pl.removed) return [];
  if (s.pending.length > 0) {
    const scratch = copy(s); // randomAnswer advances the RNG: use a throwaway copy
    return s.pending
      .filter(pr => pr.player === p)
      .map(pr => ({ type: 'answer', promptId: pr.id, choice: randomAnswer(scratch, pr) }) as Move)
      .filter(m => checkMove(s, p, m, 0) === null);
  }
  if (s.turn.player !== p) return [];
  const candidates: Move[] = [
    ...pl.hand.map(card => ({ type: 'play', card }) as Move),
    { type: 'play-random' },
    { type: 'use', rule: 'barter' },
    { type: 'use', rule: 'wandering-bard' },
    { type: 'use', rule: 'fortune-teller' },
    { type: 'end-turn' },
  ];
  return candidates.filter(m => checkMove(s, p, m, 0) === null);
}

/** The log as everyone sees it. Never has hidden card names. */
export function publicLog(s: GameState): Array<{ seq: number; text: string }> {
  return s.log.map(e => ({ seq: e.seq, text: e.text }));
}

/** The log as player p sees it: an entry's private text replaces its public text when it is for p. */
export function privateLog(s: GameState, p: PlayerId): Array<{ seq: number; text: string }> {
  return s.log.map((e: LogEntry) => ({ seq: e.seq, text: e.private && e.private.player === p ? e.private.text : e.text }));
}
