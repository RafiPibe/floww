// Short card faces for the web app: icons, badge and a short, color-coded line.
// The rules engine's card text stays unchanged; the full text shows on large cards.
import { CARDS, ALL_CARD_IDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId, CardType } from '../../supabase/functions/_shared/rules/types.ts';
import { ICONS, type IconKey } from './icons.ts';

export type FacePart = { t: string; type?: CardType };

export interface Face {
  icons: IconKey[];
  /** Stroke color for all icons, as a card type. Defaults to the card's own type. */
  iconColor?: CardType;
  /** Per-icon colors (goals: each needed card in its own type color). Wins over iconColor. */
  iconColors?: CardType[];
  badge?: string;
  text: FacePart[];
  /** Icon-and-label effects shown under the art instead of the text (Basic Rules, two-card Goals). */
  items?: FaceItem[];
}

const K = (t: string): FacePart => ({ t, type: 'keeper' });
const C = (t: string): FacePart => ({ t, type: 'creeper' });
const G = (t: string): FacePart => ({ t, type: 'goal' });
const R = (t: string): FacePart => ({ t, type: 'rule' });
const A = (t: string): FacePart => ({ t, type: 'action' });
const P = (t: string): FacePart => ({ t });

function iconOf(id: CardId): IconKey {
  const key = id.slice(2);
  if (!Object.hasOwn(ICONS, key)) throw new Error(`no icon for ${id}`);
  return key as IconKey;
}

function keeperFace(id: CardId): Face {
  return { icons: [iconOf(id)], text: [P(CARDS[id]!.text)] };
}

function goalFace(id: CardId): Face {
  const goal = CARDS[id]!.goal!;
  if (goal.kind === 'keeper-count') {
    return { icons: ['keep'], iconColor: 'keeper', badge: String(goal.min), text: [P(`Have ${goal.min} or more `), K('Keepers')] };
  }
  const [a, b] = goal.cards.map(c => CARDS[c]!);
  return {
    icons: ['quest'],
    text: [{ t: a!.name, type: a!.type }, P(' + '), { t: b!.name, type: b!.type }],
    items: [a!, b!].map(c => ({ icon: iconOf(c.id), label: { t: c.name, type: c.type } })),
  };
}

const HANDWRITTEN: Record<CardId, Face> = {
  'basic-rules': {
    icons: ['charter'],
    text: [P('Draw 1, Play 1')],
    items: [{ icon: 'draw', label: P('Draw 1') }, { icon: 'play', label: P('Play 1') }],
  },

  // Creepers: a short effect, so small cards never cut the rule off.
  'c-plague': { icons: ['plague'], text: [P('Turn start: discard another '), K('Keeper'), P(' or '), C('Creeper'), P(', else the Plague')] },
  'c-taxes': { icons: ['taxes'], text: [P('With '), K('Gold'), P(': both discarded')] },
  'c-dragon': { icons: ['dragon'], text: [P('No effect; '), G('Slay the Dragon'), P(' needs it')] },
  'c-curse': { icons: ['curse'], text: [P('With '), K('Potion'), P(': Curse discarded')] },

  // New Rules. Badges are totals; "+1" only on bonus rules.
  'r-muster-two': { icons: ['draw'], badge: '2', text: [P('Draw 2')] },
  'r-muster-three': { icons: ['draw'], badge: '3', text: [P('Draw 3')] },
  'r-muster-four': { icons: ['draw'], badge: '4', text: [P('Draw 4')] },
  'r-muster-five': { icons: ['draw'], badge: '5', text: [P('Draw 5')] },
  'r-two-deeds': { icons: ['play'], badge: '2', text: [P('Play 2')] },
  'r-three-deeds': { icons: ['play'], badge: '3', text: [P('Play 3')] },
  'r-four-deeds': { icons: ['play'], badge: '4', text: [P('Play 4')] },
  'r-deeds-unbound': { icons: ['play'], badge: 'All', text: [P('Play all')] },
  'r-lean-winter': { icons: ['hand'], badge: '0', text: [P('Hand limit 0')] },
  'r-paupers-purse': { icons: ['hand'], badge: '1', text: [P('Hand limit 1')] },
  'r-merchants-satchel': { icons: ['hand'], badge: '2', text: [P('Hand limit 2')] },
  'r-small-keep': { icons: ['keep'], iconColor: 'keeper', badge: '2', text: [K('Keeper'), P(' limit 2')] },
  'r-modest-manor': { icons: ['keep'], iconColor: 'keeper', badge: '3', text: [K('Keeper'), P(' limit 3')] },
  'r-grand-estate': { icons: ['keep'], iconColor: 'keeper', badge: '4', text: [K('Keeper'), P(' limit 4')] },
  'r-royal-favor': { icons: ['play'], badge: '+1', text: [P('Most '), K('Keepers'), P(': play +1')] },
  'r-alms-for-the-poor': { icons: ['draw'], badge: '+1', text: [P('Fewest '), K('Keepers'), P(': draw +1')] },
  'r-tavern-night': { icons: ['draw', 'play'], badge: '+1', text: [P('Anyone has '), K('Ale'), P(' or '), K('Lute'), P(': draw +1, play +1')] },
  'r-empty-pockets': { icons: ['draw'], badge: '3', text: [P('Start empty-handed: draw 3 more')] },
  'r-fortunes-wheel': { icons: ['wheel'], text: [P('Numbers on '), R('New Rules'), P(' and '), A('Actions'), P(' count one higher')] },
  'r-double-quest': { icons: ['quest'], iconColor: 'goal', text: [P('Two '), G('Goals'), P(' in play; meet either')] },
  'r-blindfolded-joust': { icons: ['random'], text: [P('First play each turn is random')] },
  'r-barter': { icons: ['scales'], text: [P('Trade unused plays for draws, end turn')] },
  'r-wandering-bard': { icons: ['redraw'], text: [P('Once a turn: trade hand '), G('Goals'), P(' for cards')] },
  'r-fortune-teller': { icons: ['crystal'], text: [P("Once a turn: play the deck's top card free")] },

  // Actions
  'a-peasant-revolt': { icons: ['swap'], text: [P('Swap hands with a player')] },
  'a-pillage': { icons: ['steal'], iconColor: 'keeper', text: [P('Take a '), K('Keeper'), P(' from a player')] },
  'a-fair-trade': { icons: ['swap'], text: [P('Swap a '), K('Keeper'), P(' with a player')] },
  'a-royal-edict': { icons: ['discard'], iconColor: 'rule', text: [P('Discard all '), R('New Rules')] },
  'a-jesters-prank': { icons: ['discard'], iconColor: 'rule', text: [P('Discard a '), R('New Rule')] },
  'a-burn-it-down': { icons: ['burn'], text: [P('Discard any player\'s '), K('Keeper')] },
  'a-changing-of-the-guard': { icons: ['rotate'], text: [P('All hands pass left or right')] },
  'a-second-wind': { icons: ['again'], text: [P('Take another turn')] },
  'a-feast-for-all': { icons: ['feast'], text: [P('Draw one per player, give one to each')] },
  'a-royal-bounty': { icons: ['draw', 'play'], text: [P('Draw 3, play 2, discard the rest')] },
  'a-scouting-party': { icons: ['draw', 'play'], text: [P('Draw 2, play them all')] },
  'a-lucky-find': { icons: ['draw'], text: [P('Draw 3')] },
  'a-encore': { icons: ['retrieve'], text: [P('Play an '), A('Action'), P(' or '), R('New Rule'), P(' from the discard')] },
  'a-clean-slate': { icons: ['redraw'], text: [P('Discard your hand, draw as many')] },
  'a-pickpocket': { icons: ['steal', 'random'], text: [P('Play a random card from a player\'s hand')] },
  'a-clean-the-stables': { icons: ['shuffle'], text: [P('Shuffle the discard into the deck')] },
  'a-lift-the-embargo': { icons: ['unlock'], text: [P('Discard all hand and '), K('Keeper'), P(' limits')] },
  'a-cut-the-red-tape': { icons: ['scissors'], text: [P('Discard half the '), R('New Rules'), P(', rounded down')] },
  'a-sleight-of-hand': { icons: ['steal'], text: [P('Take a card in play into your hand ('), C('Creeper'), P(': in front of you)')] },
  'a-redistribute-the-riches': { icons: ['deal'], iconColor: 'keeper', text: [P('Shuffle all '), K('Keepers'), P(' and deal them out')] },
  'a-holy-water': { icons: ['drop'], text: [P('Discard any player\'s '), C('Creeper')] },
  'a-pass-the-plague': { icons: ['give'], iconColor: 'creeper', text: [P('Give one of your '), C('Creepers'), P(' to a player')] },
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

export type FaceItem = { icon: IconKey; label: FacePart };

const KEEPER_BY_NAME: Record<string, CardId> = Object.fromEntries(
  ALL_CARD_IDS.filter(id => CARDS[id]!.type === 'keeper').map(id => [CARDS[id]!.name, id]),
);

/** Short faces that say all they mean in one icon ("Draw 2", "Keeper limit 2") show only the icon and label. */
const SHORT_FACE = 16;

/**
 * Icons for the effect area under the art: the face's own items, or else one for each draw, play or Keeper the
 * text mentions, in reading order. `only` is true when the icons say everything and the text is left out.
 */
export function effectItems(face: Face, type: CardType): { items: FaceItem[]; only: boolean } {
  if (face.items) return { items: face.items, only: true };
  if (type === 'keeper') return { items: [], only: false };
  const found: { at: number; item: FaceItem }[] = [];
  let at = 0;
  for (const p of face.text) {
    if (p.type === 'keeper') {
      const id = KEEPER_BY_NAME[p.t];
      found.push({ at, item: id ? { icon: iconOf(id), label: p } : { icon: 'keep', label: { t: 'Keeper', type: 'keeper' } } });
    } else if (!p.type) {
      for (const m of p.t.matchAll(/(?<!\bin )\b(draw|play)\b(?:\s+(\d+|\+1|all)\b)?/gi)) {
        const verb = m[1]!.toLowerCase() as 'draw' | 'play';
        const label = verb[0]!.toUpperCase() + verb.slice(1) + (m[2] ? ` ${m[2]}` : '');
        found.push({ at: at + m.index!, item: { icon: verb, label: { t: label } } });
      }
    }
    at += p.t.length;
  }
  // Keep the first of each icon, at most three so the row fits a hand card; Keepers go first when trimming.
  const seen = new Set<string>();
  let items = found.sort((a, b) => a.at - b.at).map(f => f.item).filter(it => !seen.has(it.icon) && seen.add(it.icon));
  while (items.length > 3) {
    const k = items.map(it => it.label.type).lastIndexOf('keeper');
    items = items.filter((_, i) => i !== (k < 0 ? items.length - 1 : k));
  }
  const text = face.text.map(p => p.t).join('');
  if (items.length === 1 && text.length <= SHORT_FACE) return { items: [{ ...items[0]!, label: { t: text } }], only: true };
  return { items, only: false };
}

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
