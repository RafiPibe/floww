// Prompts: choices the game waits for (spec 7.6, 8.3 "Prompts" and "Timeouts").
import type { GameState, Prompt } from './types.ts';
import { randInt, shuffle } from './rng.ts';

/** Time a player who is not the current player gets to answer a prompt, when the turn timer is on. */
export const OFF_TURN_PROMPT_MS = 60000;

/**
 * Creates a prompt, appends it to `s.pending`, and returns it.
 * Deadline: `now + 60000` for a player other than the current one when the turn timer is on; else null
 * (the turn deadline covers the current player). Throws if no valid answer could exist.
 */
export function createPrompt(s: GameState, init: Omit<Prompt, 'id' | 'deadline'>, now: number): Prompt {
  const n = init.options.length;
  if (new Set(init.options).size !== n) throw new Error(`createPrompt: duplicate options for ${init.resume.handler}`);
  if (init.kind === 'assign-cards') {
    if (!init.targets || init.targets.length > n) throw new Error(`createPrompt: assign-cards needs targets <= options (${init.resume.handler})`);
  } else if (!(Number.isInteger(init.min) && Number.isInteger(init.max) && init.min >= 0 && init.min <= init.max && init.min <= n)) {
    throw new Error(`createPrompt: bad min/max ${init.min}/${init.max} for ${n} options (${init.resume.handler})`);
  }
  const deadline = s.settings.turnTimerMs !== null && init.player !== s.turn.player ? now + OFF_TURN_PROMPT_MS : null;
  const pr: Prompt = { ...init, id: s.nextPromptId, deadline };
  s.nextPromptId += 1;
  s.pending.push(pr);
  return pr;
}

/**
 * True when `choice` answers `pr`: no duplicates, every item is an option, and the length is in [min, max].
 * For assign-cards the length is `targets.length` instead (answer[i] goes to targets[i]).
 */
export function validateAnswer(pr: Prompt, choice: string[]): boolean {
  if (!Array.isArray(choice) || choice.some(c => typeof c !== 'string')) return false;
  if (new Set(choice).size !== choice.length) return false;
  if (!choice.every(c => pr.options.includes(c))) return false;
  if (pr.kind === 'assign-cards') return choice.length === (pr.targets?.length ?? -1);
  return choice.length >= pr.min && choice.length <= pr.max;
}

/** A random valid answer, using the seeded RNG. Order is random too (it matters for play order). */
export function randomAnswer(s: GameState, pr: Prompt): string[] {
  const opts = [...pr.options];
  shuffle(s, opts);
  if (pr.kind === 'assign-cards') return opts.slice(0, pr.targets?.length ?? 0);
  const max = Math.min(pr.max, opts.length);
  const k = pr.min + randInt(s, max - pr.min + 1);
  return opts.slice(0, k);
}
