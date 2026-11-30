import type { CardType } from '../supabase/functions/_shared/rules/types.ts';

export const colors = {
  parchment: '#F3E6C8',
  ink: '#2B1D14',
  gold: '#C9A227',
  vermilion: '#B8321F',
  wood: '#2A1A10',
  felt: '#3F6B3A',
  feltDark: '#22401F',
  rim: '#5A3A22',
} as const;

const TYPE_COLORS: Record<CardType, string> = {
  keeper: '#3F6B3A',
  creeper: '#3B2347',
  goal: '#B8321F',
  rule: '#A86B10',
  action: '#2F4F7F',
  basic: '#2B1D14',
};

const TYPE_LABELS: Record<CardType, string> = {
  keeper: 'Keeper',
  creeper: 'Creeper',
  goal: 'Goal',
  rule: 'New Rule',
  action: 'Action',
  basic: 'Basic Rules',
};

export function typeColor(type: CardType): string {
  return TYPE_COLORS[type];
}

// Text in a type color must reach 4.5:1 on parchment. The New Rule amber
// (#A86B10) reaches only 3.5:1, so words, banners and badges use a deeper amber.
// Icons and borders keep the theme color (3:1 is enough for graphics).
const TYPE_TEXT_COLORS: Record<CardType, string> = { ...TYPE_COLORS, rule: '#8A580C' };

export function typeTextColor(type: CardType): string {
  return TYPE_TEXT_COLORS[type];
}

// Color-coded words on parchment (card faces, prompts). The Creeper purple #3B2347 is so dark that a word in
// it looks like ink, so Creeper words use a brighter purple (5.5:1 on parchment). Banners, chips and badges
// keep #3B2347, where white text sits on it.
const TYPE_WORD_COLORS: Record<CardType, string> = { ...TYPE_TEXT_COLORS, creeper: '#7B3FA0' };

export function typeWordColor(type: CardType): string {
  return TYPE_WORD_COLORS[type];
}

export function typeLabel(type: CardType): string {
  return TYPE_LABELS[type];
}

export const fonts = {
  title: "'IM Fell English', Georgia, 'Times New Roman', serif",
  body: "'EB Garamond', Georgia, 'Times New Roman', serif",
} as const;

export const theme = { colors, fonts, typeColor, typeTextColor, typeLabel } as const;

// Type colors for words on the dark wood and felt (the game log, labels): light tints of the type colors that
// reach 4.5:1 on the darkest table backgrounds. The word is always written too, so color is never alone.
const TYPE_COLORS_ON_DARK: Record<CardType, string> = {
  keeper: '#9CCB8C',
  creeper: '#C9A8DE',
  goal: '#F08A76',
  rule: '#F0B456',
  action: '#8FB3E8',
  basic: '#F3E6C8',
};

export function typeColorOnDark(type: CardType): string {
  return TYPE_COLORS_ON_DARK[type];
}
