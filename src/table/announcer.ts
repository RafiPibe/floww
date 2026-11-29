// What the table's one polite live region says. Screen readers hear "Your turn" when my turn starts, the
// newest game log line as it comes in, and a played Action (from the Action overlay). Lines that would say
// the same thing twice are left out: my own "<name>'s turn." line ("Your turn" covers it) and "<name> played
// <Action>." (the overlay's "<name> plays an Action: <card>" covers it). The log itself is not live.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ALL_CARD_IDS, CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { PlayerView } from '../../supabase/functions/_shared/rules/types.ts';
import type { LogLine } from '../state/session.ts';

export const YOUR_TURN = 'Your turn';

const ACTION_NAMES = new Set(ALL_CARD_IDS.filter((id) => CARDS[id]!.type === 'action').map((id) => CARDS[id]!.name));

/** The text to announce for a new log line, or null when another announcement already says it. */
export function logAnnouncement(text: string, myName: string | undefined): string | null {
  if (myName && text === `${myName}'s turn.`) return null;
  const played = / played (.+)\.$/.exec(text);
  if (played && ACTION_NAMES.has(played[1]!)) return null;
  return text;
}

export interface Announcement {
  text: string;
  /** Grows with every announcement; the region keys its lines on it, so the same words twice are read twice. */
  n: number;
}

/** How many recent announcements the region keeps on the page. */
export const KEPT_ANNOUNCEMENTS = 3;

/**
 * The live region's recent announcements, oldest first, and a function to add one (the Action overlay's).
 * New announcements are added beside the earlier ones instead of replacing them, so "Your turn" is not lost
 * when the draw line comes in the same moment, and an Action is not lost to its effect lines. Screen readers
 * read each added line. Nothing is said for what is already on the table when it opens.
 */
export function useAnnouncer(view: PlayerView | null, log: LogLine[]): [Announcement[], (text: string) => void] {
  const [said, setSaid] = useState<Announcement[]>([]);
  const count = useRef(0);
  const say = useCallback((text: string) => {
    count.current += 1;
    const n = count.current;
    setSaid((list) => [...list, { text, n }].slice(-KEPT_ANNOUNCEMENTS));
  }, []);

  // My turn starts: the turn player changes to me in a running game.
  const turnPlayer = view && !view.ended ? view.turn.player : null;
  const me = view?.me ?? null;
  const lastTurn = useRef(turnPlayer);
  useEffect(() => {
    const before = lastTurn.current;
    lastTurn.current = turnPlayer;
    if (turnPlayer !== null && turnPlayer === me && before !== null && before !== me) say(YOUR_TURN);
  }, [turnPlayer, me, say]);

  // A new log line. When several come at once only the newest is read.
  // Keyed on the sequence number and the text, since a new game numbers its log from the start again.
  const newest = log[log.length - 1];
  const key = newest ? `${newest.seq}:${newest.text}` : '';
  const lastKey = useRef(key);
  const myName = view?.players.find((p) => p.id === view.me)?.name;
  useEffect(() => {
    if (!newest || key === lastKey.current) return;
    lastKey.current = key;
    const text = logAnnouncement(newest.text, myName);
    if (text) say(text);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return [said, say];
}
