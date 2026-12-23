import type { CardType } from '../supabase/functions/_shared/rules/types.ts';

const TYPE_COLORS: Record<CardType, string> = {
  keeper: '#2C7350',
  creeper: '#5B2A6E',
  goal: '#B3261E',
  rule: '#965709',
  action: '#2546A8',
  basic: '#3A2C22',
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

// Text in a type color must reach 4.5:1 on vellum (#F4ECD8). The New Rule amber does not, so words and type
// names use a deeper amber. Painted scenes and borders keep the theme color (3:1 is enough for graphics).
const TYPE_TEXT_COLORS: Record<CardType, string> = { ...TYPE_COLORS, rule: '#83500A' };

export function typeTextColor(type: CardType): string {
  return TYPE_TEXT_COLORS[type];
}

// Color-coded words inside running text (card faces, prompts). Creeper words use a brighter purple than the
// Creeper cards, so a word in it does not read as ink.
const TYPE_WORD_COLORS: Record<CardType, string> = { ...TYPE_TEXT_COLORS, creeper: '#7B3FA0' };

export function typeWordColor(type: CardType): string {
  return TYPE_WORD_COLORS[type];
}

export function typeLabel(type: CardType): string {
  return TYPE_LABELS[type];
}

// Type colors for words on the lapis table (the game log): light tints of the type colors that
// reach 4.5:1 on it. The word is always written too, so color is never alone.
const TYPE_COLORS_ON_DARK: Record<CardType, string> = {
  keeper: '#9CCB8C',
  creeper: '#C9A8DE',
  goal: '#F08A76',
  rule: '#F0B456',
  action: '#8FB3E8',
  basic: '#F4ECD8',
};

export function typeColorOnDark(type: CardType): string {
  return TYPE_COLORS_ON_DARK[type];
}
