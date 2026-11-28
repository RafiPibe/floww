// New Rules entering and leaving play, and Goals with Double Quest (spec 6.5, 7.3).
import type { CardId, GameState, PlayerId } from './types.ts';
import { card } from './cards/index.ts';
import { drawCards, getPlayer, removeFromZone } from './zones.ts';
import { drawCount } from './numbers.ts';
import { createPrompt } from './prompts.ts';
import { addLog, registerPlayHandler, registerResume } from './engine.ts';

export const DOUBLE_QUEST: CardId = 'r-double-quest';

function discard(s: GameState, id: CardId): void {
  removeFromZone(s, id);
  s.discard.push(id);
}

/**
 * Puts New Rule `id` into play for p. A rule of the same group goes to the discard pile first.
 * Spec 7.3: if the current player's Draw number now exceeds what they drew this turn, they draw the difference.
 * A lower Play number is handled by the after-step check in turn.ts.
 */
export function playNewRule(s: GameState, p: PlayerId, id: CardId, now: number): void {
  const group = card(id).group;
  if (group) {
    const old = s.rules.find(r => card(r).group === group);
    if (old !== undefined) removeRule(s, old, p, now);
  }
  s.rules.push(id);

  if (s.turn.phase !== 'play') return;
  const cur = s.turn.player;
  const want = drawCount(s, cur);
  if (want > s.turn.drawnFromRule) {
    const got = drawCards(s, cur, want - s.turn.drawnFromRule, 'hand');
    s.turn.drawnFromRule = want;
    addLog(s, `${getPlayer(s, cur).name} drew ${got.length} more ${got.length === 1 ? 'card' : 'cards'}.`);
  }
}

/**
 * Moves New Rule `id` from play to the discard pile. If it is Double Quest and 2 Goals are in play, `chooser`
 * picks the Goal that stays. A lower Draw number changes nothing (spec 7.3).
 */
export function removeRule(s: GameState, id: CardId, chooser: PlayerId, now: number): void {
  if (!s.rules.includes(id)) throw new Error(`removeRule: not in play: ${id}`);
  discard(s, id);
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

registerResume('double-quest-replace', (s, pr, choice) => {
  const goal = pr.resume.data.goal as CardId;
  discard(s, choice[0]!);
  removeFromZone(s, goal);
  s.goals.push(goal);
});
