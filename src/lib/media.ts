// Screen size classes for the table, read with matchMedia so a resize or a turned phone updates them live.
// The table uses them as a data-layout attribute; the CSS for each size keys on that attribute.
import { useSyncExternalStore } from 'react';

/** desktop: at least 1280 wide. tablet: 768 to 1279. phone: below 768 (landscape phones are 640 and up). */
export type Layout = 'desktop' | 'tablet' | 'phone';

export const DESKTOP_QUERY = '(min-width: 1280px)';
export const TABLET_QUERY = '(min-width: 768px)';
/** A phone held upright: narrower than 640 and taller than wide. */
export const PORTRAIT_PHONE_QUERY = '(max-width: 639px) and (orientation: portrait)';

function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

function subscribe(queries: string[]) {
  return (cb: () => void) => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
    const lists = queries.map((q) => window.matchMedia(q));
    for (const mq of lists) mq.addEventListener?.('change', cb);
    // Some browsers only report width changes through resize, so listen to that too.
    window.addEventListener('resize', cb);
    return () => {
      for (const mq of lists) mq.removeEventListener?.('change', cb);
      window.removeEventListener('resize', cb);
    };
  };
}

const subscribeLayout = subscribe([DESKTOP_QUERY, TABLET_QUERY]);
const subscribePortrait = subscribe([PORTRAIT_PHONE_QUERY]);

/** The current layout. Without matchMedia (old browsers, tests) the table uses the desktop layout. */
export function currentLayout(): Layout {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'desktop';
  if (matches(DESKTOP_QUERY)) return 'desktop';
  if (matches(TABLET_QUERY)) return 'tablet';
  return 'phone';
}

export function useLayout(): Layout {
  return useSyncExternalStore(subscribeLayout, currentLayout, () => 'desktop');
}

/** True on a phone held upright, where the app asks to be turned sideways. */
export function usePortraitPhone(): boolean {
  return useSyncExternalStore(subscribePortrait, () => matches(PORTRAIT_PHONE_QUERY), () => false);
}
