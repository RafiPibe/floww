// A choice the server waits for from me, shown as a modal dialog over the table. Each option is a card or a
// player badge; Confirm is enabled only when the choice fits the prompt's min, max and targets, the same
// checks the engine makes (validateAnswer in supabase/functions/_shared/rules/prompts.ts). The answer is sent
// as { type: 'answer', promptId, choice } through the table's move path. An answer is required, so Escape
// does not close the dialog, but any card in it can be opened large to read.
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Card } from '../cards/Card.tsx';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId, CardType, PlayerView, PromptView } from '../../supabase/functions/_shared/rules/types.ts';
import { typeLabel, typeWordColor } from '../theme.ts';
import { PromptCountdown } from './Timer.tsx';
import type { OpenZoom } from './types.ts';

export interface PromptModalProps {
  prompt: PromptView;
  view: PlayerView;
  wheel: boolean;
  /** True while a move is in flight: Confirm waits. */
  busy: boolean;
  /** True while a card zoom is open over the prompt: the zoom owns the keyboard then. */
  suspended: boolean;
  onAnswer: (choice: string[]) => void;
  onZoom: OpenZoom;
  /** Where the focus goes when the prompt closes and the element it came from is gone (the hand region). */
  fallbackFocus?: RefObject<HTMLElement | null>;
  /** Opens the leave confirmation; the prompt covers the header's Leave, so it offers its own. */
  onLeave?: () => void;
}

/** True when an element is still on the page and can take the focus. */
function canFocus(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected || el === document.body) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
  return el.tabIndex >= 0 || el.hasAttribute('tabindex');
}

/** A card type word or card name in its type color; the word itself is always there. */
function Word({ type, children }: { type: CardType; children: ReactNode }) {
  return (
    <span className="fl-word" data-type={type} style={{ color: typeWordColor(type) }}>
      {children}
    </span>
  );
}

function CardName({ id }: { id: CardId }) {
  const def = CARDS[id];
  if (!def) return <>{id}</>;
  return <Word type={def.type}>{def.name}</Word>;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function countTitle(min: number, max: number): string {
  if (min === max) return max === 1 ? 'Choose a card' : `Choose ${max} cards`;
  if (min === 0) return `Choose up to ${plural(max, 'card', 'cards')}`;
  return `Choose ${min} to ${max} cards`;
}

/** True when a list answer fits the prompt, as the engine checks it. */
export function validList(prompt: PromptView, picked: string[]): boolean {
  return (
    new Set(picked).size === picked.length &&
    picked.every((c) => prompt.options.includes(c)) &&
    picked.length >= prompt.min &&
    picked.length <= prompt.max
  );
}

/** True when every target has a card and no card is given twice. */
export function validAssign(prompt: PromptView, slots: Array<string | null>): boolean {
  const targets = prompt.targets ?? [];
  const filled = slots.filter((c): c is string => c !== null);
  return (
    slots.length === targets.length &&
    filled.length === targets.length &&
    new Set(filled).size === filled.length &&
    filled.every((c) => prompt.options.includes(c))
  );
}

function initial(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?';
}

export function PromptModal({ prompt, view, wheel, busy, suspended, onAnswer, onZoom, fallbackFocus, onLeave }: PromptModalProps) {
  const titleId = useId();
  const helpId = useId();
  const box = useRef<HTMLDivElement>(null);
  const assign = prompt.kind === 'assign-cards';
  const targets = prompt.targets ?? [];

  const [picked, setPicked] = useState<string[]>([]);
  const [slots, setSlots] = useState<Array<string | null>>(() => targets.map(() => null));
  const [held, setHeld] = useState<string | null>(null);

  const nameOf = (id: string) => (id === view.me ? 'You' : view.players.find((p) => p.id === id)?.name ?? 'A player');
  const cardName = (id: string) => CARDS[id]?.name ?? id;

  // Move the focus into the dialog when it opens, and give it back when it closes. While a card zoom is open
  // the zoom keeps the focus; the trap below moves it in once the zoom closes.
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!suspendedRef.current) {
      const first = box.current?.querySelector<HTMLElement>('button:not([disabled])');
      (first ?? box.current)?.focus();
    }
    return () => {
      // The element may have left with the answer (a card played or discarded); then the hand takes the focus.
      if (canFocus(before)) before.focus();
      else fallbackFocus?.current?.focus();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep Tab inside the dialog, and pull the focus back if it lands outside while no zoom is open.
  useEffect(() => {
    if (suspended) return;
    const items = () => [...(box.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])];
    if (box.current && !box.current.contains(document.activeElement)) (items()[0] ?? box.current).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !box.current) return;
      const list = items();
      if (list.length === 0) return;
      const at = list.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? list.length - 1 : at - 1) : (at + 1) % list.length;
      e.preventDefault();
      list[next]!.focus();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (box.current && e.target instanceof Node && !box.current.contains(e.target)) (items()[0] ?? box.current).focus();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [suspended]);

  const toggle = (id: string) => {
    setPicked((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (prompt.max === 1) return [id];
      if (cur.length >= prompt.max) return cur;
      return [...cur, id];
    });
  };

  const tapSlot = (i: number) => {
    if (held === null) {
      // With no card in hand, a filled place gives its card back.
      setSlots((cur) => cur.map((c, j) => (j === i ? null : c)));
      return;
    }
    setSlots((cur) => cur.map((c, j) => (j === i ? held : c === held ? null : c)));
    setHeld(null);
  };

  const valid = assign ? validAssign(prompt, slots) : validList(prompt, picked);
  const choice = assign ? slots.filter((c): c is string => c !== null) : picked;

  // Heading, help line and the eyebrow that names the Action asking.
  let title: ReactNode;
  let help: ReactNode;
  // The newest Action resolving; a Goal waiting there with Double Quest is not an Action asking.
  const action = view.resolving.filter((id) => CARDS[id]?.type === 'action').at(-1);
  let showAction = action !== undefined;
  // Double Quest with two Goals in play: the new Goal waits on top of resolving while I pick an old one.
  const top = view.resolving.at(-1);
  const newGoal =
    prompt.kind === 'choose-cards' &&
    top !== undefined &&
    CARDS[top]?.type === 'goal' &&
    prompt.options.length > 0 &&
    prompt.options.every((id) => CARDS[id]?.type === 'goal' && view.goals.includes(id))
      ? top
      : null;
  switch (prompt.kind) {
    case 'choose-player':
      title = prompt.max === 1 ? 'Choose a player' : 'Choose players';
      help = 'Pick a player, then press Confirm.';
      break;
    case 'choose-cards':
      if (newGoal) {
        showAction = false;
        title = (
          <>
            Choose the old <Word type="goal">Goal</Word> to discard
          </>
        );
        help = (
          <>
            <CardName id={newGoal} /> is coming into play, and <CardName id="r-double-quest" /> allows only two{' '}
            <Word type="goal">Goals</Word>.
          </>
        );
        break;
      }
      title = countTitle(prompt.min, prompt.max);
      help =
        prompt.max > 1
          ? `Picked cards are numbered in the order you choose them.${prompt.min === 0 ? ' You may also choose none.' : ''}`
          : prompt.min === 0
            ? 'You may also choose none.'
            : 'Pick a card, then press Confirm.';
      break;
    case 'choose-direction':
      title = 'Choose a direction';
      help = 'Pick left or right, then press Confirm.';
      break;
    case 'assign-cards':
      title = 'Give each player a card';
      help = 'Pick a card, then the player who gets it. Pick a filled place to take its card back.';
      break;
    case 'discard-to-limit': {
      showAction = false;
      title = `Discard ${plural(prompt.max, 'card', 'cards')}`;
      const inHand = prompt.options.every((id) => view.hand.includes(id));
      const limit = inHand ? view.limits.hand : view.limits.keeper;
      help = inHand ? (
        <>You are over the Hand limit{limit !== null ? ` of ${limit}` : ''}.</>
      ) : (
        <>
          You are over the <Word type="keeper">Keeper</Word> limit{limit !== null ? ` of ${limit}` : ''}.
        </>
      );
      break;
    }
    case 'choose-goal-to-keep':
      showAction = false;
      title = (
        <>
          Choose the <Word type="goal">Goal</Word> to keep
        </>
      );
      help = (
        <>
          <CardName id="r-double-quest" /> has left play, so only one <Word type="goal">Goal</Word> stays.
        </>
      );
      break;
    case 'plague-discard':
      showAction = false;
      title = (
        <>
          Discard a card for the <CardName id="c-plague" />
        </>
      );
      help = (
        <>
          At the start of your turn the <CardName id="c-plague" /> takes one of your other{' '}
          <Word type="keeper">Keepers</Word> or <Word type="creeper">Creepers</Word>.
        </>
      );
      break;
  }

  const cardOption = (id: string) => {
    const def = CARDS[id];
    const name = cardName(id);
    const type = def ? typeLabel(def.type) : '';
    const order = picked.indexOf(id);
    const givenTo = assign ? slots.indexOf(id) : -1;
    const pressed = assign ? held === id : order >= 0;
    const label = [name, type, givenTo >= 0 ? `to ${nameOf(targets[givenTo]!)}` : null].filter(Boolean).join(', ');
    return (
      <div key={id} className="fl-prompt__option">
        <button
          type="button"
          className={['fl-prompt__pick', pressed && 'fl-prompt__pick--on', givenTo >= 0 && 'fl-prompt__pick--given'].filter(Boolean).join(' ')}
          aria-pressed={pressed}
          aria-label={label}
          onClick={() => (assign ? setHeld((h) => (h === id ? null : id)) : toggle(id))}
        >
          {def ? <Card id={id} size="small" wheel={wheel} /> : <span className="fl-prompt__unknown">{id}</span>}
          {!assign && order >= 0 && (
            <span className="fl-prompt__mark" aria-hidden="true">
              {prompt.max > 1 ? order + 1 : '✓'}
            </span>
          )}
        </button>
        {/* Below the card, not over it, so the card's own text stays readable. */}
        {givenTo >= 0 && (
          <span className="fl-prompt__to" aria-hidden="true">
            To {nameOf(targets[givenTo]!)}
          </span>
        )}
        {def && (
          <button type="button" className="fl-prompt__read" aria-label={`Read ${name}`} onClick={() => onZoom(id, 'table')}>
            Read
          </button>
        )}
      </div>
    );
  };

  const playerOption = (id: string) => {
    const p = view.players.find((x) => x.id === id);
    const name = nameOf(id);
    const pressed = picked.includes(id);
    return (
      <button
        key={id}
        type="button"
        className={['fl-prompt__player', pressed && 'fl-prompt__player--on'].filter(Boolean).join(' ')}
        aria-pressed={pressed}
        onClick={() => toggle(id)}
      >
        <span className="fl-prompt__badge" aria-hidden="true">{initial(name)}</span>
        <span className="fl-prompt__pname">{name}</span>
        {p && <span className="fl-prompt__pmeta">{plural(p.handCount, 'card', 'cards')}</span>}
      </button>
    );
  };

  let body: ReactNode;
  if (prompt.kind === 'choose-player') {
    body = <div className="fl-prompt__players">{prompt.options.map(playerOption)}</div>;
  } else if (prompt.kind === 'choose-direction') {
    body = (
      <div className="fl-prompt__players">
        {prompt.options.map((dir) => {
          const pressed = picked.includes(dir);
          const left = dir === 'left';
          return (
            <button
              key={dir}
              type="button"
              className={['fl-prompt__player', 'fl-prompt__dir', pressed && 'fl-prompt__player--on'].filter(Boolean).join(' ')}
              aria-pressed={pressed}
              onClick={() => toggle(dir)}
            >
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={left ? undefined : ({ transform: 'scaleX(-1)' } as CSSProperties)}>
                <path d="M20 12H5M11 6l-6 6 6 6" />
              </svg>
              <span className="fl-prompt__pname">{left ? 'Left' : dir === 'right' ? 'Right' : dir}</span>
            </button>
          );
        })}
      </div>
    );
  } else if (assign) {
    body = (
      <>
        <div className="fl-prompt__cards">{prompt.options.map(cardOption)}</div>
        <div className="fl-prompt__players fl-prompt__targets">
          {targets.map((t, i) => {
            const card = slots[i] ?? null;
            const name = nameOf(t);
            return (
              <button
                key={i}
                type="button"
                className={['fl-prompt__player', card && 'fl-prompt__player--on', held !== null && 'fl-prompt__player--ready'].filter(Boolean).join(' ')}
                aria-label={card ? `${name}, gets ${cardName(card)}` : `${name}, no card yet`}
                onClick={() => tapSlot(i)}
              >
                <span className="fl-prompt__badge" aria-hidden="true">{initial(name)}</span>
                <span className="fl-prompt__pname">{name}</span>
                <span className="fl-prompt__pmeta">{card ? <>gets <CardName id={card} /></> : 'No card yet'}</span>
              </button>
            );
          })}
        </div>
      </>
    );
  } else {
    body = <div className="fl-prompt__cards">{prompt.options.map(cardOption)}</div>;
  }

  const count = assign
    ? `${choice.length} of ${targets.length} given`
    : prompt.max > 1
      ? `${picked.length} of ${prompt.min === prompt.max ? prompt.max : `up to ${prompt.max}`} chosen`
      : null;

  return (
    <div className="fl-prompt">
      <div
        ref={box}
        className="fl-prompt__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={helpId}
        tabIndex={-1}
        data-testid="prompt"
        data-kind={prompt.kind}
        data-min={prompt.min}
        data-max={prompt.max}
      >
        <div className="fl-prompt__head">
          <div>
            {showAction && action && (
              <p className="fl-prompt__from">
                <CardName id={action} />
              </p>
            )}
            <h2 id={titleId} className="fl-prompt__title">{title}</h2>
          </div>
          <PromptCountdown deadline={prompt.deadline} />
        </div>
        <p id={helpId} className="fl-prompt__help">{help}</p>
        {body}
        <div className="fl-prompt__foot">
          {onLeave && (
            <button type="button" className="fl-prompt__leave" onClick={onLeave}>
              Leave game
            </button>
          )}
          {count && <span className="fl-prompt__count">{count}</span>}
          <button
            type="button"
            className="fl-turn-btn fl-turn-btn--end fl-prompt__confirm"
            disabled={!valid || busy}
            onClick={() => valid && !busy && onAnswer(choice)}
          >
            Confirm
          </button>
        </div>
      </div>
    </div>
  );
}
