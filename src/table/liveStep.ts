// Sounds belong to moves the player sees happen. A view that arrives after a gap (a reconnect or a reload
// after the tab slept) can jump many versions at once; it brings the table up to date silently.
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

/**
 * The largest version step that still counts as live. One move usually adds one version, and a move that
 * closes a prompt and starts the next turn can add a second; anything larger means views were missed.
 */
export const MAX_LIVE_STEP = 2;

/** True when the next view follows the previous one closely enough that its changes may make a sound. */
export function isLiveStep(prev: PlayerView, next: PlayerView): boolean {
  const step = next.version - prev.version;
  return step > 0 && step <= MAX_LIVE_STEP;
}
