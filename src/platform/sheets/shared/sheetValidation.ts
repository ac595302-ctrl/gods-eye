import { formatValue, generalText } from './format';
import { parseFormula } from './formula/parse';
import { moveFormula } from './formula/references';
import { isError, type Scalar } from './formula/values';
import { readTyped } from './input';
import { areaText, cellAddress, parseArea, storedToScalar, type SheetData, type SheetDocument, type SheetValidation, type StoredScalar, type ValidationOperator } from './sheetDocument';
import { shownCell } from './sheetDisplay';
import type { Area } from './sheetGeometry';
import { findName, nameTarget } from './sheetNames';
import { setSheetFields, sheetById, type SheetPatch } from './sheetOps';

/** Rules for what cells take (F-407 C1d-4a): both suites' data validation. A rule covers areas of one sheet; each cell
 * has at most one rule (setting a rule takes its cells out of the others, as both suites do). A value is checked here
 * when the rule's values are constants, one cell or a list of cells (the window refuses or marks it at once); other
 * rules (a custom formula, a bound that is a formula) are checked by the engine with `ruleFormula`. An empty cell
 * always passes. */

/** Reads a cell's current value (the engine's result for a formula). */
export type ValueReader = (sheetId: string, row: number, column: number) => StoredScalar | undefined;
/** A value checked against a rule: it passes, it does not (ruleReason says why in words), or the engine must say. */
export type Verdict = boolean | null;
/** An item of a cell's list: the value it writes and the text it shows. */
export type ListItem = { value: Scalar; text: string };

export const RULE_KINDS: ReadonlyArray<{ kind: SheetValidation['kind']; label: string }> = [
  { kind: 'list', label: 'List of items' }, { kind: 'whole', label: 'Whole number' }, { kind: 'decimal', label: 'Number' },
  { kind: 'date', label: 'Date' }, { kind: 'time', label: 'Time' }, { kind: 'length', label: 'Text length' }, { kind: 'custom', label: 'Custom formula' },
];
export const OPERATORS: ReadonlyArray<{ operator: ValidationOperator; label: string }> = [
  { operator: 'between', label: 'between' }, { operator: 'notBetween', label: 'not between' }, { operator: 'equal', label: 'equal to' },
  { operator: 'notEqual', label: 'not equal to' }, { operator: 'greater', label: 'greater than' }, { operator: 'less', label: 'less than' },
  { operator: 'greaterOrEqual', label: 'greater than or equal to' }, { operator: 'lessOrEqual', label: 'less than or equal to' },
];
/** At most this many cells of a list's source are read for its items. */
export const LIST_CELL_LIMIT = 10_000;
/** A list typed in a rule holds at most this many characters in all (the limit of an xlsx file's list). */
export const LIST_TEXT_LIMIT = 255;

const areaCache = new WeakMap<SheetValidation, Area[]>();
/** A rule's areas as corners (cached: rules are replaced, never changed in place). */
export function ruleAreas(rule: SheetValidation): Area[] {
  let areas = areaCache.get(rule);
  if (!areas) {
    areas = rule.areas.flatMap(text => { const area = parseArea(text); return area ? [area] : []; });
    areaCache.set(rule, areas);
  }
  return areas;
}
const inside = (area: Area, row: number, column: number) => row >= area.top && row <= area.bottom && column >= area.left && column <= area.right;
/** The rule that covers a cell, if any. */
export function ruleAt(sheet: Pick<SheetData, 'validations'>, row: number, column: number): SheetValidation | undefined {
  for (const rule of sheet.validations ?? []) if (ruleAreas(rule).some(area => inside(area, row, column))) return rule;
  return undefined;
}
/** The cell a rule's formulas are written for: the top-left cell of its first area. */
export function ruleAnchor(rule: SheetValidation): { row: number; column: number } {
  const first = ruleAreas(rule)[0];
  return first ? { row: first.top, column: first.left } : { row: 0, column: 0 };
}

// ---------- setting and removing ----------
/** An area with another taken out of it: up to four areas. */
export function subtractArea(area: Area, cut: Area): Area[] {
  if (cut.bottom < area.top || cut.top > area.bottom || cut.right < area.left || cut.left > area.right) return [area];
  const out: Area[] = [];
  if (cut.top > area.top) out.push({ ...area, bottom: cut.top - 1 });
  if (cut.bottom < area.bottom) out.push({ ...area, top: cut.bottom + 1 });
  const top = Math.max(area.top, cut.top), bottom = Math.min(area.bottom, cut.bottom);
  if (cut.left > area.left) out.push({ top, bottom, left: area.left, right: cut.left - 1 });
  if (cut.right < area.right) out.push({ top, bottom, left: cut.right + 1, right: area.right });
  return out;
}
/** A rule over other areas: its formulas move with its first cell, so each cell keeps the same rule. Null when no area
 * is left. */
export function ruleOver(rule: SheetValidation, areas: Area[]): SheetValidation | null {
  if (!areas.length) return null;
  const before = ruleAnchor(rule);
  const rows = areas[0].top - before.row, columns = areas[0].left - before.column;
  const next: SheetValidation = { ...rule, areas: areas.map(areaText) };
  for (const key of ['source', 'first', 'second'] as const) {
    const text = next[key];
    if (text !== undefined && (rows || columns)) next[key] = moveFormula(text, rows, columns);
  }
  areaCache.set(next, areas);
  return next;
}
const sameArea = (a: Area, b: Area) => a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;
/** Sets one rule on the areas (taking them out of other rules), or removes every rule from them (null). */
export function setRule(doc: SheetDocument, sheetId: string, areas: Area[], rule: Omit<SheetValidation, 'areas'> | null, label?: string): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const next: SheetValidation[] = [];
  for (const existing of sheet.validations ?? []) {
    const own = ruleAreas(existing);
    let left = own;
    for (const cut of areas) left = left.flatMap(area => subtractArea(area, cut));
    if (left.length === own.length && left.every((area, index) => sameArea(area, own[index]))) { next.push(existing); continue; }
    const moved = ruleOver(existing, left);
    if (moved) next.push(moved);
  }
  if (rule && areas.length) next.push(tidyRule({ ...rule, areas: areas.map(areaText) }));
  return setSheetFields(doc, sheetId, { validations: next.length ? next : undefined }, label ?? (rule ? 'Set data validation' : 'Remove data validation'));
}
/** A rule without its empty fields (so equal rules are written the same). */
function tidyRule(rule: SheetValidation): SheetValidation {
  const out: SheetValidation = { areas: rule.areas, kind: rule.kind };
  if (rule.kind === 'list') {
    if (rule.source !== undefined) out.source = rule.source; else out.items = rule.items ?? [];
    if (rule.arrow === false) out.arrow = false;
  } else if (rule.kind === 'custom') out.first = rule.first ?? 'TRUE';
  else {
    out.operator = rule.operator ?? 'between';
    if (rule.first !== undefined) out.first = rule.first;
    if (rule.second !== undefined && (out.operator === 'between' || out.operator === 'notBetween')) out.second = rule.second;
  }
  if (rule.invalid) out.invalid = rule.invalid;
  if (rule.blank === false) out.blank = false;
  if (rule.help?.text || rule.help?.title) out.help = { ...(rule.help.title ? { title: rule.help.title } : {}), text: rule.help.text ?? '', ...(rule.help.hidden ? { hidden: true } : {}) };
  if (rule.error?.text || rule.error?.title) out.error = { ...(rule.error.title ? { title: rule.error.title } : {}), text: rule.error.text ?? '' };
  return out;
}
/** Rules with each formula rewritten (a sheet renamed or removed); the same list when none changes. */
export function rewriteRules(rules: SheetValidation[] | undefined, rewrite: (text: string) => string): SheetValidation[] | undefined {
  if (!rules?.length) return rules;
  let changed = false;
  const next = rules.map(rule => {
    let out = rule;
    for (const key of ['source', 'first', 'second'] as const) {
      const text = rule[key];
      if (text === undefined) continue;
      const written = rewrite(text);
      if (written !== text) { if (out === rule) out = { ...rule }; out[key] = written; changed = true; }
    }
    return out;
  });
  return changed ? next : rules;
}
/** The rules that cover any cell of the areas. */
export function rulesIn(sheet: Pick<SheetData, 'validations'>, areas: Area[]): SheetValidation[] {
  return (sheet.validations ?? []).filter(rule => ruleAreas(rule).some(own => areas.some(area => !(area.bottom < own.top || area.top > own.bottom || area.right < own.left || area.left > own.right))));
}

// ---------- reading a rule's values ----------
const sameSheetName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** A rule's value at a cell when it is a constant or one cell; undefined when only the engine can tell. */
const quickValue = (doc: SheetDocument, sheet: SheetData, text: string, rule: SheetValidation, row: number, column: number, read: ValueReader) =>
  quickOperand(doc, sheet, text, ruleAnchor(rule), row, column, read);
/** A rule's formula (written for `anchor`) at a cell, when it is a constant or one cell; undefined when only the engine
 * can tell. Shared by format rules (F-407 C1d-4b). */
export function quickOperand(doc: SheetDocument, sheet: SheetData, text: string, anchor: { row: number; column: number }, row: number, column: number, read: ValueReader): Scalar | undefined {
  const trimmed = text.trim();
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(trimmed)) return Number(trimmed);
  const quoted = /^"((?:[^"]|"")*)"$/.exec(trimmed);
  if (quoted) return quoted[1].replace(/""/g, '"');
  if (/^(TRUE|FALSE)$/i.test(trimmed)) return trimmed.toUpperCase() === 'TRUE';
  let node;
  try { node = parseFormula(moveFormula(trimmed, row - anchor.row, column - anchor.column)); } catch { return undefined; }
  if (node.type === 'unary' && node.arg.type === 'number') return node.op === '-' ? -node.arg.value : node.arg.value;
  if (node.type !== 'cell') return undefined;
  const target = node.sheet ? doc.sheets.find(item => sameSheetName(item.name, node.sheet!)) : sheet;
  if (!target) return undefined;
  const value = storedToScalar(read(target.id, node.address.row, node.address.column));
  if (isError(value)) return undefined;
  // An empty cell counts as 0, as in both suites.
  return value ?? 0;
}
/** The cells a list rule's source stands for (cells, or a name standing for cells); null when it is another formula. */
export function listSourceArea(doc: SheetDocument, sheet: SheetData, rule: SheetValidation, row = ruleAnchor(rule).row, column = ruleAnchor(rule).column): { sheet: SheetData; area: Area } | null {
  if (rule.source === undefined) return null;
  const anchor = ruleAnchor(rule);
  let node;
  try { node = parseFormula(moveFormula(rule.source.replace(/^=/, ''), row - anchor.row, column - anchor.column)); } catch { return null; }
  if (node.type === 'name') {
    const named = findName(doc, node.name, sheet.name);
    const target = named ? nameTarget(doc, named) : null;
    return target ? { sheet: target.sheet, area: target.area } : null;
  }
  if (node.type !== 'cell' && node.type !== 'area') return null;
  const target = node.sheet ? doc.sheets.find(item => sameSheetName(item.name, node.sheet!)) : sheet;
  if (!target) return null;
  const area = node.type === 'cell' ? { top: node.address.row, left: node.address.column, bottom: node.address.row, right: node.address.column }
    : { top: Math.min(node.start.row, node.end.row), left: Math.min(node.start.column, node.end.column), bottom: Math.max(node.start.row, node.end.row), right: Math.max(node.start.column, node.end.column) };
  return { sheet: target, area };
}
/** A list rule's items: its own, or the values of its source's cells (blanks and repeats left out, at most
 * LIST_CELL_LIMIT cells read). Null when the source is a formula the window cannot list. */
export function listItems(doc: SheetDocument, sheet: SheetData, rule: SheetValidation, row: number, column: number, read: ValueReader): ListItem[] | null {
  if (rule.kind !== 'list') return [];
  if (rule.source === undefined) return (rule.items ?? []).map(text => ({ value: itemValue(text), text }));
  const found = listSourceArea(doc, sheet, rule, row, column);
  if (!found) return null;
  const out: ListItem[] = [];
  const seen = new Set<string>();
  let cells = 0;
  for (let r = found.area.top; r <= found.area.bottom && cells < LIST_CELL_LIMIT; r++) {
    for (let c = found.area.left; c <= found.area.right && cells < LIST_CELL_LIMIT; c++, cells++) {
      const value = storedToScalar(read(found.sheet.id, r, c));
      if (value === null || value === '') continue;
      const cell = found.sheet.cells[cellAddress(r, c)];
      const style = cell?.s ? doc.styles[cell.s] : undefined;
      const text = shownCell(value, style, 255).text;
      const key = typeof value === 'string' ? `s${value.toLowerCase()}` : `${typeof value}${String(isError(value) ? value.code : value)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ value, text });
    }
  }
  return out;
}
/** A typed list item as a value ("10" is the number 10, "yes" stays text), as both suites match them. */
const itemValue = (text: string): Scalar => readTyped(text, { formulas: false }).value;
/** A value as a list compares it: numbers by value, text ignoring case (both suites). */
const itemKey = (value: Scalar) => typeof value === 'string' ? `s${value.toLowerCase()}` : typeof value === 'number' ? `n${Number(value.toPrecision(15))}` : isError(value) ? `e${value.code}` : `${typeof value}${String(value)}`;
/** Whether a list's source reads other cells from each covered cell (a relative reference): then its items differ by cell. */
const movesWithCell = (rule: SheetValidation) => rule.source !== undefined && moveFormula(rule.source.replace(/^=/, ''), 1, 1) !== rule.source.replace(/^=/, '');
/** Lists already read in one pass over a sheet: a rule's items as keys (null: only the engine can tell). Use one cache
 * for values read at the same time only. */
export type ListCache = Map<SheetValidation, Set<string> | null>;

// ---------- checking ----------
const compare = (operator: ValidationOperator, value: number, a: number, b: number) => {
  switch (operator) {
    case 'between': return value >= Math.min(a, b) && value <= Math.max(a, b);
    case 'notBetween': return value < Math.min(a, b) || value > Math.max(a, b);
    case 'equal': return value === a;
    case 'notEqual': return value !== a;
    case 'greater': return value > a;
    case 'less': return value < a;
    case 'greaterOrEqual': return value >= a;
    case 'lessOrEqual': return value <= a;
  }
};
const twoValues = (operator: ValidationOperator | undefined) => operator === undefined || operator === 'between' || operator === 'notBetween';
/** The number a value counts as for a rule: the number itself, or for a text length the length of its text. */
function measured(rule: SheetValidation, value: Scalar, raw?: string): number | null {
  if (rule.kind === 'length') return (raw ?? (typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : isError(value) ? value.code : String(value))).length;
  if (typeof value !== 'number') return null;
  if (rule.kind === 'whole' && !Number.isInteger(value)) return null;
  return value;
}
/** Checks a value against a rule where the window can (see Verdict). `raw` is the text as typed, when it was typed. */
export function checkValue(doc: SheetDocument, sheet: SheetData, rule: SheetValidation, row: number, column: number, value: Scalar, read: ValueReader, raw?: string, lists?: ListCache): Verdict {
  if (value === null || value === '') return true;
  if (rule.kind === 'custom') return null;
  if (rule.kind === 'list') {
    let keys = lists && !movesWithCell(rule) ? lists.get(rule) : undefined;
    if (keys === undefined) {
      const items = listItems(doc, sheet, rule, row, column, read);
      keys = items ? new Set(items.map(item => itemKey(item.value))) : null;
      if (lists && !movesWithCell(rule)) lists.set(rule, keys);
    }
    if (!keys) return null;
    return keys.has(itemKey(value));
  }
  const number = measured(rule, value, raw);
  if (number === null) return false;
  if (rule.first === undefined) return true;
  const a = quickValue(doc, sheet, rule.first, rule, row, column, read);
  const b = twoValues(rule.operator) ? (rule.second === undefined ? a : quickValue(doc, sheet, rule.second, rule, row, column, read)) : a;
  if (a === undefined || b === undefined) return null;
  if (typeof a !== 'number' || typeof b !== 'number') return false;
  return compare(rule.operator ?? 'between', number, a, b);
}
/** Whether an engine result for `ruleFormula` says the value passes: TRUE or a number other than 0. */
export const passes = (result: StoredScalar | undefined) => result === true || (typeof result === 'number' && result !== 0);

/** The rule as one formula that is TRUE where a cell's value passes, written for the rule's first cell (the engine
 * moves it to each cell). An empty cell is not asked. */
export function ruleFormula(rule: SheetValidation): string {
  const cell = cellAddress(ruleAnchor(rule).row, ruleAnchor(rule).column);
  if (rule.kind === 'custom') return `(${rule.first ?? 'TRUE'})`;
  if (rule.kind === 'list') {
    if (rule.source !== undefined) return `ISNUMBER(MATCH(${cell},${rule.source.replace(/^=/, '')},0))`;
    const items = (rule.items ?? []).map(text => { const value = itemValue(text); return typeof value === 'number' ? String(value) : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : `"${String(text).replace(/"/g, '""')}"`; });
    return items.length ? `OR(${items.map(item => `${cell}=${item}`).join(',')})` : 'FALSE';
  }
  const x = rule.kind === 'length' ? `LEN(${cell})` : cell;
  const a = `(${rule.first ?? '0'})`, b = `(${rule.second ?? rule.first ?? '0'})`;
  const tests: Record<ValidationOperator, string> = {
    between: `AND(${x}>=MIN(${a},${b}),${x}<=MAX(${a},${b}))`, notBetween: `OR(${x}<MIN(${a},${b}),${x}>MAX(${a},${b}))`,
    equal: `${x}=${a}`, notEqual: `${x}<>${a}`, greater: `${x}>${a}`, less: `${x}<${a}`, greaterOrEqual: `${x}>=${a}`, lessOrEqual: `${x}<=${a}`,
  };
  const test = rule.first === undefined ? 'TRUE' : tests[rule.operator ?? 'between'];
  if (rule.kind === 'length') return test;
  const kind = rule.kind === 'whole' ? `AND(ISNUMBER(${cell}),${cell}=INT(${cell}))` : `ISNUMBER(${cell})`;
  return `AND(${kind},${test})`;
}

// ---------- words ----------
/** A rule value as a person reads it: a date or time in the rule's own form, a number plainly, a formula with "=". */
function valueWords(rule: SheetValidation, value: Scalar | undefined, text: string): string {
  if (value === undefined) return `=${text}`;
  if (typeof value === 'number') {
    if (rule.kind === 'date') return formatValue(value, 'yyyy-mm-dd').text;
    if (rule.kind === 'time') return formatValue(value, Math.round(value * 86400) % 60 ? 'hh:mm:ss' : 'hh:mm').text;
    return generalText(value);
  }
  return typeof value === 'string' ? `“${value}”` : String(value);
}
/** What a value must be, in words: "a whole number from 1 to 10". `row`/`column` place one-cell bounds. */
export function ruleReason(doc: SheetDocument, sheet: SheetData, rule: SheetValidation, row: number, column: number, read: ValueReader): string {
  if (rule.error?.text) return rule.error.title ? `${rule.error.title}: ${rule.error.text}` : rule.error.text;
  if (rule.kind === 'custom') {
    const anchor = ruleAnchor(rule);
    return `The value does not pass this cell's rule, =${moveFormula(rule.first ?? 'TRUE', row - anchor.row, column - anchor.column)}.`;
  }
  if (rule.kind === 'list') {
    const items = listItems(doc, sheet, rule, row, column, read);
    if (items && items.length && items.length <= 6) return `Choose one of the list’s items: ${items.map(item => item.text).join(', ')}.`;
    return 'Choose one of the list’s items (the button on the cell opens the list).';
  }
  const words = boundWords(rule, (text) => valueWords(rule, quickValue(doc, sheet, text, rule, row, column, read), text));
  const noun = { whole: 'a whole number', decimal: 'a number', date: 'a date', time: 'a time' } as const;
  if (rule.kind === 'length') return `Type text of ${words}.`;
  return `Type ${noun[rule.kind]}${words ? ` ${words}` : ''}.`;
}
/** The test part of a rule in words, with its values as `shown` gives them. */
function boundWords(rule: SheetValidation, shown: (text: string) => string): string {
  if (rule.first === undefined) return rule.kind === 'length' ? 'any length' : '';
  const a = shown(rule.first), b = shown(rule.second ?? rule.first);
  const op = rule.operator ?? 'between';
  if (rule.kind === 'length') {
    const length: Record<ValidationOperator, string> = {
      between: `${a} to ${b} characters`, notBetween: `fewer than ${a} or more than ${b} characters`, equal: `exactly ${a} characters`,
      notEqual: `any length but ${a} characters`, greater: `more than ${a} characters`, less: `fewer than ${a} characters`,
      greaterOrEqual: `at least ${a} characters`, lessOrEqual: `at most ${a} characters`,
    };
    return length[op];
  }
  const time = rule.kind === 'date' || rule.kind === 'time';
  const on = rule.kind === 'date' ? 'on' : 'at';
  const words: Record<ValidationOperator, string> = {
    between: `from ${a} to ${b}`, notBetween: time ? `before ${a} or after ${b}` : `less than ${a} or greater than ${b}`,
    equal: time ? `${on} ${a}` : `equal to ${a}`, notEqual: `other than ${a}`,
    greater: time ? `after ${a}` : `greater than ${a}`, less: time ? `before ${a}` : `less than ${a}`,
    greaterOrEqual: time ? `${on} or after ${a}` : `of ${a} or more`, lessOrEqual: time ? `${on} or before ${a}` : `of ${a} or less`,
  };
  return words[op];
}
/** A rule in a few words, for lists of rules: "List: Yes, No", "Whole number from 1 to 10". */
export function describeRule(rule: SheetValidation): string {
  if (rule.kind === 'list') return rule.source !== undefined ? `List from =${rule.source.replace(/^=/, '')}` : `List: ${(rule.items ?? []).join(', ')}`;
  if (rule.kind === 'custom') return `Custom formula =${rule.first ?? 'TRUE'}`;
  const label = RULE_KINDS.find(item => item.kind === rule.kind)?.label ?? rule.kind;
  const plain = (text: string) => { const value = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text.trim()) ? Number(text) : undefined; return valueWords(rule, value, text); };
  const words = boundWords(rule, plain);
  return rule.kind === 'length' ? `Text of ${words}` : `${label}${words ? ` ${words}` : ''}`;
}

// ---------- the dialog's input ----------
/** What a person types in the Data validation dialog. Values are typed as in a cell ("10", "2026-03-01", "9:00"), or
 * as formulas starting with "=". */
export type RuleInput = {
  kind: SheetValidation['kind'];
  /** List items, separated by commas. */
  items?: string;
  /** A list's cells: "=$D$2:$D$9", "Sheet2!A1:A5", or a name. Used in place of items when given. */
  source?: string;
  operator?: ValidationOperator;
  first?: string; second?: string;
  invalid?: SheetValidation['invalid'];
  arrow?: false;
  help?: string; helpTitle?: string; error?: string; errorTitle?: string;
};
const KIND_VALUE: Record<string, string> = { whole: 'a whole number', decimal: 'a number', date: 'a date, for example 2026-03-01,', time: 'a time, for example 9:00,', length: 'a whole number' };
/** A rule from the dialog's input, or the first problem with it in words. */
export function ruleFromInput(doc: SheetDocument, sheetName: string, input: RuleInput, options: { dayFirst?: boolean } = {}): { rule: Omit<SheetValidation, 'areas'> } | { problem: string } {
  const base: Omit<SheetValidation, 'areas'> = { kind: input.kind };
  if (input.invalid) base.invalid = input.invalid;
  if (input.help?.trim() || input.helpTitle?.trim()) base.help = { ...(input.helpTitle?.trim() ? { title: input.helpTitle.trim() } : {}), text: input.help?.trim() ?? '' };
  if (input.error?.trim() || input.errorTitle?.trim()) base.error = { ...(input.errorTitle?.trim() ? { title: input.errorTitle.trim() } : {}), text: input.error?.trim() ?? '' };
  if (input.kind === 'list') {
    if (input.arrow === false) base.arrow = false;
    const source = input.source?.trim().replace(/^=/, '');
    if (source) {
      let node;
      try { node = parseFormula(source); } catch { return { problem: `“${source}” is not a place this Sheet reads. Give the cells that hold the items, for example $D$2:$D$9, or a name that stands for them.` }; }
      const named = node.type === 'name' ? findName(doc, node.name, sheetName) : undefined;
      if (node.type === 'name' && (!named || !nameTarget(doc, named))) return { problem: `There is no name “${node.name}” that stands for cells. Give the cells that hold the items, for example $D$2:$D$9.` };
      if (node.type !== 'name' && node.type !== 'cell' && node.type !== 'area') return { problem: 'Give the cells that hold the items, for example $D$2:$D$9, or a name that stands for them.' };
      if ((node.type === 'cell' || node.type === 'area') && node.sheet && !doc.sheets.some(sheet => sameSheetName(sheet.name, node.sheet!))) return { problem: `There is no sheet “${node.sheet}”.` };
      return { rule: { ...base, source } };
    }
    const items = (input.items ?? '').split(',').map(item => item.trim()).filter(Boolean);
    const unique = items.filter((item, index) => items.findIndex(other => other.toLowerCase() === item.toLowerCase()) === index);
    if (!unique.length) return { problem: 'Type the items, separated by commas (for example Open, Closed, On hold), or give the cells that hold them.' };
    if (unique.join(',').length > LIST_TEXT_LIMIT) return { problem: `A typed list can hold at most ${LIST_TEXT_LIMIT} characters, as in xlsx files. Put the items in cells and give those cells instead.` };
    return { rule: { ...base, items: unique } };
  }
  if (input.kind === 'custom') {
    const text = (input.first ?? '').trim().replace(/^=/, '');
    if (!text) return { problem: 'Type a formula that is TRUE for a value that passes, for example =A2>0 for the first selected cell.' };
    try { parseFormula(text); } catch (problem) { return { problem: `“=${text}” is not a formula this Sheet reads: ${problem instanceof Error ? problem.message : String(problem)}` }; }
    return { rule: { ...base, first: text } };
  }
  const operator = input.operator ?? 'between';
  const read = (typed: string | undefined, which: string): string | { problem: string } => {
    const text = (typed ?? '').trim();
    if (!text) return { problem: `Type the ${which} value.` };
    if (text.startsWith('=')) {
      const body = text.slice(1).trim();
      try { parseFormula(body); } catch (problem) { return { problem: `“${text}” is not a formula this Sheet reads: ${problem instanceof Error ? problem.message : String(problem)}` }; }
      return body;
    }
    const value = readTyped(text, { formulas: false, dayFirst: options.dayFirst }).value;
    if (typeof value !== 'number') return { problem: `Type ${KIND_VALUE[input.kind]} or a formula that starts with =, for the ${which} value.` };
    if ((input.kind === 'whole' || input.kind === 'length') && !Number.isInteger(value)) return { problem: `Type a whole number for the ${which} value.` };
    if (input.kind === 'length' && value < 0) return { problem: `A text length cannot be less than 0.` };
    return String(value);
  };
  const first = read(input.first, twoValues(operator) ? 'lowest' : 'compared');
  if (typeof first !== 'string') return first;
  const rule: Omit<SheetValidation, 'areas'> = { ...base, operator, first };
  if (twoValues(operator)) {
    const second = read(input.second, 'highest');
    if (typeof second !== 'string') return second;
    if (/^[-+\d.]/.test(first) && /^[-+\d.]/.test(second) && Number(first) > Number(second)) return { problem: 'The lowest value is greater than the highest. Swap them.' };
    rule.second = second;
  }
  return { rule };
}
/** A rule value as the dialog shows it: a date or time typed plainly, a formula with "=". */
export function inputText(rule: Pick<SheetValidation, 'kind'>, text: string | undefined): string {
  if (text === undefined) return '';
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text.trim())) return `=${text}`;
  const value = Number(text);
  if (rule.kind === 'date') return formatValue(value, 'yyyy-mm-dd').text;
  if (rule.kind === 'time') return formatValue(value, Math.round(value * 86400) % 60 ? 'h:mm:ss' : 'h:mm').text;
  return generalText(value);
}
/** The dialog's input for a rule (to change it). */
export function ruleInput(rule: SheetValidation): RuleInput {
  return {
    kind: rule.kind,
    items: rule.items?.join(', '),
    source: rule.source !== undefined ? `=${rule.source}` : undefined,
    operator: rule.operator,
    first: rule.kind === 'custom' ? `=${rule.first ?? ''}` : inputText(rule, rule.first),
    second: inputText(rule, rule.second),
    invalid: rule.invalid,
    arrow: rule.arrow,
    help: rule.help?.text, helpTitle: rule.help?.title, error: rule.error?.text, errorTitle: rule.error?.title,
  };
}
