// Small pieces the screens share: the remembered name, the name field, the error line and a slow clock.
import { useEffect, useId, useState } from 'react';
import { serverNow } from '../lib/api.ts';

const NAME_KEY = 'floww.name';
export const NAME_MAX = 20;
export const CODE_LENGTH = 5;

function readName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

/** The player's name, remembered in localStorage under "floww.name". */
export function useRememberedName(): [string, (name: string) => void] {
  const [name, setName] = useState(readName);
  const update = (next: string) => {
    setName(next);
    try {
      localStorage.setItem(NAME_KEY, next);
    } catch {
      // Private mode: the name just is not remembered.
    }
  };
  return [name, update];
}

/** Upper-case letters only, at most 5. */
export function cleanCode(raw: string): string {
  return raw.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, CODE_LENGTH);
}

/** Small candle emblem shared by the front door and the table header. */
export function CandleMark({ size = 30, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#E6C45A" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 3c2 3 2 5 0 7c-2-2-2-4 0-7z" />
      <rect x="9" y="11" width="6" height="10" rx="1" />
    </svg>
  );
}

/** The name input. onEnter is for a field that sits outside a form, where Enter would otherwise do nothing. */
export function NameField(props: { value: string; onChange: (v: string) => void; onEnter?: () => void }) {
  const id = useId();
  return (
    <div className="fl-field">
      <label htmlFor={id}>Your name</label>
      <input
        id={id}
        className="fl-input"
        value={props.value}
        placeholder="Enter your name"
        maxLength={NAME_MAX}
        autoComplete="nickname"
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && props.onEnter && !e.nativeEvent.isComposing) {
            e.preventDefault();
            props.onEnter();
          }
        }}
      />
    </div>
  );
}

export function ErrorLine({ text }: { text: string | null }) {
  // The container stays in the page so a screen reader announces the text when it appears.
  return text ? (
    <p className="fl-error" role="alert">
      {text}
    </p>
  ) : null;
}

/**
 * The server's time, refreshed every few seconds, so a host who goes quiet loses the Start or Rematch button
 * without any event.
 */
export function useClock(): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), 5000);
    return () => clearInterval(id);
  }, []);
  return now;
}
