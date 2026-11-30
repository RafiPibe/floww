import { expect, test } from 'vitest';
import type { CardId, GameState, Move, PlayerId } from '../../supabase/functions/_shared/rules/index.ts';
import {
  ALL_CARD_IDS, applyMove, card, createGame, createPrompt, legalMoves, privateLog, publicLog, removeRule, toPlayerView,
} from '../../supabase/functions/_shared/rules/internal.ts';
import { scenario, seed4 } from './helpers.ts';

const ok = (r: ReturnType<typeof applyMove>): GameState => {
  if (!r.ok) throw new Error(`move failed: ${r.error}`);
  return r.state;
};

test('view never contains other hands or deck order', () => {
  const s = scenario({ hands: { a: ['k-sword'], b: ['k-ale'] } });
  const v = toPlayerView(s, 'a');
  expect(JSON.stringify(v)).not.toContain('k-ale');
  expect(v.players.find(x => x.id === 'b')!.handCount).toBe(1);
  expect(v.hand).toEqual(['k-sword']);
  expect(v.deckCount).toBe(s.deck.length);
  for (const id of s.deck) expect(JSON.stringify(v)).not.toContain(`"${id}"`);
  expect(JSON.parse(JSON.stringify(v))).toEqual(v);
});

test('view: turn numbers, prompts, waitingOn', () => {
  const s = scenario({ rules: ['r-double-quest', 'r-two-deeds'], goals: ['g-charge', 'g-the-feast'] });
  removeRule(s, 'r-double-quest', 'b', 0);
  const va = toPlayerView(s, 'a');
  const vb = toPlayerView(s, 'b');
  expect(va.myPrompts).toEqual([]);
  expect(vb.myPrompts).toHaveLength(1);
  expect(vb.myPrompts[0]!.kind).toBe('choose-goal-to-keep');
  expect(Object.keys(vb.myPrompts[0]!).sort()).toEqual(['deadline', 'id', 'kind', 'max', 'min', 'options', 'targets']);
  expect('resume' in vb.myPrompts[0]!).toBe(false);
  expect(JSON.stringify(vb)).not.toContain('keep-goal');
  expect(va.waitingOn).toEqual(['b']);
  expect(va.turn).toEqual({ player: 'a', plays: 0, playLimit: 2, drawCount: 1, deadline: null, pausedRemainingMs: null, phase: 'play', usedOnce: [] });
  expect(va.me).toBe('a');
  expect(va.version).toBe(s.version);
});

test('view shows the paused turn timer', () => {
  const s = scenario({ timer: 60000, hands: { a: ['r-paupers-purse', 'k-sword'], b: ['k-ale', 'k-bread', 'k-lute'] } });
  s.turn.deadline = 60000;
  expect(toPlayerView(s, 'b').turn).toMatchObject({ deadline: 60000, pausedRemainingMs: null });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'r-paupers-purse' }, 10000));
  for (const p of ['a', 'b', 'c']) expect(toPlayerView(n, p).turn).toMatchObject({ deadline: null, pausedRemainingMs: 50000 });
  const pr = n.pending[0]!;
  const m = ok(applyMove(n, 'b', { type: 'answer', promptId: pr.id, choice: ['k-ale', 'k-bread'] }, 40000));
  expect(toPlayerView(m, 'a').turn).toMatchObject({ deadline: 90000, pausedRemainingMs: null });
});

test('staging only visible to turn player', () => {
  const s = scenario({ hands: { a: ['a-royal-bounty'] }, deckTop: ['k-sword', 'k-shield', 'k-gold'] });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-royal-bounty' }, 0));
  expect(n.staging).toEqual(['k-sword', 'k-shield', 'k-gold']);
  expect(toPlayerView(n, 'a').staging).toEqual(['k-sword', 'k-shield', 'k-gold']);
  const vb = toPlayerView(n, 'b');
  expect(vb.staging).toBeNull();
  for (const id of n.staging) expect(JSON.stringify(vb)).not.toContain(id);
  expect(vb.waitingOn).toEqual(['a']);
});

test('resolving shows an Action while it waits for a prompt, to every player', () => {
  const s = scenario({ hands: { a: ['a-royal-bounty'] }, deckTop: ['k-sword', 'k-shield', 'k-gold'] });
  expect(toPlayerView(s, 'b').resolving).toEqual([]);
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-royal-bounty' }, 0));
  expect(n.resolving).toEqual(['a-royal-bounty']);
  for (const p of ['a', 'b', 'c']) expect(toPlayerView(n, p).resolving).toEqual(['a-royal-bounty']);
});

test('limits reflect Hand and Keeper limit rules, null without them', () => {
  expect(toPlayerView(scenario({}), 'a').limits).toEqual({ hand: null, keeper: null });
  const s = scenario({ rules: ['r-paupers-purse', 'r-modest-manor'] });
  expect(toPlayerView(s, 'b').limits).toEqual({ hand: 1, keeper: 3 });
});

test('hints.playable equals the play moves legalMoves gives the turn player', () => {
  const s = scenario({ rules: ['r-barter'], hands: { a: ['k-sword', 'k-shield'] } });
  const v = toPlayerView(s, 'a');
  const plays = legalMoves(s, 'a').filter(m => m.type === 'play').map(m => (m as { card: CardId }).card);
  expect(v.hints.playable).toEqual(plays);
  expect(v.hints.playable).toEqual(['k-sword', 'k-shield']);
  expect(v.hints.canEndTurn).toBe(false);
  expect(v.hints.mustPlayRandom).toBe(false);
  expect(v.hints.usable).toEqual(['barter']);
  const empty = toPlayerView(scenario({ hands: { a: [] } }), 'a');
  expect(empty.hints).toEqual({ playable: [], canEndTurn: true, mustPlayRandom: false, usable: [] });
});

test('hints are empty for a non-turn player and while a prompt is open', () => {
  const none = { playable: [], canEndTurn: false, mustPlayRandom: false, usable: [] };
  const s = scenario({ rules: ['r-barter'], hands: { a: ['k-sword'], b: ['k-ale'] } });
  expect(toPlayerView(s, 'b').hints).toEqual(none);
  const t = scenario({ rules: ['r-double-quest'], goals: ['g-charge', 'g-the-feast'], hands: { a: ['k-sword'] } });
  removeRule(t, 'r-double-quest', 'a', 0);
  expect(t.pending.length).toBeGreaterThan(0);
  expect(toPlayerView(t, 'a').hints).toEqual(none);
  expect(toPlayerView(t, 'b').hints).toEqual(none);
});

test('hints.mustPlayRandom under Blindfolded Joust before the first play', () => {
  const s = scenario({ rules: ['r-blindfolded-joust'], hands: { a: ['k-sword', 'k-shield'] } });
  expect(toPlayerView(s, 'a').hints).toEqual({ playable: [], canEndTurn: false, mustPlayRandom: true, usable: [] });
});

test('view stays JSON-safe with the new fields', () => {
  const s = scenario({ rules: ['r-barter', 'r-paupers-purse'], hands: { a: ['k-sword'], b: ['k-ale'] } });
  for (const p of ['a', 'b']) {
    const v = toPlayerView(s, p);
    expect(JSON.parse(JSON.stringify(v))).toEqual(v);
  }
  expect(JSON.stringify(toPlayerView(s, 'a'))).not.toContain('k-ale');
});

test('publicLog and privateLog: draws are counts in public, names in the drawer\'s own log', () => {
  const s = scenario({ hands: { a: ['a-lucky-find'] }, deckTop: ['k-sword', 'k-shield', 'k-gold'] });
  const n = ok(applyMove(s, 'a', { type: 'play', card: 'a-lucky-find' }, 0));
  const pub = publicLog(n).map(l => l.text);
  expect(pub).toContain('A drew 3 cards.');
  expect(pub.join(' ')).not.toMatch(/Sword|Shield|Gold/);
  expect(privateLog(n, 'a').map(l => l.text)).toContain('A drew 3 cards: Sword, Shield, Gold.');
  expect(privateLog(n, 'b').map(l => l.text)).toEqual(pub);
  expect(publicLog(n).every(l => Object.keys(l).sort().join() === 'seq,text')).toBe(true);
});

/** Plays a seeded game with legalMoves, applying every returned move check on the way. */
function playSeeded(seed: number, players: number, steps: number, onState: (s: GameState) => void): GameState {
  const ids = ['ana', 'ben', 'cy', 'dee', 'eli', 'fay'].slice(0, players);
  let s = createGame(ids.map(id => ({ id, name: id[0]!.toUpperCase() + id.slice(1) })), { seed: seed4(seed), turnTimerMs: null, now: 0 });
  onState(s);
  let r = seed >>> 0; // test-side picker, separate from the game's RNG
  const pickIndex = (n: number) => { r = (Math.imul(r, 1103515245) + 12345) >>> 0; return (r >>> 16) % n; };
  for (let i = 0; i < steps && !s.ended; i++) {
    const all: Array<{ p: PlayerId; m: Move }> = s.players.flatMap(p => legalMoves(s, p.id).map(m => ({ p: p.id, m })));
    if (all.length === 0) throw new Error(`stalled at step ${i}`);
    const pick = all[pickIndex(all.length)]!;
    s = ok(applyMove(s, pick.p, pick.m, i * 1000));
    onState(s);
  }
  return s;
}

/** Cards nobody but their holder can see: hands, the deck, and staging. */
function hiddenIds(s: GameState): Set<CardId> {
  return new Set([...s.players.flatMap(p => p.hand), ...s.deck, ...s.staging]);
}

/** Marks hidden card names in a line. Names are replaced longest first, so "Dragon" inside "Slay the Dragon" does not count. */
function markHidden(text: string, hidden: Set<CardId>): string {
  const all = [...ALL_CARD_IDS].sort((x, y) => card(y).name.length - card(x).name.length);
  let out = text;
  for (const id of all) out = out.split(card(id).name).join(hidden.has(id) ? '[[HIDDEN]]' : '#');
  return out;
}

test('public log has no hidden card names', () => {
  let checkedLines = 0;
  for (const seed of [1, 7, 42, 2026]) {
    let prev: GameState | null = null;
    playSeeded(seed, 3, 300, s => {
      if (prev) {
        // Hidden both before and after the move: never public at any point the log line could refer to.
        const before = hiddenIds(prev);
        const hidden = new Set([...hiddenIds(s)].filter(id => before.has(id)));
        for (const line of publicLog(s).slice(prev.log.length)) {
          expect(markHidden(line.text, hidden), line.text).not.toContain('[[HIDDEN]]');
          checkedLines += 1;
        }
      }
      prev = s;
    });
  }
  expect(checkedLines).toBeGreaterThan(100);
  // The check itself catches a leak.
  expect(markHidden('A drew Sword.', new Set(['k-sword']))).toContain('[[HIDDEN]]');
});

test('legalMoves: every move is accepted by applyMove across seeded states', () => {
  for (const seed of [3, 11, 99]) {
    let checked = 0;
    playSeeded(seed, 4, 200, s => {
      for (const p of s.players) {
        for (const m of legalMoves(s, p.id)) {
          const r = applyMove(s, p.id, m, 0);
          if (!r.ok) throw new Error(`seed ${seed}: legal move ${JSON.stringify(m)} for ${p.id} rejected: ${r.error}`);
          checked += 1;
        }
      }
    });
    expect(checked).toBeGreaterThan(50);
  }
});

test('legalMoves: none when game over or removed; only answers with a prompt', () => {
  const over = scenario({ hands: { a: ['k-sword'] } });
  over.ended = 'win';
  expect(legalMoves(over, 'a')).toEqual([]);

  const removed = scenario({ hands: { a: ['k-sword'] }, removed: ['c'] });
  expect(legalMoves(removed, 'c')).toEqual([]);
  expect(legalMoves(removed, 'b')).toEqual([]);
  expect(legalMoves(removed, 'a')).toEqual([{ type: 'play', card: 'k-sword' }]);

  const s = scenario({ rules: ['r-double-quest'], goals: ['g-charge', 'g-the-feast'], hands: { a: ['k-sword'] } });
  removeRule(s, 'r-double-quest', 'a', 0);
  const rng = [...s.rng];
  const moves = legalMoves(s, 'a');
  expect(s.rng).toEqual(rng); // no change to the input
  expect(moves).toHaveLength(1);
  expect(moves[0]!.type).toBe('answer');
  expect(legalMoves(s, 'b')).toEqual([]);
});

test('legalMoves: Blindfolded Joust offers play-random, not plays; end turn only when allowed', () => {
  const s = scenario({ rules: ['r-blindfolded-joust', 'r-barter'], hands: { a: ['k-sword', 'k-shield'] } });
  expect(legalMoves(s, 'a')).toEqual([{ type: 'play-random' }, { type: 'use', rule: 'barter' }]);
  const empty = scenario({ hands: { a: [] } });
  expect(legalMoves(empty, 'a')).toEqual([{ type: 'end-turn' }]);
});

test('index.ts exports only the public API', async () => {
  const pub = await import('../../supabase/functions/_shared/rules/index.ts');
  expect(Object.keys(pub).sort()).toEqual([
    'ALL_CARD_IDS', 'BASIC_RULES_ID', 'CARDS', 'MAX_PLAYERS', 'MIN_PLAYERS', 'OFF_TURN_PROMPT_MS', 'OPENING_HAND',
    'STEP_CAP', 'TURN_TIMER_OPTIONS', 'applyMove', 'card', 'checkMove', 'createGame', 'isMove', 'legalMoves',
    'privateLog', 'publicLog', 'removePlayer', 'resolveTimeout', 'toPlayerView',
  ].sort());
});

test('view: waitingDeadline is the earliest open prompt deadline, the same for every viewer', () => {
  const s = scenario({ timer: 60000, players: ['a', 'b', 'c'], hands: { a: ['k-sword'], b: ['k-ale', 'k-bread'], c: ['k-lute'] } });
  expect(toPlayerView(s, 'a').waitingDeadline).toBeNull();
  const resume = { handler: 'limit-discard', data: { limit: 'hand' } };
  createPrompt(s, { player: 'c', kind: 'discard-to-limit', options: ['k-lute'], min: 1, max: 1, resume }, 5000);
  createPrompt(s, { player: 'b', kind: 'discard-to-limit', options: ['k-ale', 'k-bread'], min: 1, max: 1, resume }, 2000);
  // The turn player's own prompt has no deadline and does not count.
  createPrompt(s, { player: 'a', kind: 'discard-to-limit', options: ['k-sword'], min: 1, max: 1, resume }, 1000);
  for (const p of ['a', 'b', 'c']) {
    const v = toPlayerView(s, p);
    expect(v.waitingDeadline).toBe(2000 + 60000);
    expect(JSON.parse(JSON.stringify(v))).toEqual(v);
  }
});

test('view: waitingDeadline is null with prompts but no turn timer', () => {
  const s = scenario({ rules: ['r-double-quest', 'r-two-deeds'], goals: ['g-charge', 'g-the-feast'] });
  removeRule(s, 'r-double-quest', 'b', 0);
  expect(toPlayerView(s, 'a').waitingOn).toEqual(['b']);
  expect(toPlayerView(s, 'a').waitingDeadline).toBeNull();
  expect(toPlayerView(s, 'b').waitingDeadline).toBeNull();
});
