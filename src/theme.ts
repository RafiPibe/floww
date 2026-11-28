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

export function typeLabel(type: CardType): string {
  return TYPE_LABELS[type];
}

export const fonts = {
  title: "'IM Fell English', Georgia, 'Times New Roman', serif",
  body: "'EB Garamond', Georgia, 'Times New Roman', serif",
} as const;

export const theme = { colors, fonts, typeColor, typeLabel } as const;
