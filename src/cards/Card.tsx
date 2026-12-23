import { useId, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId } from '../../supabase/functions/_shared/rules/types.ts';
import { typeColor, typeLabel, typeTextColor, typeWordColor } from '../theme.ts';
import { faceOf, raiseNumerals, wheelFace, wheelRaises, type Face } from './faces.ts';
import { artFor } from './art.ts';
import { Picture } from './Picture.tsx';
import { play as playSound, playHover } from '../sound/sound.ts';
import './card.css';

export type CardSize = 'chip' | 'small' | 'hand' | 'large';

const WIDTH: Record<Exclude<CardSize, 'chip'>, number> = { small: 112, hand: 140, large: 300 };

/** Face text longer than this many characters is set a little smaller. */
const LONG_EFFECT = 30;
const LONG_FLAVOUR = 60;
/** Card names longer than this are set a little smaller. */
const LONG_NAME = 13;

export interface CardProps {
  id: CardId;
  size: CardSize;
  /** When set, the card is a real button that calls this on click. */
  onActivate?: () => void;
  /** When set, the card is aria-disabled and shows this reason as a tooltip. */
  disabledReason?: string;
  className?: string;
  style?: CSSProperties;
  /** True while Fortune's Wheel is in play: numerals on other New Rules and on Actions show one higher. */
  wheel?: boolean;
}

function FaceText({ face }: { face: Face }) {
  return (
    <>
      {face.text.map((p, i) =>
        p.type
          ? <span key={i} className="fl-card__word" style={{ color: typeWordColor(p.type) }}>{p.t}</span>
          : <span key={i}>{p.t}</span>,
      )}
    </>
  );
}

/** The painted scene: the card's pictures, or the rule's number as large as one. */
function Scene({ id, face }: { id: CardId; face: Face }) {
  const art = artFor(id);
  if (art) {
    return (
      <span className="fl-card__art" data-testid="card-art">
        <img src={art} alt="" draggable={false} />
      </span>
    );
  }
  const many = face.pictures.length + (face.badge ? 1 : 0) > 1;
  return (
    <span className="fl-card__art" data-testid="card-art" data-many={many ? 'true' : undefined}>
      {face.pictures.map((k) => <Picture key={k} k={k} />)}
      {face.badge && <span className="fl-card__badge" data-badge="">{face.badge}</span>}
    </span>
  );
}

export function Card({ id, size, onActivate, disabledReason, className, style, wheel = false }: CardProps) {
  const tipId = useId();
  const def = CARDS[id];
  if (!def) throw new Error(`unknown card id: ${id}`);
  const face = wheel ? wheelFace(id) : faceOf(id);
  const disabled = disabledReason !== undefined && disabledReason !== '';
  const interactive = onActivate !== undefined || disabled;

  const vars = {
    '--tc': typeColor(def.type),
    '--tt': typeTextColor(def.type),
  } as CSSProperties;

  const buttonProps = interactive
    ? {
        type: 'button' as const,
        // The click tap plays for a disabled card too: its click still opens it (the hand zooms it).
        onClick: () => {
          playSound('click');
          if (!disabled) onActivate?.();
        },
        // Mouse only: on touch the tap sound is enough.
        onPointerEnter: (e: PointerEvent) => {
          if (e.pointerType === 'mouse') playHover();
        },
        'aria-disabled': disabled ? ('true' as const) : undefined,
        'aria-describedby': disabled ? tipId : undefined,
        title: disabled ? disabledReason : undefined,
      }
    : {};

  let body: ReactNode;
  if (size === 'chip') {
    const chipStyle = { ...vars, ...style };
    const chipCls = ['fl-chip', def.type === 'creeper' && 'fl-chip--creeper', className].filter(Boolean).join(' ');
    const inner = (
      <>
        {face.pictures[0] && <Picture k={face.pictures[0]} />}
        <span>{def.name}</span>
        <span className="fl-chip__type">{typeLabel(def.type)}</span>
      </>
    );
    const chipName = `${def.name}, ${typeLabel(def.type)}`;
    body = interactive
      ? <button className={chipCls} style={chipStyle} aria-label={chipName} {...buttonProps}>{inner}</button>
      : <span role="group" aria-label={chipName} className={chipCls} style={chipStyle}>{inner}</span>;
  } else {
    const width = WIDTH[size];
    const isObject = def.type === 'keeper';
    const textLen = face.text.reduce((n, p) => n + p.t.length, 0);
    const long = textLen > (isObject ? LONG_FLAVOUR : LONG_EFFECT);
    const textClass = ['fl-card__text', isObject && 'fl-card__text--flavour', long && 'fl-card__text--long'].filter(Boolean).join(' ');
    const titleClass = ['fl-card__title', def.name.length > LONG_NAME && 'fl-card__title--long'].filter(Boolean).join(' ');
    const lines = isObject ? (size === 'small' ? 3 : 4) : (long ? 4 : 3);
    const cardStyle = { ...vars, '--w': `${width}px`, ...style } as CSSProperties;
    const inner = (
      // A wrapper, because a button centres its content and the page must start at the top.
      <span className="fl-card__page">
        <Scene id={id} face={face} />
        <span className={titleClass}>{def.name}</span>
        <span className="fl-card__banner">{typeLabel(def.type)}</span>
        <span className={textClass} style={{ '--lines': lines } as CSSProperties}>
          <FaceText face={face} />
        </span>
      </span>
    );
    const cls = ['fl-card', `fl-card--${size}`, className].filter(Boolean).join(' ');
    body = interactive
      ? <button className={cls} style={cardStyle} {...buttonProps}>{inner}</button>
      : <div className={cls} style={cardStyle}>{inner}</div>;
  }

  // The full rules go below a large card, unless the face already says the same (a Keeper's flavour line).
  const faceText = face.text.map((p) => p.t).join('');
  const rulesText = wheel && wheelRaises(id) ? raiseNumerals(def.text) : def.text;
  const rules = size === 'large' && rulesText.trim() !== faceText.trim()
    ? <p className="fl-card__rules" style={{ '--w': `${WIDTH.large}px` } as CSSProperties}>{rulesText}</p>
    : null;

  if (!disabled && !rules) return body;
  return (
    <div className="fl-card-wrap">
      {body}
      {disabled && <span role="tooltip" id={tipId} className="fl-card__tip">{disabledReason}</span>}
      {rules}
    </div>
  );
}

export function CardBack({ size = 'small', className, style }: { size?: Exclude<CardSize, 'chip'>; className?: string; style?: CSSProperties }) {
  return (
    <span
      className={['fl-card-back', className].filter(Boolean).join(' ')}
      style={{ '--w': `${WIDTH[size]}px`, ...style } as CSSProperties}
      role="img"
      aria-label="Face-down card"
      data-testid="card-back"
    />
  );
}
