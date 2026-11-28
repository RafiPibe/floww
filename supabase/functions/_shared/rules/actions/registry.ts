// Action dispatcher: the single play handler for every Action card (spec 6.6).
import type { CardId, GameState, PlayerId } from '../types.ts';
import { isType } from '../cards/index.ts';
import { registerPlayHandler } from '../engine.ts';

export interface ActionHandler {
  /**
   * Runs when the Action is played. Either changes the state at once, or creates prompts whose
   * `resume.handler` is `<action id>:<stage>` (registered with registerResume).
   * The engine has already moved the card to `resolving` and pushed its `discard-card` effect.
   */
  start(s: GameState, p: PlayerId, now: number): void;
}

/** Handlers by Action id. Modules add entries with registerAction. Look up only with Object.hasOwn. */
export const ACTION_HANDLERS: Record<CardId, ActionHandler> = {};

/** Adds the handler for Action `id`. Throws for a card that is not an Action or a second registration. */
export function registerAction(id: CardId, handler: ActionHandler): void {
  if (!isType(id, 'action')) throw new Error(`registerAction: not an action: ${id}`);
  if (Object.hasOwn(ACTION_HANDLERS, id)) throw new Error(`registerAction: already registered: ${id}`);
  ACTION_HANDLERS[id] = handler;
}

registerPlayHandler('action', (s, p, id, now) => {
  // Card ids come from state: hasOwn keeps Object.prototype members such as 'constructor' out.
  const h = Object.hasOwn(ACTION_HANDLERS, id) ? ACTION_HANDLERS[id] : undefined;
  if (!h) throw new Error(`no action handler: ${id}`);
  h.start(s, p, now);
});
