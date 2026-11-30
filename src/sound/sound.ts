// Short, soft table sounds made with the Web Audio API, so the game needs no audio files. Browsers block
// audio until the player has clicked or pressed a key, so the audio context is made on the first gesture
// and every sound before that is skipped. The mute setting is kept in localStorage.
import { useSyncExternalStore } from 'react';

export type SoundName = 'draw' | 'play' | 'action' | 'win' | 'turn' | 'hover' | 'click';

/** One tone: frequency in Hz, start offset and length in seconds, and the oscillator shape. */
export interface Note {
  f: number;
  at: number;
  len: number;
  wave?: OscillatorType;
  /** Loudness as a share of the normal peak; the hover and click sounds are quieter than the rest. */
  vol?: number;
}

/** Each sound starts on its own note, so a test can tell them apart by the first frequency. */
export const SOUNDS: Record<SoundName, Note[]> = {
  // A light double tick, like a card slid off the deck.
  draw: [
    { f: 880, at: 0, len: 0.06 },
    { f: 1175, at: 0.07, len: 0.07 },
  ],
  // A soft knock as a card lands.
  play: [
    { f: 330, at: 0, len: 0.09, wave: 'triangle' },
    { f: 494, at: 0.05, len: 0.1, wave: 'triangle' },
  ],
  // A small bell figure for an Action.
  action: [
    { f: 587, at: 0, len: 0.12 },
    { f: 740, at: 0.09, len: 0.12 },
    { f: 988, at: 0.18, len: 0.22 },
  ],
  // A short fanfare.
  win: [
    { f: 523, at: 0, len: 0.16, wave: 'triangle' },
    { f: 659, at: 0.14, len: 0.16, wave: 'triangle' },
    { f: 784, at: 0.28, len: 0.16, wave: 'triangle' },
    { f: 1047, at: 0.42, len: 0.45, wave: 'triangle' },
  ],
  // Two rising notes: your turn.
  turn: [
    { f: 440, at: 0, len: 0.12, wave: 'triangle' },
    { f: 660, at: 0.11, len: 0.18, wave: 'triangle' },
  ],
  // A faint tick as the pointer passes over a card.
  hover: [{ f: 2093, at: 0, len: 0.03, vol: 0.35 }],
  // A soft tap when a card is clicked.
  click: [
    { f: 1318, at: 0, len: 0.045, wave: 'triangle', vol: 0.6 },
    { f: 988, at: 0.03, len: 0.05, wave: 'triangle', vol: 0.45 },
  ],
};

/** Hover ticks closer together than this are skipped, so sweeping across the hand does not rattle. */
export const HOVER_GAP_MS = 70;
let lastHover = -Infinity;

/** The hover tick, at most once every HOVER_GAP_MS. */
export function playHover(now: number = performance.now()): void {
  if (now - lastHover < HOVER_GAP_MS) return;
  lastHover = now;
  play('hover');
}

export const MUTE_KEY = 'floww.muted';

/** Peak loudness of a note, kept low so the sounds stay in the background. */
const PEAK = 0.07;

type AudioCtor = new () => AudioContext;

function audioCtor(): AudioCtor | undefined {
  const g = globalThis as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return g.AudioContext ?? g.webkitAudioContext;
}

function readMuted(): boolean {
  try {
    return globalThis.localStorage?.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

let muted = readMuted();
let unlocked = false;
let ctx: AudioContext | null = null;
const listeners = new Set<() => void>();

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  try {
    globalThis.localStorage?.setItem(MUTE_KEY, value ? '1' : '0');
  } catch {
    // Private mode or a full store: the setting lasts for this page only.
  }
  for (const l of listeners) l();
}

/** Reads the mute setting in a component and re-renders when it changes. */
export function useMuted(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    isMuted,
    isMuted,
  );
}

/** Marks that the player has interacted, and makes (or wakes) the audio context. Call from a user gesture. */
export function unlockAudio(): void {
  unlocked = true;
  const Ctor = audioCtor();
  if (!Ctor) return;
  if (!ctx) {
    try {
      ctx = new Ctor();
    } catch {
      return;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
}

/** Listens for the first click, tap or key press and unlocks audio then. Returns a function that stops listening. */
export function installAudioUnlock(target: Window = window): () => void {
  if (unlocked) return () => {};
  const events = ['pointerdown', 'keydown', 'touchend'] as const;
  const off = () => {
    for (const e of events) target.removeEventListener(e, on, true);
  };
  const on = () => {
    unlockAudio();
    off();
  };
  for (const e of events) target.addEventListener(e, on, true);
  return off;
}

/** Plays one sound now, unless muted, before the first gesture, or where the browser has no Web Audio. */
export function play(name: SoundName): void {
  if (muted || !unlocked || !ctx) return;
  const c = ctx;
  try {
    const t0 = c.currentTime + 0.01;
    for (const n of SOUNDS[name]) {
      const t = t0 + n.at;
      const osc = c.createOscillator();
      osc.type = n.wave ?? 'sine';
      osc.frequency.setValueAtTime(n.f, t);
      const gain = c.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(PEAK * (n.vol ?? 1), t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + n.len);
      osc.connect(gain).connect(c.destination);
      osc.start(t);
      osc.stop(t + n.len + 0.03);
    }
  } catch {
    // A sound is decoration; a failing audio node must never break the game.
  }
}

/** Test helper: forgets the audio context and the gesture, and reads the saved mute setting again. */
export function resetSoundForTests(): void {
  ctx = null;
  unlocked = false;
  lastHover = -Infinity;
  muted = readMuted();
  for (const l of listeners) l();
}
