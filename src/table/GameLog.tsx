// The game log ("Tavern talk"). Card names and card type words are written in their type color, player
// names in gold; the word itself is always there, so color is never the only signal.
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { ALL_CARD_IDS, CARDS } from '../../supabase/functions/_shared/rules/cards/index.ts';
import type { CardType } from '../../supabase/functions/_shared/rules/types.ts';
import type { LogLine } from '../state/session.ts';
import { typeColorOnDark } from '../theme.ts';

type Token = { kind: 'type'; type: CardType } | { kind: 'player' };

const TYPE_WORDS: Array<[string, CardType]> = [
  ['Keepers', 'keeper'], ['Keeper', 'keeper'],
  ['Creepers', 'creeper'], ['Creeper', 'creeper'],
  ['Goals', 'goal'], ['Goal', 'goal'],
  ['New Rules', 'rule'], ['New Rule', 'rule'],
  ['Actions', 'action'], ['Action', 'action'],
  ['Basic Rules', 'basic'],
];

const CARD_WORDS: Array<[string, CardType]> = ALL_CARD_IDS.map((id) => [CARDS[id]!.name, CARDS[id]!.type]);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Part = string | { t: string; token: Token };

/**
 * Builds a function that splits a log line into plain text and marked words. Longer words win, so
 * "New Rules" beats "New Rule". Player names are matched too.
 */
export function logMarker(players: string[]): (text: string) => Part[] {
  const words = new Map<string, Token>();
  for (const [w, type] of [...TYPE_WORDS, ...CARD_WORDS]) words.set(w, { kind: 'type', type });
  for (const name of players) if (name.trim()) words.set(name, { kind: 'player' });
  const alts = [...words.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${alts})(?![\\p{L}\\p{N}])`, 'gu');
  return (text) => {
    const out: Part[] = [];
    let last = 0;
    for (const m of text.matchAll(re)) {
      const at = m.index ?? 0;
      if (at > last) out.push(text.slice(last, at));
      out.push({ t: m[0], token: words.get(m[0])! });
      last = at + m[0].length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  };
}

function LogText({ parts }: { parts: Part[] }) {
  const nodes: ReactNode[] = parts.map((p, i) => {
    if (typeof p === 'string') return p;
    if (p.token.kind === 'player') {
      return <strong key={i} className="fl-log__player" data-player="">{p.t}</strong>;
    }
    return (
      <strong key={i} data-type={p.token.type} style={{ color: typeColorOnDark(p.token.type) }}>
        {p.t}
      </strong>
    );
  });
  return <>{nodes}</>;
}

export interface GameLogProps {
  log: LogLine[];
  players: string[];
  /** Only the newest line, for the closed log strip on tablets. */
  collapsed?: boolean;
  /** False where a strip's own button already names the log. */
  title?: boolean;
  id?: string;
}

export function GameLog({ log, players, collapsed = false, title = true, id }: GameLogProps) {
  const box = useRef<HTMLElement>(null);
  const key = players.join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const mark = useMemo(() => logMarker(players), [key]);
  // Keyed on the newest line, not the count: the store keeps at most LOG_CAP lines, so the count stops changing.
  const newest = log[log.length - 1]?.seq ?? -1;
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [newest, collapsed]);
  const lines = collapsed ? log.slice(-1) : log;
  return (
    // The log scrolls; tabIndex lets keyboard users scroll it too. It is not a live region (aria-live off):
    // the table's one live region reads the newest line, so a line is never read twice.
    <aside
      ref={box}
      id={id}
      className={['fl-log', collapsed && 'fl-log--collapsed'].filter(Boolean).join(' ')}
      role="log"
      aria-live="off"
      aria-label="Game log"
      tabIndex={collapsed ? undefined : 0}
    >
      {title && <h2 className="fl-log__title">Tavern talk</h2>}
      {log.length === 0 && <p className="fl-muted">The cards are dealt.</p>}
      {lines.map((l) => (
        <p key={l.seq} className={['fl-log__line', l.private && 'fl-log__line--private'].filter(Boolean).join(' ')}>
          <LogText parts={mark(l.text)} />
        </p>
      ))}
    </aside>
  );
}
