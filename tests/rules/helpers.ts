// Test helpers: build valid GameStates without hand-written objects.
import type { CardId, GameState, Move, PlayerId, RngState, TurnState } from '../../supabase/functions/_shared/rules/types.ts';
import { ALL_CARD_IDS, BASIC_RULES_ID, card, drawCount, isType, legalMoves, seedRng } from '../../supabase/functions/_shared/rules/internal.ts';

export interface ScenarioSpec {
  players?: PlayerId[];
  turn?: PlayerId;
  hands?: Record<PlayerId, CardId[]>;
  inPlay?: Record<PlayerId, CardId[]>;
  rules?: CardId[];
  goals?: CardId[];
  deckTop?: CardId[];
  /** Exact deck, top first. Cards not placed anywhere else go to the discard pile. Not with deckTop. */
  deck?: CardId[];
  removed?: PlayerId[];
  discard?: CardId[];
  phase?: TurnState['phase'];
  plays?: number;
  /** Default: in the 'play' phase, the current drawCount (the turn's draw already happened); else 0. */
  drawnFromRule?: number;
  timer?: number | null;
  /** Expanded to 4 words with seed4. Default 1. */
  seed?: number;
}

/** Test-side mixer (splitmix32): expands one integer into a 4-word sfc32 seed. */
export function seed4(n: number): RngState {
  let x = n >>> 0;
  const next = () => {
    x = (x + 0x9e3779b9) >>> 0;
    let z = x;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };
  return [next(), next(), next(), next()];
}

/**
 * Places the listed cards; every other card goes to the deck below deckTop, in id order.
 * With `deck`, the deck is exactly that list and every other card goes to the discard pile (after `discard`).
 */
export function scenario(spec: ScenarioSpec): GameState {
  const ids = spec.players ?? ['a', 'b', 'c'];
  const turn = spec.turn ?? ids[0]!;
  if (!ids.includes(turn)) throw new Error(`scenario: turn player ${turn} not in players`);

  const used = new Set<CardId>();
  const take = (list: CardId[] | undefined, where: string): CardId[] => {
    const out = [...(list ?? [])];
    for (const id of out) {
      card(id); // throws on unknown id
      if (id === BASIC_RULES_ID) throw new Error(`scenario: ${BASIC_RULES_ID} cannot be placed (${where})`);
      if (used.has(id)) throw new Error(`scenario: card listed twice: ${id}`);
      used.add(id);
    }
    return out;
  };

  if (spec.deck && spec.deckTop) throw new Error('scenario: use deck or deckTop, not both');
  for (const p of spec.removed ?? []) {
    if (!ids.includes(p)) throw new Error(`scenario: unknown removed player ${p}`);
  }

  for (const p of Object.keys({ ...spec.hands, ...spec.inPlay })) {
    if (!ids.includes(p)) throw new Error(`scenario: unknown player ${p}`);
  }

  const players = ids.map(id => {
    const hand = take(spec.hands?.[id], `hand of ${id}`);
    const creeper = hand.find(c => isType(c, 'creeper'));
    if (creeper) throw new Error(`scenario: creeper ${creeper} cannot be in a hand`);
    return { id, name: id.toUpperCase(), hand, inPlay: take(spec.inPlay?.[id], `inPlay of ${id}`), removed: (spec.removed ?? []).includes(id) };
  });
  const rules = take(spec.rules, 'rules');
  const goals = take(spec.goals, 'goals');
  const deckTop = take(spec.deck ?? spec.deckTop, spec.deck ? 'deck' : 'deckTop');
  const discard = take(spec.discard, 'discard');
  const rest = ALL_CARD_IDS.filter(id => id !== BASIC_RULES_ID && !used.has(id));
  const deck = spec.deck ? deckTop : [...deckTop, ...rest];
  if (spec.deck) discard.push(...rest);

  const s: GameState = {
    version: 0,
    rng: seedRng(seed4(spec.seed ?? 1)),
    players,
    deck,
    discard,
    rules,
    goals,
    staging: [],
    resolving: [],
    turn: {
      player: turn,
      phase: spec.phase ?? 'play',
      plays: spec.plays ?? 0,
      drawnFromRule: 0,
      usedOnce: [],
      firstPlayDone: false,
      extraTurns: 0,
      steps: 0,
      deadline: null,
      pausedRemainingMs: null,
    },
    stack: [],
    pending: [],
    nextPromptId: 1,
    winner: null,
    ended: null,
    log: [],
    settings: { turnTimerMs: spec.timer ?? null },
  };
  s.turn.drawnFromRule = spec.drawnFromRule ?? (s.turn.phase === 'play' ? drawCount(s, turn) : 0);
  return s;
}

function allPlaced(s: GameState): CardId[] {
  return [
    ...s.players.flatMap(p => [...p.hand, ...p.inPlay]),
    ...s.deck, ...s.discard, ...s.rules, ...s.goals, ...s.staging, ...s.resolving,
    BASIC_RULES_ID,
  ];
}

/** Total cards across all zones, plus 1 for the basic rules card. */
export function countAllCards(s: GameState): number {
  return allPlaced(s).length;
}

/** How many times each card appears across all zones (basic rules counted once). */
export function cardLocations(s: GameState): Map<CardId, number> {
  const m = new Map<CardId, number>();
  for (const id of allPlaced(s)) m.set(id, (m.get(id) ?? 0) + 1);
  return m;
}

/** Every player's legal moves (from the engine's legalMoves), seat order. */
export function legalMovesForAnyone(s: GameState): Array<{ player: PlayerId; move: Move }> {
  return s.players.flatMap(p => legalMoves(s, p.id).map(move => ({ player: p.id, move })));
}

function escapeRegex(x: string): string {
  return x.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');
}

/**
 * Matches any card id, as a JSON string ("<id>"), that p must not see: ids in other players' hands, in the deck,
 * and in staging when p is not the turn player. Never matches when that set is empty.
 */
export function hiddenIdsRegex(s: GameState, p: PlayerId): RegExp {
  const hidden = [
    ...s.players.filter(x => x.id !== p).flatMap(x => x.hand),
    ...s.deck,
    ...(s.turn.player === p ? [] : s.staging),
  ];
  if (hidden.length === 0) return /(?!)/;
  return new RegExp(`"(?:${hidden.map(escapeRegex).join('|')})"`);
}
