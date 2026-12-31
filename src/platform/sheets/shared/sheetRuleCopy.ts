import type { Area } from './sheetGeometry';
import { areaText, type SheetData, type SheetDocument, type SheetFormatRule, type SheetValidation } from './sheetDocument';
import { relocateReferences } from './formula/references';
import { formatRuleAreas, formatRuleOver, mapRuleFormulas } from './sheetFormatRules';
import { rewriteRules, ruleAreas, ruleOver, subtractArea } from './sheetValidation';
import { setSheetFields, sheetById, type SheetPatch } from './sheetOps';

/**
 * Cell rules (data validation and conditional formatting) follow copied cells, as in both suites (F-407 C1d-4b): a paste
 * of everything, or of formats (format rules only), a cut, and a fill put the copied cells' rules on the cells written,
 * in place of the rules those cells had. A rule's formulas move with its cells, as a copied formula does. A rule that
 * reaches the same definition as a rule already on the sheet joins it (its cells are added), so copying cells over and
 * over does not make a long list of the same rule.
 */

/** The rules on part of a copied block: `from` on the source sheet; a block row is a source row + `rows` (and columns). */
export type RulePiece = { from: Area; rows: number; columns: number; validations: SheetValidation[]; formats: SheetFormatRule[] };
export type RuleKinds = { validations: boolean; formats: boolean };
/** Where copies of a block go: block row 0 of copy (i, j) is at top + i × rowStep (columns the same). */
export type RuleTiles = { top: number; left: number; rowStep: number; columnStep: number; rowCount: number; columnCount: number };

const meets = (a: Area, b: Area) => !(a.bottom < b.top || a.top > b.bottom || a.right < b.left || a.left > b.right);
const common = (a: Area, b: Area): Area | null => (meets(a, b)
  ? { top: Math.max(a.top, b.top), left: Math.max(a.left, b.left), bottom: Math.min(a.bottom, b.bottom), right: Math.min(a.right, b.right) } : null);
const moved = (area: Area, rows: number, columns: number): Area => ({ top: area.top + rows, left: area.left + columns, bottom: area.bottom + rows, right: area.right + columns });
const sameArea = (a: Area, b: Area) => a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;

/** The rules that touch a copied area (each kept whole: the paste takes the part over the copy). */
export function copiedRules(sheet: Pick<SheetData, 'validations' | 'formatRules'>, from: Area, rows: number, columns: number): RulePiece | null {
  const validations = (sheet.validations ?? []).filter(rule => ruleAreas(rule).some(area => meets(area, from)));
  const formats = (sheet.formatRules ?? []).filter(rule => formatRuleAreas(rule).some(area => meets(area, from)));
  return validations.length || formats.length ? { from, rows, columns, validations, formats } : null;
}

/** Areas joined where they line up (one column's rows, one row's columns), so "A2:A6, A7" reads "A2:A7". The joined
 * areas keep the order of the areas they started from (a rule's first cell stays first where it can). */
export function joinAreas(areas: Area[]): Area[] {
  let list = areas.map((area, order) => ({ ...area, order }));
  for (let pass = 0; pass < 4; pass++) {
    const count = list.length;
    list.sort((a, b) => a.left - b.left || a.right - b.right || a.top - b.top);
    const down: typeof list = [];
    for (const area of list) {
      const last = down[down.length - 1];
      if (last && last.left === area.left && last.right === area.right && area.top <= last.bottom + 1) { last.bottom = Math.max(last.bottom, area.bottom); last.order = Math.min(last.order, area.order); }
      else down.push(area);
    }
    down.sort((a, b) => a.top - b.top || a.bottom - b.bottom || a.left - b.left);
    const across: typeof list = [];
    for (const area of down) {
      const last = across[across.length - 1];
      if (last && last.top === area.top && last.bottom === area.bottom && area.left <= last.right + 1) { last.right = Math.max(last.right, area.right); last.order = Math.min(last.order, area.order); }
      else across.push(area);
    }
    list = across;
    if (list.length === count) break;
  }
  return list.sort((a, b) => a.order - b.order).map(({ top, left, bottom, right }) => ({ top, left, bottom, right }));
}

/** Copies beyond this many get only the rules that cover their whole copied block (a rule on part of it would make one
 * area per copy). */
const TILE_LIMIT = 20_000;

/** The cells each copied rule covers among the written cells (`within`). */
function coverage<R>(pieces: readonly RulePiece[], pick: (piece: RulePiece) => readonly R[], areasOf: (rule: R) => Area[], tiles: RuleTiles, within: readonly Area[], block: { height: number; width: number }): Map<R, Area[]> {
  const out = new Map<R, Area[]>();
  const add = (rule: R, area: Area | null) => { if (area) { const list = out.get(rule); if (list) list.push(area); else out.set(rule, [area]); } };
  const bounds: Area = { top: tiles.top, left: tiles.left, bottom: tiles.top + tiles.rowCount * tiles.rowStep - 1, right: tiles.left + tiles.columnCount * tiles.columnStep - 1 };
  const many = tiles.rowCount * tiles.columnCount > TILE_LIMIT;
  for (const piece of pieces) {
    // The piece is the whole block, laid edge to edge: a rule over all of it covers every written cell.
    const whole = pieces.length === 1 && piece.from.top + piece.rows === 0 && piece.from.left + piece.columns === 0
      && piece.from.bottom - piece.from.top + 1 === block.height && piece.from.right - piece.from.left + 1 === block.width
      && tiles.rowStep === block.height && tiles.columnStep === block.width;
    for (const rule of pick(piece)) {
      const parts = areasOf(rule).flatMap(area => { const part = common(area, piece.from); return part ? [part] : []; });
      if (whole && parts.length === 1 && sameArea(parts[0], piece.from)) { for (const area of within) add(rule, common(area, bounds)); continue; }
      if (many) continue;
      for (let i = 0; i < tiles.rowCount; i++) for (let j = 0; j < tiles.columnCount; j++) {
        const rows = tiles.top + i * tiles.rowStep + piece.rows, columns = tiles.left + j * tiles.columnStep + piece.columns;
        for (const part of parts) for (const area of within) add(rule, common(moved(part, rows, columns), area));
      }
    }
  }
  return out;
}

/** Keys in one order, so equal rules read the same. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().filter(key => (value as Record<string, unknown>)[key] !== undefined).map(key => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

type Rewrite = (text: string) => string;
type Kind<R extends { areas: string[] }> = { areas(rule: R): Area[]; over(rule: R, areas: Area[]): R | null; rewrite(rule: R, rewrite: Rewrite): R };
/** A list of rules with `clear` taken out of them and the copied rules put on: each joins an equal rule (one that
 * reads the same when moved to the other's cells), else it is a new rule (first, or last for `last`). `rewrite` changes
 * every rule's formulas first (a cut's references that follow its cells). Null: no change. */
function placeKind<R extends { areas: string[] }>(kind: Kind<R>, existing: readonly R[], clear: readonly Area[], added: Map<R, Area[]>, last: boolean, rewrite?: Rewrite): R[] | null {
  type Entry = { base: R; areas: Area[]; changed: boolean; key?: string };
  const keyOf = (entry: Entry) => (entry.key ??= stable({ ...entry.base, areas: [] }));
  const entries: Entry[] = existing.map(rule => {
    const base = rewrite ? kind.rewrite(rule, rewrite) : rule;
    const own = kind.areas(base);
    let left = own;
    for (const cut of clear) left = left.flatMap(area => subtractArea(area, cut));
    return { base, areas: left, changed: base !== rule || left.length !== own.length || left.some((area, index) => !sameArea(area, own[index])) };
  });
  const fresh: Entry[] = [];
  for (const [rule, areas] of added) {
    if (!areas.length) continue;
    const match = [...entries, ...fresh].find(entry => {
      const there = kind.over(rule, kind.areas(entry.base));
      return there !== null && stable({ ...there, areas: [] }) === keyOf(entry);
    });
    if (match) { for (const one of areas) match.areas.push(one); match.changed = true; } else fresh.push({ base: rule, areas: [...areas], changed: true });
  }
  if (!fresh.length && !entries.some(entry => entry.changed)) return null;
  const ordered = last ? [...entries, ...fresh] : [...fresh, ...entries];
  return ordered.flatMap(entry => {
    if (!entry.changed) return [entry.base];
    const rule = kind.over(entry.base, joinAreas(entry.areas));
    return rule ? [rule] : [];
  });
}
// Through arrows: these modules import each other, so nothing is read before every module has loaded.
const VALIDATIONS: Kind<SheetValidation> = {
  areas: rule => ruleAreas(rule), over: (rule, areas) => ruleOver(rule, areas),
  rewrite: (rule, rewrite) => rewriteRules([rule], rewrite)?.[0] ?? rule,
};
const FORMATS: Kind<SheetFormatRule> = { areas: rule => formatRuleAreas(rule), over: (rule, areas) => formatRuleOver(rule, areas), rewrite: (rule, rewrite) => mapRuleFormulas(rule, rewrite) };

/** A cut's rules at their new place: each keeps its formulas as written (they still point at the same cells), apart
 * from references into the cut cells, which follow them (as a cut formula's do). */
function cutRules<R extends { areas: string[] }>(kind: Kind<R>, rules: readonly R[], from: Area, rows: number, columns: number, follow: Rewrite): Map<R, Area[]> {
  const out = new Map<R, Area[]>();
  for (const rule of rules) {
    const parts = kind.areas(rule).flatMap(area => { const part = common(area, from); return part ? [part] : []; });
    const there = parts.length ? kind.over(rule, parts) : null;
    if (!there) continue;
    const placed = parts.map(part => moved(part, rows, columns));
    out.set({ ...kind.rewrite(there, follow), areas: placed.map(areaText) }, placed);
  }
  return out;
}

/** Puts copied rules on written cells (`within`, the copies laid as `tiles`), in place of the rules of the kinds given
 * that those cells had. A cut (`cut`: where it came from and how far it moved) takes its rules off the cells it came
 * from and keeps their formulas pointing at the same cells; references to the cut cells, in any rule, follow them. Null
 * when no rule changes. The sheets' changes are applied (as the cells' are). */
export function placeRules(doc: SheetDocument, sheetId: string, pieces: readonly RulePiece[], tiles: RuleTiles, within: readonly Area[], block: { height: number; width: number }, kinds: RuleKinds, label: string, cut?: { sheetId: string; area: Area; rows: number; columns: number }): SheetPatch | null {
  if (!kinds.validations && !kinds.formats) return null;
  const changes: NonNullable<SheetPatch['sheets']> = [];
  const target = sheetById(doc, sheetId);
  const source = cut ? sheetById(doc, cut.sheetId) : null;
  const follow = (formulaSheet: string): Rewrite | undefined => (cut && source
    ? text => relocateReferences(text, formulaSheet, { sheet: source.name, ...cut.area }, cut.rows, cut.columns, target.name) : undefined);
  const apply = (sheet: SheetData) => {
    const here = sheet.id === sheetId;
    const clear = [...(cut && sheet.id === cut.sheetId ? [cut.area] : []), ...(here ? within : [])];
    // A cut's rules keep their formulas as written on their new sheet, as a cut formula does (references follow).
    const moveIn = (here && cut ? follow(target.name) : undefined) ?? (() => '');
    const added = <R extends { areas: string[] }>(kind: Kind<R>, pick: (piece: RulePiece) => readonly R[]): Map<R, Area[]> => {
      if (!here) return new Map();
      if (!cut) return coverage(pieces, pick, kind.areas, tiles, within, block);
      const out = new Map<R, Area[]>();
      for (const piece of pieces) for (const [rule, areas] of cutRules(kind, pick(piece), piece.from, cut.rows, cut.columns, moveIn)) out.set(rule, areas);
      return out;
    };
    const validations = kinds.validations ? placeKind(VALIDATIONS, sheet.validations ?? [], clear, added(VALIDATIONS, piece => piece.validations), true, follow(sheet.name)) : null;
    const formats = kinds.formats ? placeKind(FORMATS, sheet.formatRules ?? [], clear, added(FORMATS, piece => piece.formats), false, follow(sheet.name)) : null;
    const fields: Partial<SheetData> = {};
    if (validations) fields.validations = validations.length ? validations : undefined;
    if (formats) fields.formatRules = formats.length ? formats : undefined;
    if (!Object.keys(fields).length) return;
    const patch = setSheetFields(doc, sheet.id, fields, label);
    if (patch?.sheets) for (const change of patch.sheets) changes.push(change);
  };
  // A cut changes rules on every sheet that points at its cells; a copy changes only the sheet pasted on.
  for (const sheet of cut ? doc.sheets : [target]) apply(sheet);
  return changes.length ? { label, cells: [], sheets: changes } : null;
}
