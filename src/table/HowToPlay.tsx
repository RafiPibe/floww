// How to play: a step-by-step guide over the table or the Home screen, one step per page with a screenshot from the game. Arrows
// on the sides (or the arrow keys) move between steps, a progress bar shows where you are, and Escape or Close
// shuts it and gives the focus back to the button that opened it. The screenshots come from the dev fixture
// tables: scripts/howto-shots.mjs captures them into src/howto/.
import { useEffect, useId, useRef, useState } from 'react';
import './howto.css';

const SHOTS = import.meta.glob<string>('../howto/*.jpg', { eager: true, query: '?url', import: 'default' });
const shot = (name: string): string | undefined => SHOTS[`../howto/${name}.jpg`];

export interface HowToStep {
  title: string;
  text: string;
  image: string;
  alt: string;
}

export const STEPS: HowToStep[] = [
  {
    title: 'Welcome to the table',
    text: 'Everyone sits round the table. You are at the bottom with your hand. The rules, the Goal and the way to win keep changing while you play.',
    image: 'table',
    alt: 'The table with the other players seated round it, the rules and the Goal in the middle',
  },
  {
    title: 'The Goal',
    text: 'The Goal names the Keepers you need. Have them in front of you and you win at once, even on someone else\'s turn. A new Goal replaces the old one.',
    image: 'goal',
    alt: 'The Goal card The Feast, which needs Ale and Bread',
  },
  {
    title: 'Your turn',
    text: 'On your turn you draw cards, then play cards. The bar shows how many to draw and play, and how many you have played so far.',
    image: 'turn',
    alt: 'The turn bar: Your turn, Draw 2, Play 1, Played 0 of 1',
  },
  {
    title: 'Your hand',
    text: 'These are your cards. Faded cards cannot be played right now. Click a card to look at it closely.',
    image: 'hand',
    alt: 'A hand of five cards fanned at the bottom of the screen',
  },
  {
    title: 'Playing a card',
    text: 'A card opens large with its full text. Press Play to play it, or Close to put it back.',
    image: 'zoom',
    alt: 'The Fair Trade card shown large with Play and Close buttons',
  },
  {
    title: 'New Rules',
    text: 'New Rules change the game for everyone: how many cards you draw and play, and how many cards or Keepers you may keep.',
    image: 'rules',
    alt: 'Two New Rules in play: Muster Two and Small Keep',
  },
  {
    title: 'Actions',
    text: 'An Action does one thing, then goes to the discard pile. While it plays out you can see the Goal and everyone\'s Keepers beside it.',
    image: 'action',
    alt: 'Ben plays Pillage, with the Goal on the left and everyone\'s Keepers on the right',
  },
  {
    title: 'Keepers and Creepers',
    text: 'Keepers you play go in front of you. Creepers land there too and stop you winning, unless the Goal names them. The host can play without Creepers.',
    image: 'creepers',
    alt: 'In front of you: Ale, a Keeper, and Plague, a Creeper',
  },
  {
    title: 'End of your turn',
    text: 'When you have no plays left, the table says End of your turn and counts 3, 2, 1. Then it is the next player\'s turn.',
    image: 'end',
    alt: 'The table showing End of your turn with a countdown at 3',
  },
  {
    title: 'Winning',
    text: 'Meet the Goal to win. After a game the host can start a rematch with the same players.',
    image: 'win',
    alt: 'The end screen: You win, with the winning Goal and your Keepers',
  },
];

function Arrow({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={dir === 'left' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
    </svg>
  );
}

export function HowToPlay({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState(0);
  const step = STEPS[at]!;
  const last = at === STEPS.length - 1;
  const go = (to: number) => setAt(Math.min(STEPS.length - 1, Math.max(0, to)));

  useEffect(() => {
    close.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setAt((n) => Math.min(STEPS.length - 1, n + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setAt((n) => Math.max(0, n - 1));
      } else if (e.key === 'Tab' && box.current) {
        // Keep Tab inside the guide.
        const items = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
        if (items.length === 0) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        items[e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length]!.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const src = shot(step.image);
  return (
    <div className="fl-howto" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="fl-howto__box" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="fl-howto__head">
          <h2 id={titleId} className="fl-howto__title">How to play</h2>
          <button ref={close} type="button" className="fl-howto__close" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="fl-howto__progress">
          <div
            className="fl-howto__bar"
            role="progressbar"
            aria-label="Guide progress"
            aria-valuemin={1}
            aria-valuemax={STEPS.length}
            aria-valuenow={at + 1}
            aria-valuetext={`Step ${at + 1} of ${STEPS.length}`}
          >
            <span className="fl-howto__fill" style={{ width: `${((at + 1) / STEPS.length) * 100}%` }} />
          </div>
          <span className="fl-howto__count" aria-hidden="true">Step {at + 1} of {STEPS.length}</span>
        </div>
        <div className="fl-howto__body">
          <button type="button" className="fl-howto__arrow" aria-label="Previous step" disabled={at === 0} onClick={() => go(at - 1)}>
            <Arrow dir="left" />
          </button>
          <div className="fl-howto__step" aria-live="polite">
            <h3 className="fl-howto__step-title">{step.title}</h3>
            <div className="fl-howto__shot">{src && <img src={src} alt={step.alt} />}</div>
            <p className="fl-howto__text">{step.text}</p>
          </div>
          {last ? (
            <button type="button" className="fl-howto__arrow fl-howto__arrow--done" aria-label="Done" onClick={onClose}>
              Done
            </button>
          ) : (
            <button type="button" className="fl-howto__arrow" aria-label="Next step" onClick={() => go(at + 1)}>
              <Arrow dir="right" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** The header button that opens the guide, beside Mute. The word hides on phones, like Mute's. */
export function HowToPlayButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="fl-mute fl-help-btn" aria-label="How to play" onClick={onOpen}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.2-2.5 3.9" />
        <path d="M12 17h.01" />
      </svg>
      <span className="fl-mute__label">How to play</span>
    </button>
  );
}
