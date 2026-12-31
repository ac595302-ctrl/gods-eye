/** How a person looks at a workbook on this device (F-407 C1c-3e): each sheet's zoom. A view setting, not content:
 * changing it is not a step to undo and sends nothing to Memory, as in both suites (Google Sheets keeps zoom for the
 * person; Excel keeps it in the file). The workbook's own zoom (from an .xlsx or .ods file) shows until the person
 * changes it here; a file written from the Sheet takes the zoom shown. Bounded: the most recent workbooks only. */

export const MIN_ZOOM = 10;
export const MAX_ZOOM = 400;
/** The zoom menu's choices (Google Sheets' list), in percent. */
export const ZOOM_CHOICES = [50, 75, 90, 100, 125, 150, 200] as const;
const KEY = 'ge.sheet-view.v1';
const LIMIT = 200;

export type ViewStorage = Pick<Storage, 'getItem' | 'setItem'>;
type Entry = { at: number; zoom: Record<string, number> };
type Stored = { version: 1; books: Record<string, Entry> };

export const clampZoom = (percent: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(Number.isFinite(percent) ? percent : 100)));
/** The status bar's − and + (Excel's): the next multiple of ten down or up. */
export const stepZoom = (percent: number, direction: 1 | -1) =>
  clampZoom(direction > 0 ? Math.floor(percent / 10) * 10 + 10 : Math.ceil(percent / 10) * 10 - 10);

const defaultStorage = (): ViewStorage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

function read(storage: ViewStorage): Stored {
  try {
    const parsed = JSON.parse(storage.getItem(KEY) ?? 'null') as Stored | null;
    if (parsed?.version === 1 && parsed.books && typeof parsed.books === 'object') return parsed;
  } catch { /* A damaged entry is read as none: views are only a convenience. */ }
  return { version: 1, books: {} };
}

/** The zooms kept for a workbook: sheet id to percent. */
export function keptZooms(docId: string, storage: ViewStorage | null = defaultStorage()): Record<string, number> {
  if (!storage) return {};
  const zoom = read(storage).books[docId]?.zoom ?? {};
  const out: Record<string, number> = {};
  for (const [sheetId, percent] of Object.entries(zoom)) if (typeof percent === 'number' && Number.isFinite(percent)) out[sheetId] = clampZoom(percent);
  return out;
}

/** Keeps a sheet's zoom; the oldest workbooks go past the limit. */
export function keepZoom(docId: string, sheetId: string, percent: number, storage: ViewStorage | null = defaultStorage(), now = Date.now()) {
  if (!storage) return;
  const stored = read(storage);
  const entry = stored.books[docId] ?? { at: now, zoom: {} };
  stored.books[docId] = { at: now, zoom: { ...entry.zoom, [sheetId]: clampZoom(percent) } };
  const ids = Object.keys(stored.books);
  if (ids.length > LIMIT) {
    for (const id of ids.sort((a, b) => stored.books[a].at - stored.books[b].at).slice(0, ids.length - LIMIT)) delete stored.books[id];
  }
  try { storage.setItem(KEY, JSON.stringify(stored)); } catch { /* A full store keeps the zoom for this visit only. */ }
}
