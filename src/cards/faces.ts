// Short card faces for the web app: pictures, badge and a short, color-coded line.
// The rules engine's card text stays unchanged; the full text shows on large cards.
import { CARDS, ALL_CARD_IDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId, CardType } from '../../supabase/functions/_shared/rules/types.ts';
import { PICTURES, type PictureKey } from './pictures.ts';

export type FacePart = { t: string; type?: CardType };

export interface Face {
  /** What the card's painted scene shows. A face with only a badge shows just the big number. */
  pictures: PictureKey[];
  /** The rule's number, drawn as large as a picture. */
  badge?: string;
  text: FacePart[];
}

const K = (t: string): FacePart => ({ t, type: 'keeper' });
const C = (t: string): FacePart => ({ t, type: 'creeper' });
const G = (t: string): FacePart => ({ t, type: 'goal' });
const R = (t: string): FacePart => ({ t, type: 'rule' });
const A = (t: string): FacePart => ({ t, type: 'action' });
const P = (t: string): FacePart => ({ t });

/** Keepers and Creepers: the picture named after the card. */
function pictureOf(id: CardId): PictureKey {
  const key = id.slice(2);
  if (!Object.hasOwn(PICTURES, key)) throw new Error(`no picture for ${id}`);
  return key as PictureKey;
}

function keeperFace(id: CardId): Face {
  return { pictures: [pictureOf(id)], text: [P(CARDS[id]!.text)] };
}

function goalFace(id: CardId): Face {
  const goal = CARDS[id]!.goal!;
  if (goal.kind === 'keeper-count') {
    return { pictures: ['gold'], badge: String(goal.min), text: [P(`Have ${goal.min} or more `), K('Keepers')] };
  }
  const [a, b] = goal.cards.map(c => CARDS[c]!);
  return {
    pictures: [pictureOf(a!.id), pictureOf(b!.id)],
    text: [{ t: a!.name, type: a!.type }, P(' + '), { t: b!.name, type: b!.type }],
  };
}

const HANDWRITTEN: Record<CardId, Face> = {
  'basic-rules': { pictures: [], badge: '1', text: [P('Draw 1, Play 1')] },

  // Creepers: a short effect, so small cards never cut the rule off.
  'c-plague': { pictures: ['plague'], text: [P('Turn start: discard another '), K('Keeper'), P(' or '), C('Creeper'), P(', else the Plague')] },
  'c-taxes': { pictures: ['taxes'], text: [P('With '), K('Gold'), P(': both discarded')] },
  'c-dragon': { pictures: ['dragon'], text: [P('No effect; '), G('Slay the Dragon'), P(' needs it')] },
  'c-curse': { pictures: ['curse'], text: [P('With '), K('Potion'), P(': Curse discarded')] },

  // New Rules. Badges are totals; "+1" only on bonus rules.
  'r-muster-two': { pictures: [], badge: '2', text: [P('Draw 2')] },
  'r-muster-three': { pictures: [], badge: '3', text: [P('Draw 3')] },
  'r-muster-four': { pictures: [], badge: '4', text: [P('Draw 4')] },
  'r-muster-five': { pictures: [], badge: '5', text: [P('Draw 5')] },
  'r-two-deeds': { pictures: [], badge: '2', text: [P('Play 2')] },
  'r-three-deeds': { pictures: [], badge: '3', text: [P('Play 3')] },
  'r-four-deeds': { pictures: [], badge: '4', text: [P('Play 4')] },
  'r-deeds-unbound': { pictures: [], badge: 'All', text: [P('Play all')] },
  'r-lean-winter': { pictures: [], badge: '0', text: [P('Hand limit 0')] },
  'r-paupers-purse': { pictures: [], badge: '1', text: [P('Hand limit 1')] },
  'r-merchants-satchel': { pictures: [], badge: '2', text: [P('Hand limit 2')] },
  'r-small-keep': { pictures: [], badge: '2', text: [K('Keeper'), P(' limit 2')] },
  'r-modest-manor': { pictures: [], badge: '3', text: [K('Keeper'), P(' limit 3')] },
  'r-grand-estate': { pictures: [], badge: '4', text: [K('Keeper'), P(' limit 4')] },
  'r-royal-favor': { pictures: ['crown'], badge: '+1', text: [P('Most '), K('Keepers'), P(': play +1')] },
  'r-alms-for-the-poor': { pictures: ['bowl'], badge: '+1', text: [P('Fewest '), K('Keepers'), P(': draw +1')] },
  'r-tavern-night': { pictures: ['ale'], badge: '+1', text: [P('Anyone has '), K('Ale'), P(' or '), K('Lute'), P(': draw +1, play +1')] },
  'r-empty-pockets': { pictures: [], badge: '3', text: [P('Start empty-handed: draw 3 more')] },
  'r-fortunes-wheel': { pictures: ['wheel'], text: [P('Numbers on '), R('New Rules'), P(' and '), A('Actions'), P(' count one higher')] },
  'r-double-quest': { pictures: ['quest'], text: [P('Two '), G('Goals'), P(' in play; meet either')] },
  'r-blindfolded-joust': { pictures: ['blindfold'], text: [P('First play each turn is random')] },
  'r-barter': { pictures: ['scales'], text: [P('Trade unused plays for draws, end turn')] },
  'r-wandering-bard': { pictures: ['bard'], text: [P('Once a turn: trade hand '), G('Goals'), P(' for cards')] },
  'r-fortune-teller': { pictures: ['crystal'], text: [P("Once a turn: play the deck's top card free")] },

  // Actions
  'a-peasant-revolt': { pictures: ['revolt'], text: [P('Swap hands with a player')] },
  'a-pillage': { pictures: ['sack'], text: [P('Take a '), K('Keeper'), P(' from a player')] },
  'a-fair-trade': { pictures: ['trade'], text: [P('Swap a '), K('Keeper'), P(' with a player')] },
  'a-royal-edict': { pictures: ['edict'], text: [P('Discard all '), R('New Rules')] },
  'a-jesters-prank': { pictures: ['prank'], text: [P('Discard a '), R('New Rule')] },
  'a-burn-it-down': { pictures: ['burn'], text: [P('Discard any player\'s '), K('Keeper')] },
  'a-changing-of-the-guard': { pictures: ['guard'], text: [P('All hands pass left or right')] },
  'a-second-wind': { pictures: ['hourglass'], text: [P('Take another turn')] },
  'a-feast-for-all': { pictures: ['roast'], text: [P('Draw one per player, give one to each')] },
  'a-royal-bounty': { pictures: ['chest'], text: [P('Draw 3, play 2, discard the rest')] },
  'a-scouting-party': { pictures: ['spyglass'], text: [P('Draw 2, play them all')] },
  'a-lucky-find': { pictures: ['horseshoe'], text: [P('Draw 3')] },
  'a-encore': { pictures: ['trumpet'], text: [P('Play an '), A('Action'), P(' or '), R('New Rule'), P(' from the discard')] },
  'a-clean-slate': { pictures: ['broom'], text: [P('Discard your hand, draw as many')] },
  'a-pickpocket': { pictures: ['mask'], text: [P('Play a random card from a player\'s hand')] },
  'a-clean-the-stables': { pictures: ['shovel'], text: [P('Shuffle the discard into the deck')] },
  'a-lift-the-embargo': { pictures: ['unlock'], text: [P('Discard all hand and '), K('Keeper'), P(' limits')] },
  'a-cut-the-red-tape': { pictures: ['scissors'], text: [P('Discard half the '), R('New Rules'), P(', rounded down')] },
  'a-sleight-of-hand': { pictures: ['cups'], text: [P('Take a card in play into your hand ('), C('Creeper'), P(': in front of you)')] },
  'a-redistribute-the-riches': { pictures: ['split'], text: [P('Shuffle all '), K('Keepers'), P(' and deal them out')] },
  'a-holy-water': { pictures: ['water'], text: [P('Discard any player\'s '), C('Creeper')] },
  'a-pass-the-plague': { pictures: ['rat'], text: [P('Give one of your '), C('Creepers'), P(' to a player')] },
};

function buildFaces(): Record<CardId, Face> {
  const out: Record<CardId, Face> = {};
  for (const id of ALL_CARD_IDS) {
    const type = CARDS[id]!.type;
    if (type === 'keeper') out[id] = keeperFace(id);
    else if (type === 'goal') out[id] = goalFace(id);
    else {
      const face = HANDWRITTEN[id];
      if (!face) throw new Error(`no face for ${id}`);
      out[id] = face;
    }
  }
  return out;
}

export const FACES: Record<CardId, Face> = buildFaces();

export function faceOf(id: CardId): Face {
  const f = Object.hasOwn(FACES, id) ? FACES[id] : undefined;
  if (!f) throw new Error(`unknown card id: ${id}`);
  return f;
}

const WHEEL_ID: CardId = 'r-fortunes-wheel';

/** True for cards whose printed numerals Fortune's Wheel raises: other New Rules and all Actions (design 6.5). */
export function wheelRaises(id: CardId): boolean {
  const type = CARDS[id]?.type;
  return id !== WHEEL_ID && (type === 'rule' || type === 'action');
}

/** Adds one to every numeral in a text. Words such as "one" or "half" never change. */
export function raiseNumerals(text: string): string {
  return text.replace(/\d+/g, n => String(Number(n) + 1));
}

/**
 * The face as it reads while Fortune's Wheel is in play: numerals in the badge and the short text count one
 * higher on other New Rules and on Actions. Every other face is returned unchanged.
 */
export function wheelFace(id: CardId): Face {
  const face = faceOf(id);
  if (!wheelRaises(id)) return face;
  return {
    ...face,
    badge: face.badge === undefined ? undefined : raiseNumerals(face.badge),
    text: face.text.map(p => ({ ...p, t: raiseNumerals(p.t) })),
  };
}
