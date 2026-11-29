// The turn timer in the header and the claims for passed deadlines. The countdown runs from the deadline in
// the view, read against the server's clock (local time plus the offset taken from the Date header of function
// calls). While the game waits on other players' choices the server pauses the turn and the view gives the
// frozen time left, shown as "Paused". When a deadline I can see (the turn's, or one of my prompts') has
// been passed for more than a second, this asks the server to resolve it with claim-timeout, once per
// deadline value for the life of the page. The server decides whether the time is really up.
import { useEffect } from 'react';
import { callFunction, errorMessage } from '../lib/api.ts';
import { sessionStore } from '../state/session.ts';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import { formatSeconds, secondsLeft, useServerTime } from './clock.ts';

/** How long past a deadline to wait before claiming, so a slightly fast clock does not claim too early. */
export const CLAIM_GRACE_MS = 1000;

/** Under this many seconds the countdown is drawn as urgent. */
const URGENT_S = 10;

const claimed = new Set<number>();

/** Forgets which deadlines were claimed. For tests. */
export function resetClaimedDeadlines(): void {
  claimed.clear();
}

async function claim(roomId: string): Promise<void> {
  let result;
  try {
    result = await callFunction<{ version: number }>('claim-timeout', { roomId });
  } catch {
    result = { ok: false as const, error: 'server-error', status: 0 };
  }
  // too-early means another clock was ahead of the server's; the next view brings the real state.
  if (!result.ok && result.error !== 'too-early') sessionStore.getState().setNotice(errorMessage(result.error));
}

/** The deadlines in my view: the turn's and my prompts'. */
function visibleDeadlines(view: PlayerView): number[] {
  if (view.ended) return [];
  const all = [view.turn.deadline, ...view.myPrompts.map((p) => p.deadline)];
  return [...new Set(all.filter((d): d is number => typeof d === 'number'))];
}

export function Timer({ view }: { view: PlayerView }) {
  const deadlines = visibleDeadlines(view);
  const key = deadlines.join(',');

  // The deadlines that have passed by more than the grace time, as a string so the clock renders only on change.
  const due = useServerTime((now) =>
    deadlines.filter((d) => now > d + CLAIM_GRACE_MS && !claimed.has(d)).join(','),
  );

  useEffect(() => {
    if (!due) return;
    const roomId = sessionStore.getState().room?.id;
    if (!roomId) return;
    for (const d of due.split(',').map(Number)) {
      if (claimed.has(d)) continue;
      claimed.add(d);
      void claim(roomId);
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
