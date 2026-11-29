// The header's mute toggle. Pressed means muted; the setting is saved in localStorage.
import { setMuted, useMuted } from '../sound/sound.ts';

export function MuteButton() {
  const muted = useMuted();
  return (
    <button
      type="button"
      className="fl-mute"
      aria-label="Mute sound"
      aria-pressed={muted}
      title={muted ? 'Sound is off' : 'Sound is on'}
      onClick={() => setMuted(!muted)}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 9h4l5-4v14l-5-4H4z" />
        {muted ? (
          <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" />
        ) : (
          <>
            <path d="M16 9a4 4 0 0 1 0 6" />
            <path d="M18.5 6.5a7.5 7.5 0 0 1 0 11" />
          </>
        )}
      </svg>
      {/* The visible word stays the same, so it is always part of the accessible name; the icon and
          aria-pressed show the state. */}
      <span className="fl-mute__label">Mute</span>
    </button>
  );
}
