import type { FlowStart } from './flowStart';

/**
 * "Use in a workflow", for the menus that the other features already have (22 Dec 2026). A menu imports only this small
 * file; the workflow client loads when the person presses it. It opens Tactical Tools with a draft and runs nothing.
 */
export const USE_IN_WORKFLOW = 'Use in a workflow';
export const sendToWorkflow = (start: FlowStart) => import('./flowClient').then(client => client.openFlowWith(start));

type RecordInHand = { id: string; kind?: string; subtype?: string | null; displayLabel: string; metadata?: Record<string, unknown> };
/** The first step for the records of the shared Handoff menu: stocks, a place, a story, or one record. Several records of
 * other kinds have no step that takes them all, so the menu does not offer it. */
export function flowStartForRecords(records: readonly RecordInHand[]): FlowStart | null {
  const symbolOf = (item: RecordInHand) => typeof item.metadata?.symbol === 'string' ? item.metadata.symbol.trim() : item.subtype === 'market_instrument' ? item.displayLabel.trim() : '';
  const symbols = [...new Set(records.map(symbolOf).filter(symbol => /^[A-Z0-9.^=-]{1,15}$/i.test(symbol)).map(symbol => symbol.toUpperCase()))];
  // Stock Desk sends its own view beside the instruments of that view.
  if (symbols.length && records.every(item => symbolOf(item) || item.subtype === 'market_workspace_snapshot')) return { from: 'stocks', symbols: symbols.slice(0, 40) };
  if (records.length !== 1) return null;
  const [item] = records, title = item.displayLabel.trim();
  if (!title) return null;
  if (item.kind === 'location' || item.kind === 'place') return { from: 'place', label: title };
  const url = [item.metadata?.sourceUrl, item.metadata?.normalizedUrl, item.metadata?.url].find((value): value is string => typeof value === 'string' && /^https?:\/\//.test(value));
  if (url && (item.subtype === 'news_article' || String(item.metadata?.upstreamId || '').startsWith('canonical-news-article:'))) return { from: 'story', url, title };
  return { from: 'memory', objectId: item.id, title };
}
