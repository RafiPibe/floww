// Public API of the Floww rules engine. This file is the only entry point for consumers (Edge Functions and
// the browser client); everything else is internal (tests use internal.ts).
// Engine modules register their effect, prompt, move, and action handlers when they are imported. The
// side-effect imports below load every registering module: keep them, or handlers go missing at runtime.
import './engine.ts';
import './turn.ts';
import './newRules.ts';
import './optional.ts';
import './actions/registry.ts';
import './actions/targets.ts';
import './actions/ruleActions.ts';
import './actions/drawActions.ts';
import './timeout.ts';
import './view.ts';
import './removal.ts';

export type * from './types.ts';
export { ALL_CARD_IDS, CARDS, card } from './cards/index.ts';
export { createGame, MAX_PLAYERS, MIN_PLAYERS, OPENING_HAND, TURN_TIMER_OPTIONS } from './setup.ts';
export { applyMove, checkMove, isMove, STEP_CAP } from './engine.ts';
export { OFF_TURN_PROMPT_MS } from './prompts.ts';
export { BASIC_RULES_ID } from './zones.ts';
export { legalMoves, privateLog, publicLog, toPlayerView } from './view.ts';
export { resolveTimeout } from './timeout.ts';
export { removePlayer } from './removal.ts';
