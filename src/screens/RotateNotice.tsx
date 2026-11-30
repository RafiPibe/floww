// On a phone held upright the table is too narrow to play, so the table shows a notice asking the player to
// turn the phone. Home, the lobby and the End screen work upright, so they do not show it.
// It sits over the bottom of the screen and leaves the app above it readable and scrollable; a spacer at the
// end of the page lets the last part of the app scroll clear of it. A player who would rather play upright can
// close it; it stays closed for the rest of the visit (this browser tab).
import { useState } from 'react';
import { usePortraitPhone } from '../lib/media.ts';
import './screens.css';

export const ROTATE_TEXT = 'Turn your phone sideways';

const CLOSED_KEY = 'floww:rotate-closed';

function wasClosed(): boolean {
  try {
    return sessionStorage.getItem(CLOSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function RotateNotice() {
  const portrait = usePortraitPhone();
  const [closed, setClosed] = useState(wasClosed);
  if (!portrait || closed) return null;
  const close = () => {
    try {
      sessionStorage.setItem(CLOSED_KEY, '1');
    } catch {
      // Storage blocked: it stays closed until the table is opened again.
    }
    setClosed(true);
  };
  return (
    <>
      <div className="fl-rotate-space" aria-hidden="true" />
      <div className="fl-rotate" role="note" data-testid="rotate-notice">
        <svg className="fl-rotate__icon" width="40" height="40" viewBox="0 0 48 48" fill="none" stroke="#E6C45A" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <rect x="14" y="6" width="20" height="34" rx="3" />
          <path d="M21 35h6" />
          <path d="M38 14a14 14 0 0 1 4 10" />
          <path d="M42 24l-3-2M42 24l2-3" />
        </svg>
        <p className="fl-rotate__text">
          <strong>{ROTATE_TEXT}</strong>
          <span>The table needs a wider screen. You can still read everything here.</span>
        </p>
        <button type="button" className="fl-rotate__close" aria-label="Close" onClick={close}>
          &times;
        </button>
      </div>
    </>
  );
}
