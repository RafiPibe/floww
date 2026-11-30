import { useId, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardId, CardType } from '../../supabase/functions/_shared/rules/types.ts';
import { typeColor, typeLabel, typeTextColor, typeWordColor } from '../theme.ts';
import { ICONS, type IconKey } from './icons.ts';
import { effectItems, faceOf, raiseNumerals, wheelFace, wheelRaises, type Face, type FaceItem } from './faces.ts';
import { artFor } from './art.ts';
import { play as playSound, playHover } from '../sound/sound.ts';
import './card.css';

export type CardSize = 'chip' | 'small' | 'hand' | 'large';

const WIDTH: Record<Exclude<CardSize, 'chip'>, number> = { small: 112, hand: 140, large: 300 };

/** Face text longer than this many characters is set a little smaller. */
const LONG_EFFECT = 30;
const LONG_FLAVOUR = 60;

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

export function Icon({ k, color, size, strokeWidth = 2.6 }: { k: IconKey; color: string; size: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={ICONS[k]} />
    </svg>
  );
}

// Icons sit on the type-colored art panel, so they are drawn in parchment; the face text below names the types.
const PANEL_INK = '#F3E6C8';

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

const INK = '#2B1D14';

/** Effects as icons with a label under each, joined by a plus on Goals. */
function FaceItems({ items, join, compact }: { items: FaceItem[]; join: boolean; compact: boolean }) {
  const out: ReactNode[] = [];
  items.forEach((it, i) => {
    if (i > 0 && join) out.push(<span key={`p${i}`} className="fl-card__items-plus" aria-hidden="true">+</span>);
    out.push(
      <span key={i} className="fl-card__item">
        <Icon k={it.icon} color={INK} size={28} strokeWidth={3.2} />
        <span className={it.label.type ? 'fl-card__word' : undefined} style={it.label.type ? { color: typeWordColor(it.label.type) } : undefined}>
          {it.label.t}
        </span>
      </span>,
    );
  });
  const cls = compact ? 'fl-card__items fl-card__items--compact' : 'fl-card__items';
  return <span className={cls} data-testid="card-items">{out}</span>;
}

function ArtBox({ id, face, type, width }: { id: CardId; face: Face; type: CardType; width: number }) {
  const art = artFor(id);
  if (art) {
    return (
      <span className="fl-card__art" data-testid="card-art">
        <img src={art} alt="" draggable={false} />
      </span>
    );
  }
  const isGoal = type === 'goal';
  const size = Math.round(width * (face.icons.length > 1 ? 0.3 : 0.36) * (width < 130 ? 0.85 : 1));
  const items: ReactNode[] = [];
  face.icons.forEach((k, i) => {
    if (i > 0 && isGoal) items.push(<span key={`p${i}`} className="fl-card__plus" aria-hidden="true">+</span>);
    items.push(<Icon key={k + i} k={k} color={PANEL_INK} size={size} />);
  });
  return (
    <span className="fl-card__art" data-testid="card-art" data-icons={face.icons.length > 1 ? 'many' : undefined}>
      {items}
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
    const inner = (
      <>
        <Icon k={face.icons[0]!} color="#FFF8E8" size={18} strokeWidth={3} />
        <span>{def.name}</span>
        <span className="fl-chip__type">{typeLabel(def.type)}</span>
      </>
    );
    const chipName = `${def.name}, ${typeLabel(def.type)}`;
    body = interactive
      ? <button className={['fl-chip', className].filter(Boolean).join(' ')} style={chipStyle} aria-label={chipName} {...buttonProps}>{inner}</button>
      : <span role="group" aria-label={chipName} className={['fl-chip', className].filter(Boolean).join(' ')} style={chipStyle}>{inner}</span>;
  } else {
    const width = WIDTH[size];
    const isObject = def.type === 'keeper';
    const textLen = face.text.reduce((n, p) => n + p.t.length, 0);
    const long = textLen > (isObject ? LONG_FLAVOUR : LONG_EFFECT);
    const textClass = ['fl-card__text', isObject && 'fl-card__text--flavour', long && 'fl-card__text--long']
      .filter(Boolean).join(' ');
    const lines = isObject ? (size === 'small' ? 3 : 4) : (long ? 4 : 3);
    const effect = effectItems(face, def.type);
    const cardStyle = { ...vars, '--w': `${width}px`, ...style } as CSSProperties;
    const inner = (
      <>
        <span className="fl-card__panel">
          <span className="fl-card__banner">{typeLabel(def.type)}</span>
          <ArtBox id={id} face={face} type={def.type} width={width} />
          <span className="fl-card__title">{def.name}</span>
        </span>
        {effect.items.length > 0 && <FaceItems items={effect.items} join={def.type === 'goal'} compact={!effect.only} />}
        {!effect.only && (
          <span className={textClass} style={{ '--lines': effect.items.length > 0 ? Math.min(lines, 2) : lines } as CSSProperties}>
            <FaceText face={face} />
          </span>
        )}
      </>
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
