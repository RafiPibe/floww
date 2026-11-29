// Small pieces the Home and Room screens share: the remembered name, the name field and the error line.
import { useId, useState } from 'react';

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

export function NameField(props: { value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="fl-field">
      <label htmlFor={id}>Your name</label>
      <input
        id={id}
        className="fl-input"
        value={props.value}
        maxLength={NAME_MAX}
        autoComplete="nickname"
        onChange={(e) => props.onChange(e.target.value)}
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
