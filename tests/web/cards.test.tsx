import { afterEach, describe, expect, test, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ALL_CARD_IDS, CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';

const artState = vi.hoisted(() => ({ urls: {} as Record<string, string> }));
vi.mock('../../src/cards/art.ts', () => ({
  artFor: (id: string) => artState.urls[id] ?? null,
}));

import { FACES, wheelFace } from '../../src/cards/faces.ts';
import { PICTURES } from '../../src/cards/pictures.ts';
import { Card, CardBack } from '../../src/cards/Card.tsx';
import { typeWordColor } from '../../src/theme.ts';

beforeEach(() => {
  artState.urls = {};
});
afterEach(cleanup);

describe('card faces', () => {
  test('every one of the 101 card ids has a face, and every picture exists', () => {
    expect(ALL_CARD_IDS).toHaveLength(101);
    expect(Object.keys(FACES).sort()).toEqual([...ALL_CARD_IDS].sort());
    for (const id of ALL_CARD_IDS) {
      const face = FACES[id]!;
      // The scene is never empty: a picture, a number, or both.
      expect(face.pictures.length + (face.badge ? 1 : 0), id).toBeGreaterThan(0);
      for (const key of face.pictures) expect(PICTURES[key]?.length, `${id}: ${key}`).toBeGreaterThan(0);
      expect(face.text.map(p => p.t).join('').trim().length, id).toBeGreaterThan(0);
    }
  });

  test('keepers show one own picture and their plain line from the card data', () => {
    for (const id of ALL_CARD_IDS) {
      const def = CARDS[id]!;
      if (def.type !== 'keeper') continue;
      const face = FACES[id]!;
      expect(face.pictures, id).toEqual([id.slice(2)]);
      expect(face.text, id).toHaveLength(1);
      expect(face.text[0]!.type, id).toBeUndefined();
      expect(def.text.startsWith(face.text[0]!.t), id).toBe(true);
    }
  });

  test('creepers show their own picture and a short, complete effect', () => {
    const plain = (id: string) => FACES[id]!.text.map(p => p.t).join('');
    for (const id of ['c-plague', 'c-taxes', 'c-dragon', 'c-curse']) {
      expect(FACES[id]!.pictures, id).toEqual([id.slice(2)]);
    }
    expect(plain('c-plague')).toBe('Turn start: discard another Keeper or Creeper, else the Plague');
    expect(plain('c-taxes')).toBe('With Gold: both discarded');
    expect(plain('c-dragon')).toBe('No effect; Slay the Dragon needs it');
    expect(plain('c-curse')).toBe('With Potion: Curse discarded');
    expect(FACES['c-taxes']!.text).toContainEqual({ t: 'Gold', type: 'keeper' });
    expect(FACES['c-dragon']!.text).toContainEqual({ t: 'Slay the Dragon', type: 'goal' });
  });

  test('faces print no numeral the engine writes as a word (Fortune\'s Wheel convention)', () => {
    const digits = (s: string) => new Set(s.match(/\d+/g) ?? []);
    for (const id of ALL_CARD_IDS) {
      const face = FACES[id]!;
      const engine = digits(CARDS[id]!.text);
      const shown = digits(face.text.map(p => p.t).join('') + ' ' + (face.badge ?? ''));
      for (const d of shown) expect(engine.has(d), `${id} shows ${d}`).toBe(true);
    }
    const plain = (id: string) => FACES[id]!.text.map(p => p.t).join('');
    expect(plain('a-feast-for-all')).toBe('Draw one per player, give one to each');
    expect(plain('a-royal-bounty')).toBe('Draw 3, play 2, discard the rest');
    expect(plain('a-scouting-party')).toBe('Draw 2, play them all');
    expect(plain('r-fortune-teller')).toBe("Once a turn: play the deck's top card free");
    expect(plain('a-sleight-of-hand')).toBe('Take a card in play into your hand (Creeper: in front of you)');
  });

  test('goal faces list exactly the cards the goal needs, in its order', () => {
    for (const id of ALL_CARD_IDS) {
      const def = CARDS[id]!;
      if (def.type !== 'goal' || def.goal?.kind !== 'pair') continue;
      const [a, b] = def.goal.cards;
      const face = FACES[id]!;
      expect(face.pictures, id).toEqual([a.slice(2), b.slice(2)]);
      expect(face.text, id).toEqual([
        { t: CARDS[a]!.name, type: CARDS[a]!.type },
        { t: ' + ' },
        { t: CARDS[b]!.name, type: CARDS[b]!.type },
      ]);
    }
    expect(FACES['g-slay-the-dragon']!.text[2]).toEqual({ t: 'Dragon', type: 'creeper' });
    const hoard = FACES['g-dragons-hoard']!;
    expect(hoard.text.some(p => p.type === 'keeper' && /Keepers/.test(p.t))).toBe(true);
  });

  test('new rule badges are totals; Royal Favor and Tavern Night show +1', () => {
    expect(FACES['r-muster-two']!.badge).toBe('2');
    expect(FACES['r-muster-five']!.badge).toBe('5');
    expect(FACES['r-three-deeds']!.badge).toBe('3');
    expect(FACES['r-lean-winter']!.badge).toBe('0');
    expect(FACES['r-grand-estate']!.badge).toBe('4');
    expect(FACES['r-royal-favor']!.badge).toBe('+1');
    expect(FACES['r-tavern-night']!.badge).toBe('+1');
    expect(FACES['r-small-keep']!.text).toEqual([{ t: 'Keeper', type: 'keeper' }, { t: ' limit 2' }]);
    expect(FACES['r-muster-two']!.text).toEqual([{ t: 'Draw 2' }]);
    expect(FACES['basic-rules']!.text).toEqual([{ t: 'Draw 1, Play 1' }]);
    // A rule with a single grouped number shows that number as its badge.
    for (const id of ALL_CARD_IDS) {
      const def = CARDS[id]!;
      if (def.type === 'rule' && def.group && def.numbers?.length === 1) {
        expect(FACES[id]!.badge, id).toBe(String(def.numbers[0]));
      }
    }
  });
});

describe('Card component', () => {
  test('Card renders the type name, the title, the badge and the effect', () => {
    render(<Card id="r-small-keep" size="hand" />);
    expect(screen.getByText('New Rule')).toBeInTheDocument();
    expect(screen.getByText('Small Keep')).toBeInTheDocument();
    expect(screen.getByText('Keeper', { selector: '.fl-card__word' }).parentElement).toHaveTextContent('Keeper limit 2');
    expect(screen.getByText('2', { selector: '[data-badge]' })).toBeInTheDocument();
  });

  test('a goal shows the pictures of its two cards in the scene and names them below', () => {
    render(<Card id="g-slay-the-dragon" size="small" />);
    expect(screen.getByText('Goal')).toBeInTheDocument();
    expect(screen.getByTestId('card-art').querySelectorAll('svg')).toHaveLength(2);
    expect(screen.getByText('Sword')).toHaveStyle({ color: typeWordColor('keeper') });
    // Creeper words use the brighter word purple, so they do not look like ink.
    expect(screen.getByText('Dragon')).toHaveStyle({ color: typeWordColor('creeper') });
  });

  test('a rule about a number shows the number in the scene, with no picture', () => {
    render(<Card id="r-muster-two" size="hand" />);
    const art = screen.getByTestId('card-art');
    expect(within(art).getByText('2')).toBeInTheDocument();
    expect(art.querySelector('svg')).toBeNull();
  });

  test('large adds the full rules text', () => {
    render(<Card id="a-fair-trade" size="large" />);
    expect(screen.getByText(CARDS['a-fair-trade']!.text)).toBeInTheDocument();
  });

  test('the real art slot returns null for an id with no art file', async () => {
    const real = await vi.importActual<typeof import('../../src/cards/art.ts')>('../../src/cards/art.ts');
    expect(real.artFor('no-such-card')).toBeNull();
  });

  test('Card shows an art file instead of the picture when artFor returns one', () => {
    artState.urls['k-sword'] = '/art/k-sword.png';
    render(<Card id="k-sword" size="hand" />);
    const art = screen.getByTestId('card-art');
    expect(art.querySelector('img')?.getAttribute('src')).toBe('/art/k-sword.png');
    expect(art.querySelector('svg')).toBeNull();
  });

  test('a disabled card is a button with aria-disabled and its reason', async () => {
    const onActivate = vi.fn();
    render(<Card id="k-goose" size="hand" onActivate={onActivate} disabledReason="Not your turn" />);
    const btn = screen.getByRole('button', { name: /Goose/ });
    expect(btn.tagName).toBe('BUTTON');
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAttribute('title', 'Not your turn');
    expect(btn).toHaveAccessibleDescription('Not your turn');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Not your turn');
    await userEvent.click(btn);
    expect(onActivate).not.toHaveBeenCalled();
  });

  test('an enabled card button calls onActivate; a card without one is not a button', async () => {
    const onActivate = vi.fn();
    const { unmount } = render(<Card id="a-lucky-find" size="small" onActivate={onActivate} />);
    await userEvent.click(screen.getByRole('button', { name: /Lucky Find/ }));
    expect(onActivate).toHaveBeenCalledTimes(1);
    unmount();
    render(<Card id="a-lucky-find" size="small" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  test('creeper face text uses effect styling, not flavour italics', () => {
    render(<Card id="c-plague" size="hand" />);
    const text = screen.getByText(/Turn start/).parentElement!;
    expect(text.className).toContain('fl-card__text');
    expect(text.className).not.toContain('fl-card__text--flavour');
    expect(screen.getByText('Creeper', { selector: '.fl-card__word' })).toHaveStyle({ color: typeWordColor('creeper') });
  });

  test('chips show the type word and carry it in their accessible name', () => {
    render(<><Card id="c-plague" size="chip" /><Card id="r-small-keep" size="chip" onActivate={() => {}} /><CardBack size="small" /></>);
    const plague = screen.getByRole('group', { name: 'Plague, Creeper' });
    expect(within(plague).getByText('Plague')).toBeInTheDocument();
    expect(within(plague).getByText('Creeper')).toBeVisible();
    const btn = screen.getByRole('button', { name: 'Small Keep, New Rule' });
    expect(within(btn).getByText('New Rule')).toBeInTheDocument();
    expect(screen.getByTestId('card-back')).toBeInTheDocument();
  });
});

describe("Fortune's Wheel on card faces", () => {
  test('wheelFace raises numerals on New Rules and Actions only', () => {
    expect(wheelFace('r-muster-two').badge).toBe('3');
    expect(wheelFace('r-muster-two').text).toEqual([{ t: 'Draw 3' }]);
    expect(wheelFace('r-lean-winter').badge).toBe('1');
    expect(wheelFace('r-royal-favor').badge).toBe('+2');
    expect(wheelFace('r-tavern-night').text.map(p => p.t).join('')).toContain('draw +2, play +2');
    expect(wheelFace('r-deeds-unbound').badge).toBe('All');
    expect(wheelFace('a-royal-bounty').text).toEqual([{ t: 'Draw 4, play 3, discard the rest' }]);
    expect(wheelFace('r-small-keep').text).toEqual([{ t: 'Keeper', type: 'keeper' }, { t: ' limit 3' }]);
    // The wheel never raises itself, and words, the Basic Rules and Goals stay as printed.
    expect(wheelFace('r-fortunes-wheel')).toEqual(FACES['r-fortunes-wheel']);
    expect(wheelFace('a-feast-for-all')).toEqual(FACES['a-feast-for-all']);
    expect(wheelFace('basic-rules')).toEqual(FACES['basic-rules']);
    expect(wheelFace('g-dragons-hoard')).toEqual(FACES['g-dragons-hoard']);
  });

  test('Card with wheel shows raised badge, face text and rules text', () => {
    const { unmount } = render(<Card id="r-muster-two" size="large" wheel />);
    expect(screen.getByText('3', { selector: '[data-badge]' })).toBeInTheDocument();
    expect(screen.getByText('Draw 3')).toBeInTheDocument();
    expect(screen.getByText(/draw 3 cards\. Replaces any other Muster rule\./)).toBeInTheDocument();
    unmount();
    render(<Card id="r-muster-two" size="hand" />);
    expect(screen.getByText('2', { selector: '[data-badge]' })).toBeInTheDocument();
    expect(screen.getByText('Draw 2')).toBeInTheDocument();
  });

  test('Card with wheel leaves the Basic Rules and Goals alone', () => {
    render(<><Card id="basic-rules" size="large" wheel /><Card id="g-dragons-hoard" size="hand" wheel /></>);
    expect(screen.getByText('Draw 1, Play 1')).toBeInTheDocument();
    expect(screen.getByText(CARDS['basic-rules']!.text)).toBeInTheDocument();
    expect(screen.getByText('5', { selector: '[data-badge]' })).toBeInTheDocument();
  });
});
