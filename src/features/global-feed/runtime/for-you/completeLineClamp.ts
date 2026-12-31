import { sentenceUnits, sentencesWithin, wholeSentences } from '../../../../shared/wordLines';
export { sentenceUnits, wholeSentences };

// Whole sentences only (owner, 4 Dec 2026: an ellipsis or a cut sentence "looks cheap"). Where a box is short, a card
// shows the complete sentences that fit, or none; it never cuts a sentence or appends an ellipsis.

export type CaptionBoxMetrics = {
  width: number;
  height: number;
  fontSize: string;
  fontFamily: string;
  fontWeight: string;
  fontStyle: string;
  lineHeight: string;
  letterSpacing: string;
  wordSpacing: string;
};

/** Bounded storage of a snippet: whole sentences only. */
export function trimTextToCompleteSentences(value: string | undefined, maxLength: number): string {
  return sentencesWithin(value, maxLength);
}

/** The longest run of whole sentences that fits the box. When not even the first sentence fits, the caption is empty;
 * the card keeps its title and opens the full article. */
export function clampTextToCompleteSentences(
  text: string,
  fits: (candidate: string) => boolean,
): { text: string; clamped: boolean } {
  const raw = wholeSentences(text);
  if (!raw || fits(raw)) return { text: raw, clamped: raw !== String(text ?? '').trim() };
  const units = sentenceUnits(raw);
  let low = 1, high = units.length - 1, best = '';
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = units.slice(0, mid).join('').trim();
    if (fits(candidate)) { best = candidate; low = mid + 1; } else high = mid - 1;
  }
  return { text: best, clamped: true };
}

export function captionEndsOnCompleteWord(displayed: string, source: string): boolean {
  const displayedText = String(displayed ?? '').replace(/\s+/gu, ' ').trim();
  const sourceText = String(source ?? '');
  if (!displayedText) return true;
  const withoutEllipsis = displayedText.replace(/(?:…|\.{3})$/u, '');
  if (!withoutEllipsis) return true;
  if (!sourceText.startsWith(withoutEllipsis)) return false;
  if (withoutEllipsis === sourceText) return true;
  const next = sourceText.slice(withoutEllipsis.length, withoutEllipsis.length + 1);
  return !next || /\s/u.test(next);
}

export function captionClampTargetHeight(input: {
  unconstrained: number;
  leftover: number;
  clientHeight: number;
  maxHeight: number;
  minReadable?: number;
}): number {
  const requestedFloor = input.minReadable;
  const floor = typeof requestedFloor === 'number' && Number.isFinite(requestedFloor) && requestedFloor > 0
    ? requestedFloor
    : 0;
  const preferred = [input.maxHeight, input.unconstrained, input.leftover, input.clientHeight]
    .filter((value) => Number.isFinite(value) && value > 0 && (!floor || value >= floor));
  // The height that the title leaves is a real limit even when it is one line: without it a card kept its whole summary
  // and one line of it showed, cut in the middle of a sentence.
  const limit = Number.isFinite(input.maxHeight) && input.maxHeight > 0 ? input.maxHeight : Number.POSITIVE_INFINITY;
  if (preferred.length) return Math.min(limit, ...preferred);
  const fallback = [input.maxHeight, input.unconstrained]
    .filter((value) => Number.isFinite(value) && value > 0);
  return fallback.length ? Math.min(...fallback) : 0;
}

function parseCssMaxHeight(style: CSSStyleDeclaration, element: HTMLElement): number {
  const raw = style.maxHeight;
  if (!raw || raw === 'none') return Number.POSITIVE_INFINITY;
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return Number.POSITIVE_INFINITY;
  if (raw.endsWith('px')) return value;
  if (raw.endsWith('rem')) {
    const root = Number.parseFloat(getComputedStyle(element.ownerDocument.documentElement).fontSize) || 16;
    return value * root;
  }
  if (raw.endsWith('em')) {
    const fontSize = Number.parseFloat(style.fontSize) || 11;
    return value * fontSize;
  }
  return value;
}

function leftoverCaptionHeight(element: HTMLElement): number {
  const parent = element.parentElement;
  if (!parent) return element.clientHeight;
  const parentStyle = getComputedStyle(parent);
  const gap = Number.parseFloat(parentStyle.rowGap || '0') || Number.parseFloat(parentStyle.gap || '0') || 0;
  const children = Array.from(parent.children) as HTMLElement[];
  let sibling = 0;
  for (const child of children) {
    if (child === element) continue;
    sibling += child.getBoundingClientRect().height;
  }
  const gaps = gap * Math.max(0, children.length - 1);
  return Math.max(0, parent.clientHeight - sibling - gaps);
}

function captionProbeStyle(metrics: Pick<CaptionBoxMetrics, 'width' | 'fontSize' | 'fontFamily' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing' | 'wordSpacing'>): string {
  return [
    'position:fixed',
    'left:-10000px',
    'top:0',
    'visibility:hidden',
    'pointer-events:none',
    `width:${metrics.width}px`,
    'height:auto',
    'max-height:none',
    'overflow:visible',
    'overflow-wrap:normal',
    'word-break:normal',
    'hyphens:none',
    'white-space:normal',
    'text-overflow:clip',
    `font-size:${metrics.fontSize}`,
    `font-family:${metrics.fontFamily}`,
    `font-weight:${metrics.fontWeight}`,
    `font-style:${metrics.fontStyle}`,
    `line-height:${metrics.lineHeight}`,
    `letter-spacing:${metrics.letterSpacing}`,
    `word-spacing:${metrics.wordSpacing}`,
    'margin:0',
    'padding:0',
    'border:0',
    'box-sizing:border-box',
  ].join(';');
}

/** Text probes live in one permanent hidden host, inside its shadow root. A probe added to
 * the page's own tree made the browser re-check every `:has(...)` rule in the app and restyle
 * all feed cards, once per card fit (measured: ~105-150 ms of style work on the first sidebar
 * toggle at a new width, 8-10 ms with this host). Document @font-face fonts still apply here,
 * and each probe carries its own explicit font, size and width. */
function captionProbeRoot(doc: Document): ShadowRoot | HTMLElement {
  let host = doc.querySelector<HTMLElement>('[data-caption-probe-host]');
  if (!host) {
    host = doc.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.dataset.captionProbeHost = 'true';
    host.style.cssText = 'position:fixed;left:-100000px;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;contain:strict';
    if (typeof host.attachShadow === 'function') host.attachShadow({ mode: 'open' });
    doc.body.appendChild(host);
  }
  return host.shadowRoot ?? host;
}

function measureUnconstrainedCaptionHeight(element: HTMLElement, text: string, metrics: CaptionBoxMetrics): number {
  const probe = element.ownerDocument.createElement('p');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = captionProbeStyle(metrics);
  probe.textContent = text || '\u00a0';
  captionProbeRoot(element.ownerDocument).appendChild(probe);
  const height = probe.scrollHeight;
  probe.remove();
  return height;
}

export function readCaptionBoxMetrics(element: HTMLElement, text: string): CaptionBoxMetrics | null {
  if (!element.clientWidth) return null;
  const style = getComputedStyle(element);
  // The exact width: clientWidth is rounded, and half a pixel more in the trial put one word less on the last line of
  // the card than in the trial, so a summary ended in the middle of its sentence (22 Dec 2026).
  const width = Math.min(element.clientWidth, Number.parseFloat(style.width) || element.clientWidth);
  const metrics: CaptionBoxMetrics = {
    width,
    height: 0,
    fontSize: style.fontSize,
    fontFamily: style.fontFamily,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    wordSpacing: style.wordSpacing,
  };
  const fontSize = Number.parseFloat(style.fontSize) || 11;
  const lineHeight = Number.parseFloat(style.lineHeight) || fontSize * 1.5;
  const maxHeight = parseCssMaxHeight(style, element);
  // A text that was already fitted gives its box its own height. That height is no limit: a card whose photo fails gets
  // the photo's space, and its summary has to grow into it (22 Dec 2026: it kept its one short sentence).
  const whole = element.textContent === text;
  const leftover = whole ? leftoverCaptionHeight(element) : Number.POSITIVE_INFINITY;
  const unconstrained = measureUnconstrainedCaptionHeight(element, text, metrics);
  const height = captionClampTargetHeight({
    unconstrained,
    leftover,
    clientHeight: whole ? element.clientHeight : Number.POSITIVE_INFINITY,
    maxHeight,
    minReadable: lineHeight * 1.5,
  });
  if (!height) return null;
  return { ...metrics, height };
}

/** Layout/font inputs only: unlike a full fit this creates no text probes. */
export function captionBoxSignature(element: HTMLElement): string {
  const style = getComputedStyle(element);
  return JSON.stringify([element.clientWidth, element.clientHeight, leftoverCaptionHeight(element),
    style.maxHeight, style.fontSize, style.fontFamily, style.fontWeight, style.fontStyle,
    style.lineHeight, style.letterSpacing, style.wordSpacing]);
}

export function createCaptionFitChecker(metrics: CaptionBoxMetrics, doc: Document = document): {
  fits: (candidate: string) => boolean;
  disconnect: () => void;
} {
  const probe = doc.createElement('p');
  probe.setAttribute('aria-hidden', 'true');
  probe.dataset.captionProbe = 'true';
  probe.style.cssText = captionProbeStyle(metrics);
  captionProbeRoot(doc).appendChild(probe);
  return {
    fits: (candidate: string) => {
      probe.textContent = candidate || '\u00a0';
      return probe.scrollHeight <= metrics.height + 1;
    },
    disconnect: () => {
      probe.remove();
    },
  };
}
