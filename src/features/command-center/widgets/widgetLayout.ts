export type WidgetSize = 'small' | 'wide' | 'large' | 'full' | 'column';
export type WidgetVariant = 'summary' | 'detail';
export type WidgetId = 'memory-days' | 'videos' | 'today' | 'watchlist' | 'opened' | 'radio' | 'predictions' | 'attention' | 'memory' | 'global-feed' | 'world-map' | 'situation' | 'neural-map' | 'intel-search' | 'goals' | 'report-studio' | 'external-apps' | 'for-you' | 'gmail' | 'workspace' | 'reasoning' | 'investigation-context' | 'investigation-questions' | 'investigation-changes';
export interface WidgetPlacement { id: WidgetId; size: WidgetSize; variant: WidgetVariant }
export const WIDGET_IDS: readonly WidgetId[] = ['for-you', 'memory', 'memory-days', 'videos', 'world-map', 'situation', 'attention', 'today', 'watchlist', 'opened', 'workspace', 'reasoning', 'radio', 'predictions', 'report-studio', 'gmail', 'global-feed', 'neural-map', 'intel-search', 'goals', 'external-apps', 'investigation-context', 'investigation-questions', 'investigation-changes'];
export const DEFAULT_WIDGET_LAYOUT: readonly WidgetPlacement[] = [
  { id: 'global-feed', size: 'small', variant: 'summary' },
  { id: 'world-map', size: 'large', variant: 'summary' },
  { id: 'neural-map', size: 'small', variant: 'summary' },
  { id: 'intel-search', size: 'small', variant: 'summary' },
  { id: 'goals', size: 'small', variant: 'summary' },
  { id: 'report-studio', size: 'wide', variant: 'summary' },
  { id: 'external-apps', size: 'wide', variant: 'summary' },
];
/** The overview as it starts (owner, 23 Dec 2026: calmer, fewer parts): the lead story with Memory beside it, three videos
 * with the map of the day, what waits, then short lists in threes. A widget with nothing to show takes no room. */
export const DEFAULT_OVERVIEW_WIDGETS: readonly WidgetPlacement[] = [
  { id: 'for-you', size: 'full', variant: 'detail' },
  { id: 'memory', size: 'column', variant: 'summary' },
  { id: 'videos', size: 'wide', variant: 'summary' },
  { id: 'world-map', size: 'column', variant: 'summary' },
  { id: 'attention', size: 'full', variant: 'summary' },
  { id: 'today', size: 'column', variant: 'summary' },
  { id: 'watchlist', size: 'column', variant: 'summary' },
  { id: 'reasoning', size: 'column', variant: 'summary' },
  { id: 'workspace', size: 'column', variant: 'detail' },
  { id: 'opened', size: 'column', variant: 'summary' },
  { id: 'gmail', size: 'column', variant: 'detail' },
];
/** The Command Center as it was before 22 Dec 2026. One press in Customize brings it back. */
export const EARLIER_OVERVIEW_WIDGETS: readonly WidgetPlacement[] = [
  { id: 'for-you', size: 'full', variant: 'detail' },
  { id: 'memory-days', size: 'column', variant: 'summary' },
  { id: 'attention', size: 'full', variant: 'summary' },
  { id: 'gmail', size: 'column', variant: 'detail' },
  { id: 'workspace', size: 'column', variant: 'detail' },
  { id: 'reasoning', size: 'column', variant: 'summary' },
];
/** The overview's three widths, as the person reads them; the older names of a saved layout keep their width. */
export const WIDGET_WIDTHS = [{ size: 'column', label: 'One third' }, { size: 'wide', label: 'Two thirds' }, { size: 'full', label: 'Full width' }] as const;
export const overviewWidth = (size: WidgetSize): 'column' | 'wide' | 'full' => size === 'full' ? 'full' : size === 'wide' || size === 'large' ? 'wide' : 'column';
export function stepWidth(size: WidgetSize, step: 1 | -1): WidgetSize {
  const at = WIDGET_WIDTHS.findIndex(item => item.size === overviewWidth(size));
  return WIDGET_WIDTHS[Math.min(WIDGET_WIDTHS.length - 1, Math.max(0, at + step))].size;
}
/** The widgets of the last row share its whole width, so a page never ends on a hole. `columns` says how wide each stands in
 * the twelve columns; the answer names the new width of the ones that must grow. */
export function lastRowWidths(items: ReadonlyArray<{ id: WidgetId; columns: number }>): Partial<Record<WidgetId, number>> {
  let row: Array<{ id: WidgetId; columns: number }> = [], used = 0;
  for (const item of items) { if (used + item.columns > 12) { row = []; used = 0; } row.push(item); used += item.columns; if (used === 12) { row = []; used = 0; } }
  return row.length ? Object.fromEntries(row.map((item, index) => [item.id, row.length === 1 ? 12 : row.length === 2 ? 6 : index ? 4 : 12 - 4 * (row.length - 1)])) : {};
}
export const WIDGET_LAYOUT_KEY = 'gods-eye:command-center:widgets:v1';
/** Invalid/duplicate/oversized saved layouts never hide the dashboard or grant a feature access. */
export function parseWidgetLayout(raw: unknown, fallback: readonly WidgetPlacement[] = DEFAULT_WIDGET_LAYOUT): WidgetPlacement[] {
  if (!Array.isArray(raw) || raw.length > WIDGET_IDS.length) return fallback.map(item => ({ ...item }));
  const seen = new Set<WidgetId>();
  return raw.flatMap(value => {
    if (!value || typeof value !== 'object' || !WIDGET_IDS.includes(value.id) || seen.has(value.id)) return [];
    seen.add(value.id);
    return [{ id: value.id, size: ['small', 'wide', 'large', 'full', 'column'].includes(value.size) ? value.size : 'small', variant: value.variant === 'detail' ? 'detail' : 'summary' }];
  });
}
export function moveWidget(layout: WidgetPlacement[], from: WidgetId, before: WidgetId) {
  if (from === before || !layout.some(item => item.id === from) || !layout.some(item => item.id === before)) return layout;
  const next = layout.filter(item => item.id !== from);
  next.splice(next.findIndex(item => item.id === before), 0, layout.find(item => item.id === from)!);
  return next;
}
/** Where a dragged widget lands: in front of the one it was dropped on, or behind it when it came from in front. */
export function dropWidget(layout: WidgetPlacement[], id: WidgetId, on: WidgetId) {
  const from = layout.findIndex(item => item.id === id), to = layout.findIndex(item => item.id === on);
  if (from < 0 || to < 0 || from === to) return layout;
  const next = layout.filter(item => item.id !== id);
  next.splice(to, 0, layout[from]);
  return next;
}
/** Widgets added after people saved their layouts appear once, in their default place; removing one keeps it removed. */
/** Each entry goes directly after its anchor, so a later entry with the same anchor lands before an earlier one:
 * For You, Memory, Needs attention. */
export const INTRODUCED_WIDGETS: ReadonlyArray<{ id: WidgetId; after: WidgetId; flag: string; last?: boolean }> = [
  { id: 'attention', after: 'for-you', flag: 'gods-eye:widgets:introduced:attention' },
  { id: 'memory', after: 'for-you', flag: 'gods-eye:widgets:introduced:memory' },
  // 22 Dec 2026. A layout that lacks the anchor gets these at its end, never above what the person put first.
  ...([['world-map', 'memory'], ['videos', 'memory'], ['today', 'attention'], ['watchlist', 'today'], ['opened', 'watchlist']] as const)
    .map(([id, after]) => ({ id, after, flag: `gods-eye:widgets:introduced:${id}`, last: true })),
];
export function introduceWidgets(layout: WidgetPlacement[], defaults: readonly WidgetPlacement[], seen: (flag: string) => boolean): { layout: WidgetPlacement[]; introduced: string[] } {
  const next = layout.map(item => ({ ...item })), introduced: string[] = [];
  for (const entry of INTRODUCED_WIDGETS) {
    const placement = defaults.find(item => item.id === entry.id);
    if (!placement || seen(entry.flag)) continue;
    introduced.push(entry.flag);
    if (next.some(item => item.id === entry.id)) continue;
    const at = next.findIndex(item => item.id === entry.after);
    next.splice(at < 0 ? entry.last ? next.length : 0 : at + 1, 0, { ...placement });
  }
  return { layout: next, introduced };
}
