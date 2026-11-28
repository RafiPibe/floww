// Target Actions (spec 6.6): Peasant Revolt, Pillage, Fair Trade, Burn It Down, Changing of the Guard,
// Sleight of Hand, Redistribute the Riches, Holy Water, Pass the Plague.
// "Another player" means an active player other than the actor. With no valid target an Action does nothing
// (it is still discarded by the engine's discard-card effect). Every prompt goes to the actor.
import type { CardId, CardType, GameState, PlayerId, Prompt } from '../types.ts';
import { card, isType } from '../cards/index.ts';
import { activePlayers, findCard, getPlayer, nextPlayer, placeCardFor, removeFromZone } from '../zones.ts';
import { shuffle } from '../rng.ts';
import { createPrompt } from '../prompts.ts';
import { addLog, registerResume } from '../engine.ts';
import { ruleLeftPlay } from '../newRules.ts';
import { registerAction } from './registry.ts';

const PEASANT_REVOLT: CardId = 'a-peasant-revolt';
const PILLAGE: CardId = 'a-pillage';
const FAIR_TRADE: CardId = 'a-fair-trade';
const BURN_IT_DOWN: CardId = 'a-burn-it-down';
const CHANGING_OF_THE_GUARD: CardId = 'a-changing-of-the-guard';
const SLEIGHT_OF_HAND: CardId = 'a-sleight-of-hand';
const REDISTRIBUTE_THE_RICHES: CardId = 'a-redistribute-the-riches';
const HOLY_WATER: CardId = 'a-holy-water';
const PASS_THE_PLAGUE: CardId = 'a-pass-the-plague';

function nameOf(s: GameState, p: PlayerId): string { return getPlayer(s, p).name; }

/** Active players other than p, in seat order. */
function otherPlayers(s: GameState, p: PlayerId): PlayerId[] {
  return activePlayers(s).filter(x => x.id !== p).map(x => x.id);
}

/** Cards of type t in front of the given players, in seat order. */
function inPlayOfType(s: GameState, players: PlayerId[], t: CardType): CardId[] {
  return players.flatMap(p => getPlayer(s, p).inPlay.filter(id => isType(id, t)));
}

function allActive(s: GameState): PlayerId[] { return activePlayers(s).map(x => x.id); }

/** Owner of a card in front of an active player, or null if it is no longer there. */
function ownerInPlay(s: GameState, id: CardId): PlayerId | null {
  const loc = findCard(s, id);
  if (loc.zone !== 'inPlay' || getPlayer(s, loc.player!).removed) return null;
  return loc.player!;
}

function ask(s: GameState, p: PlayerId, kind: Prompt['kind'], options: string[], handler: string,
  data: Record<string, unknown>, now: number): void {
  createPrompt(s, { player: p, kind, options, min: 1, max: 1, resume: { handler, data } }, now);
}

function discardFromPlay(s: GameState, id: CardId): void {
  removeFromZone(s, id);
  s.discard.push(id);
}

// --- Peasant Revolt: swap hands with another player -----------------------------------

registerAction(PEASANT_REVOLT, {
  start(s, p, now) {
    const others = otherPlayers(s, p);
    if (others.length === 0) return;
    ask(s, p, 'choose-player', others, `${PEASANT_REVOLT}:1`, {}, now);
  },
});

registerResume(`${PEASANT_REVOLT}:1`, (s, pr, choice) => {
  const me = getPlayer(s, pr.player);
  const them = getPlayer(s, choice[0]!);
  if (them.removed) return;
  [me.hand, them.hand] = [them.hand, me.hand];
  addLog(s, `${me.name} swapped hands with ${them.name}.`);
});

// --- Pillage: take a Keeper from another player ------------------------------------------

registerAction(PILLAGE, {
  start(s, p, now) {
    const keepers = inPlayOfType(s, otherPlayers(s, p), 'keeper');
    if (keepers.length === 0) return;
    ask(s, p, 'choose-cards', keepers, `${PILLAGE}:1`, {}, now);
  },
});

registerResume(`${PILLAGE}:1`, (s, pr, choice) => {
  const id = choice[0]!;
  const owner = ownerInPlay(s, id);
  if (owner === null || owner === pr.player) return;
  removeFromZone(s, id);
  getPlayer(s, pr.player).inPlay.push(id);
  addLog(s, `${nameOf(s, pr.player)} took ${card(id).name} from ${nameOf(s, owner)}.`);
});

// --- Fair Trade: swap one own Keeper for one of another player's -------------------------
// Decided once at start: if the actor has no Keeper or no other player has one, nothing happens.

registerAction(FAIR_TRADE, {
  start(s, p, now) {
    const mine = inPlayOfType(s, [p], 'keeper');
    if (mine.length === 0 || inPlayOfType(s, otherPlayers(s, p), 'keeper').length === 0) return;
    ask(s, p, 'choose-cards', mine, `${FAIR_TRADE}:1`, {}, now);
  },
});

registerResume(`${FAIR_TRADE}:1`, (s, pr, choice, now) => {
  const theirs = inPlayOfType(s, otherPlayers(s, pr.player), 'keeper');
  if (theirs.length === 0) return;
  ask(s, pr.player, 'choose-cards', theirs, `${FAIR_TRADE}:2`, { mine: choice[0]! }, now);
});

registerResume(`${FAIR_TRADE}:2`, (s, pr, choice) => {
  const mine = pr.resume.data.mine as CardId;
  const theirs = choice[0]!;
  const owner = ownerInPlay(s, theirs);
  if (ownerInPlay(s, mine) !== pr.player || owner === null || owner === pr.player) return;
  removeFromZone(s, mine);
  removeFromZone(s, theirs);
  getPlayer(s, pr.player).inPlay.push(theirs);
  getPlayer(s, owner).inPlay.push(mine);
  addLog(s, `${nameOf(s, pr.player)} traded ${card(mine).name} for ${nameOf(s, owner)}'s ${card(theirs).name}.`);
});

// --- Burn It Down: discard any Keeper in play --------------------------------------------

registerAction(BURN_IT_DOWN, {
  start(s, p, now) {
    const keepers = inPlayOfType(s, allActive(s), 'keeper');
    if (keepers.length === 0) return;
    ask(s, p, 'choose-cards', keepers, `${BURN_IT_DOWN}:1`, {}, now);
  },
});

registerResume(`${BURN_IT_DOWN}:1`, (s, pr, choice) => {
  const id = choice[0]!;
  if (ownerInPlay(s, id) === null) return;
  discardFromPlay(s, id);
  addLog(s, `${nameOf(s, pr.player)} burned ${card(id).name}.`);
});

// --- Changing of the Guard: every active player passes their whole hand left or right -----
// Left is the next seat clockwise (nextPlayer). All hands move at once.

registerAction(CHANGING_OF_THE_GUARD, {
  start(s, p, now) {
    if (otherPlayers(s, p).length === 0) return;
    ask(s, p, 'choose-direction', ['left', 'right'], `${CHANGING_OF_THE_GUARD}:1`, {}, now);
  },
});

registerResume(`${CHANGING_OF_THE_GUARD}:1`, (s, pr, choice) => {
  const dir = choice[0]!;
  const players = activePlayers(s);
  const before = new Map<PlayerId, CardId[]>(players.map(x => [x.id, x.hand]));
  for (const x of players) {
    const next = nextPlayer(s, x.id);
    if (dir === 'left') getPlayer(s, next).hand = before.get(x.id)!;
    else x.hand = before.get(next)!;
  }
  addLog(s, `${nameOf(s, pr.player)} had every hand passed ${dir}.`);
});

// --- Sleight of Hand: take any Keeper, Creeper, Goal, or New Rule in play ------------------
// Keepers, Goals, and New Rules go to the actor's hand; a Creeper goes in front of the actor.
// The Basic Rules card is not a New Rule and cannot be taken.

registerAction(SLEIGHT_OF_HAND, {
  start(s, p, now) {
    const options = [...allActive(s).flatMap(x => getPlayer(s, x).inPlay), ...s.goals, ...s.rules];
    if (options.length === 0) return;
    ask(s, p, 'choose-cards', options, `${SLEIGHT_OF_HAND}:1`, {}, now);
  },
});

registerResume(`${SLEIGHT_OF_HAND}:1`, (s, pr, choice, now) => {
  const id = choice[0]!;
  const p = pr.player;
  const zone = findCard(s, id).zone;
  if (zone === 'rules') {
    ruleLeftPlay(s, id, p, now);
    getPlayer(s, p).hand.push(id);
  } else if (zone === 'goals' || (zone === 'inPlay' && ownerInPlay(s, id) !== null)) {
    removeFromZone(s, id);
    placeCardFor(s, p, id);
  } else {
    return;
  }
  addLog(s, `${nameOf(s, p)} took ${card(id).name}.`);
});

// --- Redistribute the Riches: collect every Keeper, shuffle, deal from the actor clockwise -----

registerAction(REDISTRIBUTE_THE_RICHES, {
  start(s, p) {
    const players = activePlayers(s);
    const sack = players.flatMap(x => x.inPlay.filter(id => isType(id, 'keeper')));
    if (sack.length === 0) return;
    for (const x of players) x.inPlay = x.inPlay.filter(id => !isType(id, 'keeper'));
    shuffle(s, sack);
    let to = p;
    for (const id of sack) {
      getPlayer(s, to).inPlay.push(id);
      to = nextPlayer(s, to);
    }
    addLog(s, `${nameOf(s, p)} redistributed ${sack.length} ${sack.length === 1 ? 'Keeper' : 'Keepers'}.`);
  },
});

// --- Holy Water: discard any Creeper in play -------------------------------------------------

registerAction(HOLY_WATER, {
  start(s, p, now) {
    const creepers = inPlayOfType(s, allActive(s), 'creeper');
    if (creepers.length === 0) return;
    ask(s, p, 'choose-cards', creepers, `${HOLY_WATER}:1`, {}, now);
  },
});

registerResume(`${HOLY_WATER}:1`, (s, pr, choice) => {
  const id = choice[0]!;
  if (ownerInPlay(s, id) === null) return;
  discardFromPlay(s, id);
  addLog(s, `${nameOf(s, pr.player)} washed away ${card(id).name}.`);
});

// --- Pass the Plague: move one own Creeper in front of another player ----------------------

registerAction(PASS_THE_PLAGUE, {
  start(s, p, now) {
    const mine = inPlayOfType(s, [p], 'creeper');
    if (mine.length === 0 || otherPlayers(s, p).length === 0) return;
    ask(s, p, 'choose-cards', mine, `${PASS_THE_PLAGUE}:1`, {}, now);
  },
});

registerResume(`${PASS_THE_PLAGUE}:1`, (s, pr, choice, now) => {
  const others = otherPlayers(s, pr.player);
  if (others.length === 0) return;
  ask(s, pr.player, 'choose-player', others, `${PASS_THE_PLAGUE}:2`, { creeper: choice[0]! }, now);
});

registerResume(`${PASS_THE_PLAGUE}:2`, (s, pr, choice) => {
  const id = pr.resume.data.creeper as CardId;
  const to = getPlayer(s, choice[0]!);
  if (to.removed || ownerInPlay(s, id) !== pr.player) return;
  removeFromZone(s, id);
  to.inPlay.push(id);
  addLog(s, `${nameOf(s, pr.player)} passed ${card(id).name} to ${to.name}.`);
});
