// The turn timer in the header and the claims for passed deadlines. The countdown runs from the deadline in
// the view, read against the server's clock (local time plus the offset taken from the Date header of function
// calls). While the game waits on other players' choices the server pauses the turn and the view gives the
// frozen time left, shown as "Paused". When a deadline in my view (the turn's, one of my prompts', or the
// earliest of all open prompts) has been passed for more than a second, this asks the server to resolve it
// with claim-timeout. A deadline is done for the life of the page once the server took the claim or said it
// was too early; a call that failed on the way (offline, server error, stale version) is tried again, at most
// once every 2 seconds. The server decides whether the time is really up.
import { useEffect } from 'react';
import { callFunction, errorMessage } from '../lib/api.ts';
import { sessionStore } from '../state/session.ts';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { formatSeconds, secondsLeft, useServerTime } from './clock.ts';

/** How long past a deadline to wait before claiming, so a slightly fast clock does not claim too early. */
export const CLAIM_GRACE_MS = 1000;

/** Under this many seconds the countdown is drawn as urgent. */
const URGENT_S = 10;

/** The shortest time between two claims for the same deadline. */
export const CLAIM_RETRY_MS = 2000;

/** Errors on the way to the server; the claim is tried again. */
const RETRY_ERRORS = new Set(['offline', 'server-error', 'stale-version']);

/** Deadlines the server has dealt with. */
const claimed = new Set<number>();
/** Deadline to the time (server clock) of its last claim that failed on the way, or is in flight. */
const attempts = new Map<number, number>();
/** Deadlines with a claim in flight; no second claim goes out for them until it settles. */
const inFlight = new Set<number>();

/** Forgets which deadlines were claimed. For tests. */
export function resetClaimedDeadlines(): void {
  claimed.clear();
  attempts.clear();
  inFlight.clear();
}

function isDue(d: number, now: number): boolean {
  if (claimed.has(d) || inFlight.has(d) || now <= d + CLAIM_GRACE_MS) return false;
  const last = attempts.get(d);
  return last === undefined || now - last >= CLAIM_RETRY_MS;
}

async function claim(roomId: string, deadline: number, now: number): Promise<void> {
  attempts.set(deadline, now);
  inFlight.add(deadline);
  let result;
  try {
    result = await callFunction<{ version: number }>('claim-timeout', { roomId });
  } catch {
    result = { ok: false as const, error: 'server-error', status: 0 };
  }
  inFlight.delete(deadline);
  // too-early means another clock was ahead of the server's; the next view brings the real state.
  if (result.ok || result.error === 'too-early' || !RETRY_ERRORS.has(result.error)) {
    claimed.add(deadline);
    attempts.delete(deadline);
  }
  if (!result.ok && result.error !== 'too-early') sessionStore.getState().setNotice(errorMessage(result.error));
}

/** The deadlines in my view: the turn's, my prompts', and the earliest of all open prompts. */
function visibleDeadlines(view: PlayerView): number[] {
  if (view.ended) return [];
  const all = [view.turn.deadline, ...view.myPrompts.map((p) => p.deadline), view.waitingDeadline];
  return [...new Set(all.filter((d): d is number => typeof d === 'number'))];
}

export function Timer({ view }: { view: PlayerView }) {
  const deadlines = visibleDeadlines(view);
  const key = deadlines.join(',');

  // The deadlines that have passed by more than the grace time, as a string so the clock renders only on change.
  // The time is part of the value while something is due, so a retry after the backoff renders again.
  const due = useServerTime((now) => {
    const list = deadlines.filter((d) => isDue(d, now));
    return list.length > 0 ? `${list.join(',')}@${now}` : '';
  });

  useEffect(() => {
    if (!due) return;
    const roomId = sessionStore.getState().room?.id;
    if (!roomId) return;
    const [list, at] = due.split('@') as [string, string];
    const now = Number(at);
    for (const d of list.split(',').map(Number)) {
      if (!isDue(d, now)) continue;
      void claim(roomId, d, now);
    }
  }, [due, key]);

  const { deadline, pausedRemainingMs } = view.turn;
  const left = useServerTime((now) => (deadline !== null ? secondsLeft(deadline, now) : null));

  if (view.ended) return null;
  if (deadline === null && pausedRemainingMs === null) return null;

  const paused = deadline === null;
  const seconds = paused ? Math.ceil((pausedRemainingMs ?? 0) / 1000) : (left ?? 0);
  const urgent = !paused && seconds <= URGENT_S;
  return (
    <div
      role="timer"
      aria-label="Turn timer"
      className={['fl-timer', paused && 'fl-timer--paused', urgent && 'fl-timer--urgent'].filter(Boolean).join(' ')}
    >
      <span className="fl-timer__label">{paused ? 'Paused' : 'Timer'}</span>
      <span className="fl-timer__time">{formatSeconds(seconds)}</span>
    </div>
  );
}

/** The countdown for one prompt, from its own deadline. Shows nothing when the prompt has no deadline. */
export function PromptCountdown({ deadline }: { deadline: number | null }) {
  const left = useServerTime((now) => (deadline !== null ? secondsLeft(deadline, now) : null));
  if (deadline === null || left === null) return null;
  return (
    <span role="timer" aria-label="Time left to choose" className={['fl-prompt__time', left <= URGENT_S && 'fl-prompt__time--urgent'].filter(Boolean).join(' ')}>
      {formatSeconds(left)} left
    </span>
  );
}
