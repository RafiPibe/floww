// "Waiting for Ben to choose..." while the game waits on other players' prompts. The names come from the
// view's waitingOn list; I am left out because my own prompt is open in front of me.
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';

/** Joins names in plain English: "Ana", "Ana and Ben", "Ana, Ben and Cara". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function WaitingBanner({ view }: { view: PlayerView }) {
  const names = view.waitingOn
    .filter((id) => id !== view.me)
    .map((id) => view.players.find((p) => p.id === id)?.name ?? 'another player');
  const show = names.length > 0 && !view.ended;
  // The live region stays on the page so screen readers announce the text when it appears.
  return (
    <div className="fl-waiting-region" aria-live="polite">
      {show && (
        <p className="fl-waiting">
          <span className="fl-waiting__dot" aria-hidden="true" />
          Waiting for {joinNames(names)} to choose...
        </p>
      )}
    </div>
  );
}
