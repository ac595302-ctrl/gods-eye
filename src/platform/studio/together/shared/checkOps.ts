import { requireIndependentWorkbook } from '../../../sheets/shared/sheetGraphReference';
import { checkSheetDocument } from '../../../sheets/shared/sheetDocument';
import type { OriginalKind } from '../../originals/shared/originalKinds';

/** What another person's app sends, checked before it is kept or shown (22 Dec 2026). Every change must be one this app
 * knows, with values of the right form: words stay words, a link cannot run a script, a colour cannot
 * load anything, and nothing else holds the address of a picture or a file. A formula has no function that reaches
 * outside its workbook (functions/index.ts), and a live block is only the name of a dataset: it is read on this computer
 * and never sent. One that is not ends the shared session here; it is never applied in part. */
type Check = (value: unknown) => boolean;
const LETTERS = 1_000_000, MANY = 200_000;
const text = (most = LETTERS): Check => value => typeof value === 'string' && value.length <= most;
const flag: Check = value => typeof value === 'boolean';
const count: Check = value => Number.isSafeInteger(value) && (value as number) >= 0;
const number: Check = value => typeof value === 'number' && Number.isFinite(value);
const none: Check = value => value === null || value === undefined;
const or = (...checks: Check[]): Check => value => checks.some(check => check(value));
const list = (item: Check, most = MANY): Check => value => Array.isArray(value) && value.length <= most && value.every(item);
const tuple = (...items: Check[]): Check => value => Array.isArray(value) && value.length <= items.length && items.every((item, at) => item(value[at]));
const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const goodKey = (key: string) => key.length <= 1_000 && key !== '__proto__' && key !== 'constructor' && key !== 'prototype';
const record = (item: (key: string) => Check, most = MANY): Check => value => plain(value) && Object.keys(value).length <= most && Object.entries(value).every(([key, own]) => goodKey(key) && item(key)(own));

/** Links are kept for the file that is written; the editors open none. One that would run something is refused. */
const link: Check = value => typeof value === 'string' && value.length <= 8_192 && !/^(?:javascript|vbscript|data|blob):/i.test(value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ''));
const color: Check = value => typeof value === 'string' && value.length <= 80 && /^[#\w\s(),.%-]*$/.test(value) && !/url/i.test(value);
/** Words of a setting that this version does not know: no web address, no file, no data, so nothing can come from outside. */
const nowhere: Check = value => text()(value) && !/^\s*(?:[a-z][a-z\d+.-]*:\/\/|[\\/]{2}|(?:https?|ftp|file|filesystem|data|blob|javascript|vbscript):)/i.test((value as string).replace(/[\p{Cc}\p{Cf}]+/gu, ''));
/** Settings that hold more settings: bounded, and the same rules for a link or a colour wherever they stand. */
const settings = (depth: number): Check => value => {
  if (value === null || value === undefined || typeof value === 'boolean' || number(value) || text()(value)) return true;
  if (depth <= 0) return false;
  if (Array.isArray(value)) return value.length <= MANY && value.every(settings(depth - 1));
  return record(key => named(key) ?? settings(depth - 1))(value);
};
const named = (key: string): Check | null => (/^(?:href|url|link)$/.test(key) ? or(none, link) : /colou?r$|^(?:fill|highlight|background|negative)$/i.test(key) ? or(none, color, value => plain(value) && settings(3)(value)) : /^(?:src|srcset|srcdoc|image|img|picture|photo|poster|media|file|path)$/i.test(key) ? or(none, flag, number, nowhere) : null);

// ---------- documents and decks ----------
const name = text(300), item = tuple(name, number), range = tuple(name, number, count);
const RUN: Record<string, Check> = { text: text(), bold: flag, italic: flag, underline: flag, strike: flag, code: flag, color, highlight: color, href: link, citationId: name };
const run: Check = value => plain(value) && typeof value.text === 'string' && record(key => (RUN[key] ? or(none, RUN[key]) : () => false), 12)(value);
const look: Check = record(key => (RUN[key] && key !== 'text' ? or(none, RUN[key]) : () => false), 12);
const FIELD: Record<string, Check> = {
  title: text(), subtitle: text(), 'page.size': name, 'page.orientation': name, 'page.header': text(), 'page.footer': text(), kind: name, align: name, tone: name, datasetId: name, label: text(), url: link, rowKey: text(), note: text(),
  blockId: name, author: text(), text: text(), aspect: name, theme: name, layout: name, background: color, color, fill: color, shape: name, level: number, start: number, createdAt: number, revision: number, x: number, y: number, w: number, h: number,
  fontSize: number, rows: number, ordered: flag, verified: flag, resolved: flag, bold: flag, italic: flag, columns: list(text(), 2_000), mode: or(name, value => plain(value) && number(value.pinned)), display: settings(5),
};
/** A setting this version does not know is kept only when it is one plain value. */
const field = (key: string): Check => or(none, FIELD[key] ?? or(flag, number, nowhere));
const OUTLINE: Record<string, Check> = {
  add: tuple(name, name, name, or(none, name), record(field, 200), record(() => tuple(list(run), count), 2_000)),
  drop: tuple(name, name), move: tuple(name, name, or(none, name)),
  set: value => Array.isArray(value) && value.length === 4 && name(value[1]) && name(value[2]) && goodKey(value[2]) && field(value[2])(value[3]),
  text: tuple(name, name, name, list(range), list(tuple(or(none, item), list(run), count)), list(tuple(range, look))),
};

// ---------- sheets ----------
const line = or(count, name), axis: Check = value => value === 'rows' || value === 'columns', area = or(text(40), tuple(line, line, line, line));
const ref = tuple(text(200), text(200), or(none, line), or(none, line), or(none, line), or(none, line), count, name), refs = list(ref, 20_000), names = record(() => text(200), 5_000);
const scalar = or(flag, number, text(40_000), value => plain(value) && Object.keys(value).length === 1 && name(value.e)), formula = text(40_000);
const inside = (fields: Record<string, Check>): Check => record(key => (fields[key] ? or(none, fields[key]) : () => false), 60);
const content = inside({ v: scalar, f: formula, r: refs, legacy: flag, kept: settings(6) }), note = inside({ text: text(40_000), author: text(300) });
const parts = inside({ c: content, w: text(40_000), s: count, link, note });
const looks = list(record(key => named(key) ?? settings(4), 60)), span: Check = value => plain(value) && name(value.by) && number(value.from) && count(value.count) && or(none, flag)(value.gone);
const lines = inside({ rows: list(span), columns: list(span) });
const rule = or(area, inside({ rule: settings(8), areas: list(area, 5_000), refs: list(or(refs, count), 5_000) }));
const GRID: Record<string, Check> = {
  cells: tuple(name, name, list(tuple(line, line, parts)), looks, names),
  lines: tuple(name, name, axis, list(tuple(line, inside({ size: number, hidden: flag, filtered: flag, fit: flag, style: count }))), looks),
  put: tuple(name, name, axis, or(none, line), list(range), or(none, count)), take: tuple(name, name, axis, list(range)),
  sheet: tuple(name, name, or(none, name), text(200), or(none, lines)), unsheet: tuple(name, name), place: tuple(name, name, or(none, name)),
  set: value => Array.isArray(value) && value.length === 5 && or(none, name)(value[1]) && name(value[2]) && value[2].split('/')[0]!=='graphReference' && value[2].split('/').every(goodKey) && settings(8)(value[3]) && names(value[4]),
  swap: tuple(name, name, value => value === 'merges' || value === 'validations' || value === 'formatRules', or(none, rule), or(none, rule), count, names),
};

// ---------- starts ----------
const seq = list(value => plain(value) && name(value.by) && number(value.from) && count(value.count) && or(none, flag)(value.gone));
const words: Check = value => Array.isArray(value) && value.length === 3 && name(value[0]) && goodKey(value[0]) && list(run)(value[1]) && seq(value[2]) && (value[1] as Array<{ text: string }>).reduce((sum, item) => sum + item.text.length, 0) === shownIn(value[2] as Shown[]);
const outlinePart = tuple(name, name, record(field, 200), list(words, 2_000), or(none, value => value === 1));
type Shown = { count: number; gone?: boolean };
const shownIn = (spans: Shown[]) => spans.reduce((sum, item) => sum + (item.gone ? 0 : item.count), 0);
const goodLink = (cell: unknown) => !plain(cell) || or(none, link)(cell.link);
/** The document someone else's app says everyone starts from. */
export function goodStart(kind: OriginalKind, saved: unknown): boolean {
  if (!plain(saved)) return false;
  if (kind !== 'sheet') return list(outlinePart)(saved.parts) && list(tuple(text(1_000), list(name)))(saved.lists) && (saved.parts as unknown[][]).some(([id]) => id === '');
  const doc = saved.doc as { sheets?: Array<{ cells: Record<string, unknown> }>; styles?: unknown[] };
  if (!list(tuple(name, seq, seq))(saved.lines)) return false;
  try { requireIndependentWorkbook(checkSheetDocument(doc)); } catch { return false; }
  return settings(12)({ ...doc, sheets: doc.sheets!.map(({ cells: _cells, ...sheet }) => sheet) }) && doc.sheets!.every(sheet => Object.keys(sheet.cells).every(goodKey) && Object.values(sheet.cells).every(goodLink));
}

export function goodOps(kind: OriginalKind, ops: readonly unknown[]): boolean {
  const known = kind === 'sheet' ? GRID : OUTLINE;
  return ops.every(op => Array.isArray(op) && typeof op[0] === 'string' && Object.hasOwn(known, op[0]) && known[op[0]](op));
}
