// Draw and play Actions (spec 6.6): Second Wind, Feast for All, Royal Bounty, Scouting Party, Lucky Find,
// Encore!, Clean Slate, Pickpocket, Clean the Stables.
// Drawn cards wait in `staging`. Each Action tracks only the cards it drew itself (an Action played from
// staging may stage cards of its own while the outer Action's chosen cards still wait there). Every staged
// card is played, given, or discarded before the Action ends, so `staging` is empty when the stack is.
// A card taken to be played (Encore!, Pickpocket) is moved to `staging` first, so nothing can touch it
// (for example an off-turn limit discard) before its play-card effect pops.
// Cards played here use `counts: false` (spec 7.2). The stack is LIFO: to play A then B, push B then A.
import type { CardId, GameState, PlayerId } from '../types.ts';
import { card, isType } from '../cards/index.ts';
import { activePlayers, drawCards, findCard, getPlayer, nextPlayer, placeCardFor, removeFromZone } from '../zones.ts';
import { num } from '../numbers.ts';
import { randInt, shuffle } from '../rng.ts';
import { createPrompt } from '../prompts.ts';
import { addLog, logDraw, registerResume } from '../engine.ts';
import { registerAction } from './registry.ts';

const SECOND_WIND: CardId = 'a-second-wind';
const FEAST_FOR_ALL: CardId = 'a-feast-for-all';
const ROYAL_BOUNTY: CardId = 'a-royal-bounty';
const SCOUTING_PARTY: CardId = 'a-scouting-party';
const LUCKY_FIND: CardId = 'a-lucky-find';
const ENCORE: CardId = 'a-encore';
const CLEAN_SLATE: CardId = 'a-clean-slate';
const PICKPOCKET: CardId = 'a-pickpocket';
const CLEAN_THE_STABLES: CardId = 'a-clean-the-stables';

function nameOf(s: GameState, p: PlayerId): string { return getPlayer(s, p).name; }

function plural(n: number, word: string): string { return `${n} ${n === 1 ? word : `${word}s`}`; }

function staged(s: GameState, id: CardId): boolean { return s.staging.includes(id); }

/** Queues the cards to be played in list order (first in the list resolves first), not counting as plays. */
function playInOrder(s: GameState, p: PlayerId, ids: CardId[]): void {
  for (const id of [...ids].reverse()) s.stack.push({ t: 'play-card', card: id, player: p, counts: false });
}

/** Moves any of `ids` still in staging to the discard pile. */
function discardStaged(s: GameState, ids: CardId[]): CardId[] {
  const out = ids.filter(id => staged(s, id));
  for (const id of out) {
    removeFromZone(s, id);
    s.discard.push(id);
  }
  return out;
}

/** Asks p to choose exactly n of `options` in order; the resume plays them (n = options.length: plays all). */
function askOrder(s: GameState, p: PlayerId, options: CardId[], n: number, handler: string, now: number): void {
  createPrompt(s, { player: p, kind: 'choose-cards', options, min: n, max: n, resume: { handler, data: { drawn: options } } }, now);
}

// --- Second Wind: take another turn after this one ------------------------------------------

registerAction(SECOND_WIND, {
  start(s, p) {
    s.turn.extraTurns += 1;
    addLog(s, `${nameOf(s, p)} will take another turn.`);
  },
});

// --- Feast for All: draw one per player, the actor gives one to each -----------------------
// Targets: active players in seat order starting with the actor, cut to the cards drawn.
// One card: it goes to the actor with no prompt (the only possible answer).

function giveFeast(s: GameState, actor: PlayerId, cards: CardId[], targets: PlayerId[], drawn: CardId[]): void {
  cards.forEach((id, i) => {
    const to = targets[i]!;
    if (!staged(s, id) || getPlayer(s, to).removed) return;
    removeFromZone(s, id);
    placeCardFor(s, to, id);
  });
  discardStaged(s, drawn);
  addLog(s, `${nameOf(s, actor)} shared out the feast.`);
}

registerAction(FEAST_FOR_ALL, {
  start(s, p, now) {
    const drawn = drawCards(s, p, activePlayers(s).length, 'staging');
    if (drawn.length === 0) return;
    const targets: PlayerId[] = [p];
    while (targets.length < drawn.length) targets.push(nextPlayer(s, targets.at(-1)!));
    if (drawn.length === 1) {
      giveFeast(s, p, drawn, targets, drawn);
      return;
    }
    createPrompt(s, {
      player: p, kind: 'assign-cards', options: drawn, targets, min: drawn.length, max: drawn.length,
      resume: { handler: `${FEAST_FOR_ALL}:1`, data: { drawn } },
    }, now);
  },
});

registerResume(`${FEAST_FOR_ALL}:1`, (s, pr, choice) => {
  giveFeast(s, pr.player, choice, pr.targets ?? [], pr.resume.data.drawn as CardId[]);
});

// --- Royal Bounty: draw 3, play 2 in the chosen order, discard the rest ---------------------

registerAction(ROYAL_BOUNTY, {
  start(s, p, now) {
    const drawn = drawCards(s, p, num(s, ROYAL_BOUNTY, 0), 'staging');
    if (drawn.length === 0) return;
    const k = Math.min(num(s, ROYAL_BOUNTY, 1), drawn.length);
    if (k === 1 && drawn.length === 1) {
      playInOrder(s, p, drawn);
      return;
    }
    askOrder(s, p, drawn, k, `${ROYAL_BOUNTY}:1`, now);
  },
});

registerResume(`${ROYAL_BOUNTY}:1`, (s, pr, choice) => {
  const drawn = pr.resume.data.drawn as CardId[];
  const chosen = choice.filter(id => staged(s, id));
  const dropped = discardStaged(s, drawn.filter(id => !choice.includes(id)));
  if (dropped.length > 0) addLog(s, `${nameOf(s, pr.player)} discarded ${dropped.map(id => card(id).name).join(', ')}.`);
  playInOrder(s, pr.player, chosen);
});

// --- Scouting Party: draw 2, play all in the chosen order -----------------------------------

registerAction(SCOUTING_PARTY, {
  start(s, p, now) {
    const drawn = drawCards(s, p, num(s, SCOUTING_PARTY, 0), 'staging');
    if (drawn.length <= 1) {
      playInOrder(s, p, drawn);
      return;
    }
    askOrder(s, p, drawn, drawn.length, `${SCOUTING_PARTY}:1`, now);
  },
});

registerResume(`${SCOUTING_PARTY}:1`, (s, pr, choice) => {
  playInOrder(s, pr.player, choice.filter(id => staged(s, id)));
});

// --- Lucky Find: draw 3 -----------------------------------------------------------------

registerAction(LUCKY_FIND, {
  start(s, p) {
    const got = drawCards(s, p, num(s, LUCKY_FIND, 0), 'hand');
    logDraw(s, p, `${nameOf(s, p)} drew ${plural(got.length, 'card')}`, got);
  },
});

// --- Encore!: play an Action or New Rule from the discard pile ------------------------------
// This Encore! card is in `resolving` while it runs, so it is never an option.

registerAction(ENCORE, {
  start(s, p, now) {
    const options = s.discard.filter(id => isType(id, 'action') || isType(id, 'rule'));
    if (options.length === 0) return;
    createPrompt(s, { player: p, kind: 'choose-cards', options, min: 1, max: 1, resume: { handler: `${ENCORE}:1`, data: {} } }, now);
  },
});

registerResume(`${ENCORE}:1`, (s, pr, choice) => {
  const id = choice[0]!;
  if (findCard(s, id).zone !== 'discard') return;
  removeFromZone(s, id);
  s.staging.push(id);
  addLog(s, `${nameOf(s, pr.player)} brought back ${card(id).name}.`);
  playInOrder(s, pr.player, [id]);
});

// --- Clean Slate: discard the hand, draw that many ------------------------------------------

registerAction(CLEAN_SLATE, {
  start(s, p) {
    const pl = getPlayer(s, p);
    const n = pl.hand.length;
    s.discard.push(...pl.hand);
    pl.hand = [];
    const got = drawCards(s, p, n, 'hand');
    logDraw(s, p, `${nameOf(s, p)} discarded ${plural(n, 'card')} and drew ${plural(got.length, 'card')}`, got);
  },
});

// --- Pickpocket: take a random card from another player's hand and play it ------------------

function pickpocketTargets(s: GameState, p: PlayerId): PlayerId[] {
  return activePlayers(s).filter(x => x.id !== p && x.hand.length > 0).map(x => x.id);
}

registerAction(PICKPOCKET, {
  start(s, p, now) {
    const options = pickpocketTargets(s, p);
    if (options.length === 0) return;
    createPrompt(s, { player: p, kind: 'choose-player', options, min: 1, max: 1, resume: { handler: `${PICKPOCKET}:1`, data: {} } }, now);
  },
});

registerResume(`${PICKPOCKET}:1`, (s, pr, choice) => {
  const from = getPlayer(s, choice[0]!);
  // The target may have been removed or emptied their hand (an off-turn limit discard) since the prompt.
  if (from.removed || from.hand.length === 0) return;
  const id = from.hand[randInt(s, from.hand.length)]!;
  removeFromZone(s, id);
  s.staging.push(id);
  addLog(s, `${nameOf(s, pr.player)} picked ${card(id).name} from ${from.name}'s pocket.`);
  playInOrder(s, pr.player, [id]);
});

// --- Clean the Stables: shuffle the discard pile into the deck -------------------------------
// This card is in `resolving` during the shuffle; its discard-card effect then leaves it alone in the pile.

registerAction(CLEAN_THE_STABLES, {
  start(s, p) {
    const n = s.discard.length;
    s.deck.push(...s.discard);
    s.discard = [];
    shuffle(s, s.deck);
    addLog(s, `${nameOf(s, p)} shuffled ${plural(n, 'card')} from the discard pile into the deck.`);
  },
});
