// New Rules entering and leaving play, and Goals with Double Quest (spec 6.5, 7.3).
import type { CardId, GameState, PlayerId } from './types.ts';
import { card } from './cards/index.ts';
import { removeFromZone } from './zones.ts';
import { createPrompt } from './prompts.ts';
import { registerAfterStep, registerPlayHandler, registerResume } from './engine.ts';

export const DOUBLE_QUEST: CardId = 'r-double-quest';

function discard(s: GameState, id: CardId): void {
  removeFromZone(s, id);
  s.discard.push(id);
}

/**
 * Puts New Rule `id` into play for p. A rule of the same group goes to the discard pile first.
 * A higher Draw number and a lower Play number are handled by after-step hooks in turn.ts.
 */
export function playNewRule(s: GameState, p: PlayerId, id: CardId, now: number): void {
  const group = card(id).group;
  if (group) {
    const old = s.rules.find(r => card(r).group === group);
    if (old !== undefined) removeRule(s, old, p, now);
  }
  s.rules.push(id);
}

/**
 * Moves New Rule `id` from play to the discard pile. If it is Double Quest and 2 Goals are in play, `chooser`
 * picks the Goal that stays. A lower Draw number changes nothing (spec 7.3).
 */
export function removeRule(s: GameState, id: CardId, chooser: PlayerId, now: number): void {
  if (!s.rules.includes(id)) throw new Error(`removeRule: not in play: ${id}`);
  ruleLeftPlay(s, id, chooser, now);
  s.discard.push(id);
}

/**
 * Takes New Rule `id` out of play and leaves it in no zone: the caller must place it (discard pile, a hand).
 * If it is Double Quest and 2 Goals are in play, `chooser` picks the Goal that stays.
 */
export function ruleLeftPlay(s: GameState, id: CardId, chooser: PlayerId, now: number): void {
  if (!s.rules.includes(id)) throw new Error(`ruleLeftPlay: not in play: ${id}`);
  removeFromZone(s, id);
  if (id === DOUBLE_QUEST && s.goals.length === 2) {
    createPrompt(s, {
      player: chooser, kind: 'choose-goal-to-keep', options: [...s.goals], min: 1, max: 1,
      resume: { handler: 'keep-goal', data: {} },
    }, now);
  }
}

registerResume('keep-goal', (s, _pr, choice) => {
  for (const g of s.goals.filter(g => !choice.includes(g))) discard(s, g);
});

registerPlayHandler('rule', playNewRule);

/**
 * Goals: one slot, or two with Double Quest. With Double Quest and 2 Goals in play, the new Goal waits in
 * `resolving` while p chooses which old Goal to discard.
 */
registerPlayHandler('goal', (s, p, id, now) => {
  if (!s.rules.includes(DOUBLE_QUEST)) {
    s.discard.push(...s.goals);
    s.goals = [id];
    return;
  }
  if (s.goals.length < 2) {
    s.goals.push(id);
    return;
  }
  s.resolving.push(id);
  createPrompt(s, {
    player: p, kind: 'choose-cards', options: [...s.goals], min: 1, max: 1,
    resume: { handler: 'double-quest-replace', data: { goal: id } },
  }, now);
});

/** Discards the chosen old Goal only if it is still in play (a late answer may find it moved), then adds the new Goal. */
registerResume('double-quest-replace', (s, pr, choice) => {
  const goal = pr.resume.data.goal as CardId;
  for (const g of choice.filter(g => s.goals.includes(g))) discard(s, g);
  removeFromZone(s, goal);
  s.goals.push(goal);
});

/**
 * Safety net for the single goal slot: without Double Quest and with no open choose-goal-to-keep prompt
 * (for example after the step cap cleared it), only goals[0] stays; the rest go to the discard pile.
 */
export function normaliseGoals(s: GameState): void {
  if (s.rules.includes(DOUBLE_QUEST) || s.goals.length <= 1) return;
  if (s.pending.some(pr => pr.kind === 'choose-goal-to-keep')) return;
  for (const g of s.goals.slice(1)) discard(s, g);
}

registerAfterStep(normaliseGoals);
