// Room code and display name helpers, plus the timing constants shared by handlers.

/** 24 letters: A to Z without I and O. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 5;
/** A player is connected when last_seen is at most this old. */
export const CONNECTED_MS = 45000;
/** A player can be removed by another player when last_seen is older than this. */
export const GONE_MS = 600000;
export const NAME_MAX = 20;

/** Trimmed name of 1 to NAME_MAX characters, or null when raw is not a usable name. */
export function normaliseName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim();
  if (name.length < 1 || name.length > NAME_MAX) return null;
  return name;
}

export function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
