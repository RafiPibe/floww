/// <reference lib="dom" />
// Layout checks that need a real browser, for Playwright tests (the layout checks here and the end-to-end
// test). layoutIssues(page) looks at what is on screen now and lists:
//   overlap      two pieces of text from different places whose line boxes cross
//   covered      a line of text with something else drawn over its middle
//   card-text    text on a card that runs out of the card, is cut through a line, or is cut short without
//                the ellipsis of its line limit (a line limit with an ellipsis is by design; the zoom shows all)
//   small-button a visible button less than 44 px tall
//   page-wide    the page is wider than the window (sideways scrolling of the whole page)
// Text that is meant to be covered is left out: cards fanned in my hand (each covers the one before), the
// cards peeking out under the top of the discard pile, the turn banner (it shows for a moment over the
// table and never takes input), and
// everything under an open dialog when the check is limited to that dialog with `root`.
import type { Page } from '@playwright/test';

export interface LayoutIssue {
  kind: 'overlap' | 'covered' | 'card-text' | 'small-button' | 'page-wide';
  /** A short description of the element: tag, class and the start of its text. */
  a: string;
  b?: string;
  detail?: string;
}

export interface LayoutOptions {
  /** Only check inside this element (for example an open dialog). Default: the whole page. */
  root?: string;
  /** Smallest overlap that counts, in px on each side. Default 1.5. */
  tolerance?: number;
  /** Smallest button height. Default 44. */
  minButton?: number;
}

/** Runs in the page. Kept free of outside references so Playwright can send it as it is. */
function measure(opts: Required<Pick<LayoutOptions, 'tolerance' | 'minButton'>> & { root: string | null }): LayoutIssue[] {
  type Box = { l: number; t: number; r: number; b: number };
  const issues: LayoutIssue[] = [];
  const root = opts.root ? document.querySelector(opts.root) : document.body;
  if (!root) return [{ kind: 'overlap', a: `no element ${opts.root}` }];

  const describe = (el: Element) => {
    const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
    const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${el.tagName.toLowerCase()}${cls}${text ? ` "${text}"` : ''}`;
  };
  const intersect = (a: Box, b: Box): Box => ({ l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) });
  const empty = (a: Box) => a.r - a.l <= 0 || a.b - a.t <= 0;

  const hidden = (el: Element): boolean => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return true;
      // Text for screen readers only: clipped to nothing.
      if (e.classList.contains('fl-sr-only') || (cs.clipPath !== 'none' && e.getBoundingClientRect().width <= 2)) return true;
    }
    return false;
  };

  /**
   * The part of a box that is not clipped away by a scrolling or clipping ancestor, or by the window. A
   * sticky header or footer inside a scrolling box (the log's title, a prompt's button row) clips too: the
   * content scrolls under it by design.
   */
  const visiblePart = (el: Element, box: Box): Box => {
    let out = intersect(box, { l: 0, t: 0, r: innerWidth, b: Infinity });
    for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const r = e.getBoundingClientRect();
        out = intersect(out, { l: r.left, t: r.top, r: r.right, b: r.bottom });
        for (const child of e.children) {
          if (child.contains(el) || getComputedStyle(child).position !== 'sticky') continue;
          const c = child.getBoundingClientRect();
          if (c.top - r.top < r.bottom - c.bottom) out = intersect(out, { l: -Infinity, t: c.bottom, r: Infinity, b: Infinity });
          else out = intersect(out, { l: -Infinity, t: -Infinity, r: Infinity, b: c.top });
        }
      }
      if (cs.position === 'fixed') break;
    }
    return out;
  };

  // Every line of visible text, as the boxes of its lines.
  type Line = { el: Element; box: Box };
  const lines: Line[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent || !n.textContent.trim()) continue;
    const el = n.parentElement;
    if (!el || hidden(el)) continue;
    // The cards under the discard pile's top card are decoration, covered on purpose.
    if (el.closest('.fl-pile__under, .fl-turn-banner')) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    // A text box from the browser spans the font's whole ascent and descent, which is taller than the line
    // when the line height is tight, so the boxes of two lines in one paragraph would touch. The check uses
    // the em box (the font size, centred on the line) and trims a pixel at each side for side bearings.
    const em = parseFloat(getComputedStyle(el).fontSize) || 16;
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      const mid = (r.top + r.bottom) / 2;
      const half = Math.min(r.height, em) / 2;
      const box = visiblePart(el, { l: r.left + 1, t: mid - half, r: r.right - 1, b: mid + half });
      if (!empty(box)) lines.push({ el, box });
    }
  }

  const card = (el: Element) => el.closest('.fl-card, .fl-chip, .fl-card-back');
  const slot = (el: Element) => el.closest('.fl-hand__slot');
  const related = (a: Element, b: Element) => a === b || a.contains(b) || b.contains(a);
  const tol = opts.tolerance;

  // Text against text.
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const A = lines[i]!;
      const B = lines[j]!;
      if (related(A.el, B.el)) continue;
      // Cards fanned in my hand cover each other on purpose.
      const sa = slot(A.el);
      const sb = slot(B.el);
      if (sa && sb && sa !== sb) continue;
      const x = intersect(A.box, B.box);
      if (x.r - x.l > tol && x.b - x.t > tol) {
        const key = `${describe(A.el)}|${describe(B.el)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        issues.push({ kind: 'overlap', a: describe(A.el), b: describe(B.el), detail: `${Math.round(x.r - x.l)} x ${Math.round(x.b - x.t)} px` });
      }
    }
  }

  // Something drawn over the middle of a line. elementFromPoint skips elements that ignore the pointer (the
  // waiting banner, the Action overlay), so every element takes the pointer while this runs.
  const probe = document.createElement('style');
  probe.textContent = '* { pointer-events: auto !important; }';
  document.head.append(probe);
  for (const { el, box } of lines) {
    if (slot(el)) continue;
    const x = (box.l + box.r) / 2;
    const y = (box.t + box.b) / 2;
    if (y < 0 || y > innerHeight) continue;
    const top = document.elementFromPoint(x, y);
    if (!top || related(top, el)) continue;
    // A card or chip counts as one piece: its own parts may sit over each other.
    const c = card(el);
    if (c && c.contains(top)) continue;
    if (top.closest('.fl-sr-only, .fl-turn-banner')) continue;
    issues.push({ kind: 'covered', a: describe(el), b: describe(top) });
  }
  probe.remove();

  // Card text that runs out of its card, or is cut short.
  for (const c of root.querySelectorAll('.fl-card')) {
    if (hidden(c)) continue;
    const cr = c.getBoundingClientRect();
    if (cr.width < 1) continue;
    const cs = getComputedStyle(c);
    const inner: Box = {
      l: cr.left + parseFloat(cs.borderLeftWidth), t: cr.top + parseFloat(cs.borderTopWidth),
      r: cr.right - parseFloat(cs.borderRightWidth), b: cr.bottom - parseFloat(cs.borderBottomWidth),
    };
    for (const part of c.querySelectorAll('.fl-card__banner, .fl-card__title, .fl-card__text, .fl-card__items, .fl-card__badge')) {
      if (hidden(part)) continue;
      const r = part.getBoundingClientRect();
      if (r.height < 1) continue;
      if (r.bottom > inner.b + 1 || r.top < inner.t - 1 || r.left < inner.l - 1 || r.right > inner.r + 1) {
        issues.push({ kind: 'card-text', a: describe(part), b: describe(c), detail: 'outside the card' });
        continue;
      }
      // Text may end early on purpose with a line limit (it ends in an ellipsis), but then it must show
      // whole lines, as many as the limit or as the text needs. Anything else cuts a line or hides lines
      // without the ellipsis.
      const ps = getComputedStyle(part);
      const clamp = parseInt(ps.webkitLineClamp, 10);
      const lh = parseFloat(ps.lineHeight) || parseFloat(ps.fontSize) * 1.2;
      if (clamp > 0) {
        // Count lines in the content box: padding (the title ribbon has some) is not text.
        const pad = parseFloat(ps.paddingTop) + parseFloat(ps.paddingBottom);
        const shown = (part.clientHeight - pad) / lh;
        const wanted = Math.min(clamp, Math.round((part.scrollHeight - pad) / lh));
        if (Math.abs(shown - wanted) > 0.25) {
          issues.push({ kind: 'card-text', a: describe(part), b: describe(c), detail: `shows ${shown.toFixed(2)} of ${wanted} lines` });
        }
      } else if (ps.textOverflow !== 'ellipsis' && ((ps.overflowY !== 'visible' && part.scrollHeight > part.clientHeight + 1) || part.scrollWidth > part.clientWidth + 1)) {
        issues.push({ kind: 'card-text', a: describe(part), b: describe(c), detail: 'cut short' });
      }
    }
  }

  // Buttons at least 44 px tall.
  for (const b of root.querySelectorAll('button')) {
    if (hidden(b)) continue;
    const r = b.getBoundingClientRect();
    if (r.width < 1) continue;
    if (empty(visiblePart(b, { l: r.left, t: r.top, r: r.right, b: r.bottom }))) continue;
    if (r.height < opts.minButton - 0.5) issues.push({ kind: 'small-button', a: describe(b), detail: `${Math.round(r.height)} px tall` });
  }

  if (document.documentElement.scrollWidth > innerWidth + 1) {
    issues.push({ kind: 'page-wide', a: 'html', detail: `${document.documentElement.scrollWidth} px wide in a ${innerWidth} px window` });
  }
  return issues;
}

/** Lists the layout problems on the page as it is now. An empty list means none were found. */
export async function layoutIssues(page: Page, options: LayoutOptions = {}): Promise<LayoutIssue[]> {
  return page.evaluate(measure, {
    root: options.root ?? null,
    tolerance: options.tolerance ?? 1.5,
    minButton: options.minButton ?? 44,
  });
}
