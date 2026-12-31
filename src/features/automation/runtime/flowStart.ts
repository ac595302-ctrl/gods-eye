import { clip, makeFlow, makeStep, type Flow } from './flowModel';

/**
 * "Use in a workflow" (21 Dec 2026): what another feature has in front of it becomes the first step of a new workflow, so
 * the workflow still works when it runs again tomorrow. The caller gives only public words and IDs that it already shows.
 */
export type FlowStart =
  /** A Global Feed topic or search. */
  | { from: 'news'; words: string }
  /** One story, or a page that Lens found. */
  | { from: 'story'; url: string; title: string }
  /** Stocks from Stock Desk; none means the watchlist. */
  | { from: 'stocks'; symbols: string[] }
  /** One Unified Memory record. */
  | { from: 'memory'; objectId: string; title: string }
  /** A place on World Map. */
  | { from: 'place'; label: string }
  /** An Alerts rule: "When this alert comes, run ...". */
  | { from: 'alert-rule'; ruleId: string; ruleName: string };

/** The setting holds 300 characters; a symbol that does not fit whole is left out, never cut to another stock's symbol. */
const wholeSymbols = (symbols: string[]) => symbols.reduce((text, symbol) => { const next = text ? `${text}, ${symbol}` : symbol; return next.length <= 300 ? next : text; }, '');

export function flowFromStart(start: FlowStart, now = Date.now()): Flow {
  const origin = { kind: 'from' as const, feature: start.from };
  switch (start.from) {
    case 'news': return makeFlow({ origin, steps: [makeStep('find-news', { words: clip(start.words, 200) }), makeStep('report')] }, now);
    case 'story': return makeFlow({ origin, name: clip(`Work on “${start.title}”`, 120), steps: [makeStep('read-page', { address: start.url }), makeStep('report', { title: clip(start.title, 200) })] }, now);
    case 'stocks': return makeFlow({ origin, steps: [makeStep('check-stocks', { symbols: wholeSymbols(start.symbols) }), makeStep('tell-me')] }, now);
    case 'memory': return makeFlow({ origin, name: clip(`Work on “${start.title}”`, 120), steps: [makeStep('read-memory', { words: clip(start.title, 200), record: start.objectId }), makeStep('report', { title: clip(start.title, 200) })] }, now);
    case 'place': return makeFlow({ origin, steps: [makeStep('find-news', { words: clip(start.label, 200) }), makeStep('show-map')] }, now);
    case 'alert-rule': return makeFlow({ origin, name: clip(`When “${start.ruleName}” comes`, 120), when: { kind: 'alert', ruleId: start.ruleId, ruleName: start.ruleName }, steps: [makeStep('timeline'), makeStep('tell-me')] }, now);
  }
}
