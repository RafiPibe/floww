// Game setup (spec 7.1).
import type { GameState, PlayerId, RngState } from './types.ts';
import { ALL_CARD_IDS } from './cards/index.ts';
import { randInt, seedRng, shuffle } from './rng.ts';
import { BASIC_RULES_ID, drawCards } from './zones.ts';
import { runStack } from './engine.ts';
// Registers the start-turn effect and the turn after-step hooks that the first turn below needs.
import './turn.ts';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const OPENING_HAND = 3;
/** Turn timer settings allowed by the room (spec 8.6): off, 60 s, 120 s. */
export const TURN_TIMER_OPTIONS: ReadonlyArray<number | null> = [null, 60000, 120000];

/**
 * Makes a new game and runs the first start-turn, so the first player is in the play phase (or has a Plague
 * prompt) and has legal moves. Version is 0. `opts.seed` is 4 uint32 words; the backend must take them from
 * crypto.getRandomValues(new Uint32Array(4)) so players cannot guess the deck order.
 */
export function createGame(
  players: Array<{ id: PlayerId; name: string }>,
  opts: { seed: RngState; turnTimerMs: number | null; now: number },
): GameState {
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new Error(`createGame: need ${MIN_PLAYERS} to ${MAX_PLAYERS} players, got ${players.length}`);
  }
  if (new Set(players.map(p => p.id)).size !== players.length) throw new Error('createGame: duplicate player id');
  if (!TURN_TIMER_OPTIONS.includes(opts.turnTimerMs)) {
    throw new RangeError(`createGame: turnTimerMs must be null, 60000 or 120000, got ${String(opts.turnTimerMs)}`);
  }

  const s: GameState = {
    version: 0,
    rng: seedRng(opts.seed),
    players: players.map(p => ({ id: p.id, name: p.name, hand: [], inPlay: [], removed: false })),
    deck: ALL_CARD_IDS.filter(id => id !== BASIC_RULES_ID),
    discard: [],
    rules: [],
    goals: [],
    staging: [],
    resolving: [],
    turn: {
      player: players[0]!.id,
      phase: 'start',
      plays: 0,
      drawnFromRule: 0,
      usedOnce: [],
      firstPlayDone: false,
      extraTurns: 0,
      steps: 0,
      deadline: null,
      pausedRemainingMs: null,
    },
    stack: [{ t: 'start-turn' }],
    pending: [],
    nextPromptId: 1,
    winner: null,
    ended: null,
    log: [],
    settings: { turnTimerMs: opts.turnTimerMs },
  };

  shuffle(s, s.deck);
  const first = randInt(s, s.players.length);
  s.turn.player = s.players[first]!.id;

  for (let k = 0; k < s.players.length; k++) {
    const p = s.players[(first + k) % s.players.length]!;
    drawCards(s, p.id, OPENING_HAND, 'hand');
  }
  // Run the first start-turn now (Creeper passives, Plague, the first draw), so the game is playable at once.
  runStack(s, opts.now);
  return s;
}
