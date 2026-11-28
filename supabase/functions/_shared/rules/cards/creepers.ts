import type { CardDef } from '../types.ts';

const WIN = 'You cannot win while you have this, unless the Goal names it.';
const c = (id: string, name: string, text: string): CardDef => ({ id: `c-${id}`, type: 'creeper', name, text: `${text} ${WIN}` });

export const CREEPERS: CardDef[] = [
  c('plague', 'Plague', 'At the start of your turn, discard one of your other Keepers or Creepers of your choice. If you have none, discard the Plague.'),
  c('taxes', 'Taxes', 'The collector cometh: if you also have Gold, both Taxes and Gold go to the discard pile at once.'),
  c('dragon', 'Dragon', 'It mostly naps on things you wanted. No other effect, but the Goal Slay the Dragon needs it.'),
  c('curse', 'Curse', 'Gloom follows you about. If you also have the Potion, the Curse is lifted and goes to the discard pile; the Potion stays.'),
];
