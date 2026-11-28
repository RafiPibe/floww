import type { CardDef, CardId, CardType } from '../types.ts';
import { BASIC } from './basic.ts';
import { KEEPERS } from './keepers.ts';
import { CREEPERS } from './creepers.ts';
import { GOALS } from './goals.ts';
import { RULES } from './rules.ts';
import { ACTIONS } from './actions.ts';

const LIST: CardDef[] = [...BASIC, ...KEEPERS, ...CREEPERS, ...GOALS, ...RULES, ...ACTIONS];

export const ALL_CARD_IDS: CardId[] = LIST.map(c => c.id);

export const CARDS: Record<CardId, CardDef> = Object.fromEntries(LIST.map(c => [c.id, c]));

export function card(id: CardId): CardDef {
  const c = Object.hasOwn(CARDS, id) ? CARDS[id] : undefined;
  if (!c) throw new Error(`unknown card id: ${id}`);
  return c;
}

export function isType(id: CardId, t: CardType): boolean {
  return Object.hasOwn(CARDS, id) && CARDS[id]!.type === t;
}
