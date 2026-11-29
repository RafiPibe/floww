// types.ts
export type PlayerId = string;
export type CardId = string;
export type CardType = 'basic' | 'keeper' | 'creeper' | 'goal' | 'rule' | 'action';
export type RuleGroup = 'draw' | 'play' | 'hand-limit' | 'keeper-limit';

export type GoalReq =
  | { kind: 'pair'; cards: [CardId, CardId] }          // may include one creeper id
  | { kind: 'keeper-count'; min: number };             // Dragon's Hoard: min 5

export interface CardDef {
  id: CardId;
  type: CardType;
  name: string;
  text: string;
  numbers?: number[];      // printed numerals that Fortune's Wheel raises, in text order
  group?: RuleGroup;       // only for grouped New Rules
  playAll?: boolean;       // only Deeds Unbound
  goal?: GoalReq;          // only goals
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  hand: CardId[];
  inPlay: CardId[];        // keepers and creepers in front of the player
  removed: boolean;
}

export interface TurnState {
  player: PlayerId;
  phase: 'start' | 'play' | 'end';
  plays: number;               // normal plays only (spec 7.2a)
  drawnFromRule: number;       // cards drawn by the Draw rule this turn (for mid-turn increases)
  usedOnce: Array<'wandering-bard' | 'fortune-teller'>;
  firstPlayDone: boolean;      // for Blindfolded Joust
  extraTurns: number;          // Second Wind count still owed to this player
  steps: number;               // effect steps this turn (cap 200)
  deadline: number | null;     // ms epoch, null when no timer or paused
  pausedRemainingMs: number | null;
}

export type PromptKind =
  | 'choose-player' | 'choose-cards' | 'choose-direction'
  | 'assign-cards' | 'discard-to-limit' | 'choose-goal-to-keep' | 'plague-discard';

export interface Prompt {
  id: number;
  player: PlayerId;
  kind: PromptKind;
  options: string[];          // card ids, player ids, or 'left' | 'right'
  min: number;
  max: number;
  targets?: PlayerId[];       // assign-cards only: answer[i] is the card for targets[i]
  resume: { handler: string; data: Record<string, unknown> }; // what runs on answer
  deadline: number | null;
}

export type Effect = { t: string; [k: string]: unknown };   // JSON-only payload

export interface LogEntry { seq: number; text: string; private?: { player: PlayerId; text: string } }

/** sfc32 RNG state: 4 uint32 words. Also the shape of the seed given to createGame. */
export type RngState = [number, number, number, number];

export interface GameState {
  version: number;
  rng: RngState;               // RNG state (sfc32, 128 bits)
  players: PlayerState[];      // seat order, clockwise
  deck: CardId[];              // index 0 is the top
  discard: CardId[];
  rules: CardId[];             // New Rules in play (the basic rules card is not listed)
  goals: CardId[];             // 0, 1, or 2 goals
  staging: CardId[];           // cards drawn by an Action that wait for a choice (owned by turn.player)
  resolving: CardId[];         // Actions being resolved (more than one when an Action plays another), last is newest
  turn: TurnState;
  stack: Effect[];             // last element runs next
  pending: Prompt[];
  nextPromptId: number;
  winner: PlayerId | null;
  ended: null | 'win' | 'not-enough-players';
  log: LogEntry[];
  settings: { turnTimerMs: number | null };
}

export type Move =
  | { type: 'play'; card: CardId }
  | { type: 'play-random' }                                   // Blindfolded Joust first play
  | { type: 'answer'; promptId: number; choice: string[] }
  | { type: 'use'; rule: 'barter' | 'wandering-bard' | 'fortune-teller' }
  | { type: 'end-turn' };

export type EngineError =
  | 'game-over' | 'not-your-turn' | 'card-not-in-hand' | 'must-answer-prompt'
  | 'prompt-not-found' | 'invalid-choice' | 'plays-remaining' | 'no-plays-left'
  | 'rule-not-in-play' | 'once-per-turn-used' | 'must-play-random' | 'player-removed'
  | 'wrong-phase';

export type MoveResult = { ok: true; state: GameState } | { ok: false; error: EngineError };

/** A prompt as its player sees it: no resume handler or data. `targets` is null except for assign-cards. */
export interface PromptView {
  id: number;
  kind: PromptKind;
  options: string[];
  min: number;
  max: number;
  targets: PlayerId[] | null;
  deadline: number | null;
}

export interface PlayerView {
  me: PlayerId;
  hand: CardId[];
  players: Array<{ id: PlayerId; name: string; handCount: number; inPlay: CardId[]; removed: boolean }>;
  rules: CardId[];
  goals: CardId[];
  deckCount: number;
  discard: CardId[];
  staging: CardId[] | null;     // only for turn.player, else null
  /** deadline is null while paused; pausedRemainingMs is the frozen time left then (null when not paused). */
  turn: { player: PlayerId; plays: number; playLimit: number | 'all'; drawCount: number; deadline: number | null; pausedRemainingMs: number | null; phase: TurnState['phase']; usedOnce: TurnState['usedOnce'] };
  /** Actions being resolved, public (a played Action is face up). The last one is the newest. */
  resolving: CardId[];
  /** Active Hand limit and Keeper limit, null when no such rule is in play. */
  limits: { hand: number | null; keeper: number | null };
  /** What the viewer may do now, from legalMoves. Empty or false for a non-turn player or while a prompt is open. */
  hints: { playable: CardId[]; canEndTurn: boolean; mustPlayRandom: boolean; usable: Array<'barter' | 'wandering-bard' | 'fortune-teller'> };
  myPrompts: PromptView[];
  waitingOn: PlayerId[];
  /**
   * The earliest deadline among all open prompts of all players (ms epoch), so any player can claim a passed
   * one; null when no open prompt has a deadline (no prompt, or the turn timer is off).
   */
  waitingDeadline: number | null;
  winner: PlayerId | null;
  ended: GameState['ended'];
  version: number;
}
