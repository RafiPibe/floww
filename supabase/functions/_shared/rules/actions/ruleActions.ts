// Rule Actions (spec 6.6): Royal Edict, Jester's Prank, Lift the Embargo, Cut the Red Tape.
// Every removal goes through removeRule with the actor as chooser, so Double Quest leaving with 2 Goals
// prompts the actor for the Goal to keep. Turn end, draw changes, and limit prompts come from after-step hooks.
// With nothing to remove an Action does nothing (the engine's discard-card effect still discards it).
import type { CardId, GameState, PlayerId } from '../types.ts';
import { card } from '../cards/index.ts';
import { getPlayer } from '../zones.ts';
import { createPrompt } from '../prompts.ts';
import { addLog, registerResume } from '../engine.ts';
import { removeRule } from '../newRules.ts';
import { registerAction } from './registry.ts';

const ROYAL_EDICT: CardId = 'a-royal-edict';
const JESTERS_PRANK: CardId = 'a-jesters-prank';
const LIFT_THE_EMBARGO: CardId = 'a-lift-the-embargo';
const CUT_THE_RED_TAPE: CardId = 'a-cut-the-red-tape';

/** Removes each listed rule still in play, in list order. Returns the ids actually removed. */
function removeAll(s: GameState, ids: CardId[], p: PlayerId, now: number): CardId[] {
  const out: CardId[] = [];
  for (const id of ids) {
    if (!s.rules.includes(id)) continue;
    removeRule(s, id, p, now);
    out.push(id);
  }
  return out;
}

function logRemoved(s: GameState, p: PlayerId, ids: CardId[]): void {
  if (ids.length === 0) return;
  addLog(s, `${getPlayer(s, p).name} discarded ${ids.map(id => card(id).name).join(', ')}.`);
}

/** Asks p to choose exactly n New Rules in play; the resume removes them. */
function askRules(s: GameState, p: PlayerId, n: number, handler: string, now: number): void {
  createPrompt(s, { player: p, kind: 'choose-cards', options: [...s.rules], min: n, max: n, resume: { handler, data: {} } }, now);
}

// --- Royal Edict: every New Rule goes to the discard pile -------------------------------

registerAction(ROYAL_EDICT, {
  start(s, p, now) {
    logRemoved(s, p, removeAll(s, [...s.rules], p, now));
  },
});

// --- Jester's Prank: discard one New Rule of the actor's choice ---------------------------

registerAction(JESTERS_PRANK, {
  start(s, p, now) {
    if (s.rules.length === 0) return;
    askRules(s, p, 1, `${JESTERS_PRANK}:1`, now);
  },
});

registerResume(`${JESTERS_PRANK}:1`, (s, pr, choice, now) => {
  logRemoved(s, pr.player, removeAll(s, choice, pr.player, now));
});

// --- Lift the Embargo: discard every Hand Limit and Keeper Limit rule ----------------------

registerAction(LIFT_THE_EMBARGO, {
  start(s, p, now) {
    const limits = s.rules.filter(id => {
      const g = card(id).group;
      return g === 'hand-limit' || g === 'keeper-limit';
    });
    logRemoved(s, p, removeAll(s, limits, p, now));
  },
});

// --- Cut the Red Tape: discard floor(rules / 2) New Rules of the actor's choice ------------

registerAction(CUT_THE_RED_TAPE, {
  start(s, p, now) {
    const n = Math.floor(s.rules.length / 2);
    if (n === 0) return;
    askRules(s, p, n, `${CUT_THE_RED_TAPE}:1`, now);
  },
});

registerResume(`${CUT_THE_RED_TAPE}:1`, (s, pr, choice, now) => {
  logRemoved(s, pr.player, removeAll(s, choice, pr.player, now));
});
