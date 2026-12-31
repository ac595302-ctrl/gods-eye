import { generalText } from './format';
import { moveFormula } from './formula/references';
import { dateSerial, isError, serialParts, type Scalar } from './formula/values';
import { areaText, parseArea, storedToScalar, type DatePeriod, type FormatTest, type IconSetName, type RulePoint, type RuleStyle, type SheetData, type SheetDocument, type SheetFormatRule, type StoredScalar, type ValidationOperator } from './sheetDocument';
import type { Area } from './sheetGeometry';
import { setSheetFields, sheetById, type SheetPatch } from './sheetOps';
import { passes, quickOperand, subtractArea, type ValueReader } from './sheetValidation';

/** Format rules (F-407 C1d-4b): both suites' conditional formatting, kept in our document and translated to each file
 * format. A rule covers areas of one sheet; unlike cell rules, several format rules may cover a cell, in priority order
 * (the first rule first). The window checks each cell with what it can read (values, constants, one cell, the rule's
 * own statistics) and asks the engine for the rest (a formula test, a value written as a formula). */

// ---------- areas ----------
const areaCache = new WeakMap<SheetFormatRule, Area[]>();
/** A rule's areas as corners (cached: rules are replaced, never changed in place). */
export function formatRuleAreas(rule: SheetFormatRule): Area[] {
  let areas = areaCache.get(rule);
  if (!areas) {
    areas = rule.areas.flatMap(text => { const area = parseArea(text); return area ? [area] : []; });
    areaCache.set(rule, areas);
  }
  return areas;
}
const inside = (area: Area, row: number, column: number) => row >= area.top && row <= area.bottom && column >= area.left && column <= area.right;
const meets = (a: Area, b: Area) => !(a.bottom < b.top || a.top > b.bottom || a.right < b.left || a.left > b.right);
export const formatRuleCovers = (rule: SheetFormatRule, row: number, column: number) => formatRuleAreas(rule).some(area => inside(area, row, column));
/** The cell a rule's formulas are written for: the top-left cell of its first area. */
export function formatRuleAnchor(rule: SheetFormatRule): { row: number; column: number } {
  const first = formatRuleAreas(rule)[0];
  return first ? { row: first.top, column: first.left } : { row: 0, column: 0 };
}
/** The rules (with their places in the sheet's list) that cover any cell of the areas. */
export function formatRulesIn(sheet: Pick<SheetData, 'formatRules'>, areas: Area[]): Array<{ rule: SheetFormatRule; index: number }> {
  return (sheet.formatRules ?? []).flatMap((rule, index) => (formatRuleAreas(rule).some(own => areas.some(area => meets(own, area))) ? [{ rule, index }] : []));
}

// ---------- the formulas a rule keeps ----------
type Rewrite = (text: string) => string;
const rewritePoint = <P extends RulePoint>(point: P, rewrite: Rewrite): P => (point.value === undefined ? point : { ...point, value: rewrite(point.value) });
/** A rule with each formula it keeps rewritten (the same rule when none changes). Text a text test looks for is not a
 * formula and stays. */
export function mapRuleFormulas(rule: SheetFormatRule, rewrite: Rewrite): SheetFormatRule {
  let next: SheetFormatRule;
  switch (rule.kind) {
    case 'cells': {
      const test = rule.test;
      if (test.kind === 'value') next = { ...rule, test: { ...test, first: rewrite(test.first), ...(test.second !== undefined ? { second: rewrite(test.second) } : {}) } };
      else if (test.kind === 'formula') next = { ...rule, test: { ...test, formula: rewrite(test.formula) } };
      else return rule;
      break;
    }
    case 'scale': next = { ...rule, points: rule.points.map(point => rewritePoint(point, rewrite)) }; break;
    case 'bar': next = { ...rule, min: rewritePoint(rule.min, rewrite), max: rewritePoint(rule.max, rewrite) }; break;
    case 'icons': next = { ...rule, steps: rule.steps.map(step => rewritePoint(step, rewrite)) }; break;
  }
  return JSON.stringify(next) === JSON.stringify(rule) ? rule : next;
}
/** The rules with each formula rewritten (the same list when none changes). */
export function rewriteFormatRules(rules: SheetFormatRule[] | undefined, rewrite: Rewrite): SheetFormatRule[] | undefined {
  if (!rules?.length) return rules;
  let changed = false;
  const next = rules.map(rule => { const out = mapRuleFormulas(rule, rewrite); if (out !== rule) changed = true; return out; });
  return changed ? next : rules;
}
/** A rule over other areas: its formulas move with its first cell, so each cell keeps the same test. Null when no area
 * is left. */
export function formatRuleOver(rule: SheetFormatRule, areas: Area[]): SheetFormatRule | null {
  if (!areas.length) return null;
  const before = formatRuleAnchor(rule);
  const rows = areas[0].top - before.row, columns = areas[0].left - before.column;
  const next = mapRuleFormulas({ ...rule, areas: areas.map(areaText) }, text => (rows || columns ? moveFormula(text, rows, columns) : text));
  areaCache.set(next, areas);
  return next;
}

// ---------- changing the list ----------
const setRules = (doc: SheetDocument, sheetId: string, rules: SheetFormatRule[], label: string) =>
  setSheetFields(doc, sheetId, { formatRules: rules.length ? rules : undefined }, label);
/** Adds a rule first, so it wins over the rules already there (as Excel adds a new rule). */
export function addFormatRule(doc: SheetDocument, sheetId: string, rule: SheetFormatRule): SheetPatch | null {
  return setRules(doc, sheetId, [rule, ...(sheetById(doc, sheetId).formatRules ?? [])], 'Add a format rule');
}
export function changeFormatRule(doc: SheetDocument, sheetId: string, index: number, rule: SheetFormatRule): SheetPatch | null {
  const rules = [...(sheetById(doc, sheetId).formatRules ?? [])];
  if (index < 0 || index >= rules.length) return null;
  rules[index] = rule;
  return setRules(doc, sheetId, rules, 'Change a format rule');
}
export function deleteFormatRule(doc: SheetDocument, sheetId: string, index: number): SheetPatch | null {
  const rules = [...(sheetById(doc, sheetId).formatRules ?? [])];
  if (index < 0 || index >= rules.length) return null;
  rules.splice(index, 1);
  return setRules(doc, sheetId, rules, 'Delete a format rule');
}
/** Moves a rule to another place in the order (0 is first). */
export function moveFormatRule(doc: SheetDocument, sheetId: string, index: number, to: number): SheetPatch | null {
  const rules = [...(sheetById(doc, sheetId).formatRules ?? [])];
  if (index < 0 || index >= rules.length || to < 0 || to >= rules.length || to === index) return null;
  const [rule] = rules.splice(index, 1);
  rules.splice(to, 0, rule);
  return setRules(doc, sheetId, rules, 'Change the order of format rules');
}
/** Takes the areas out of every rule (a rule left with no cells goes), or removes every rule from the sheet (null). */
export function clearFormatRules(doc: SheetDocument, sheetId: string, areas: Area[] | null): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  if (!sheet.formatRules?.length) return null;
  if (!areas) return setRules(doc, sheetId, [], 'Clear format rules');
  const next: SheetFormatRule[] = [];
  for (const rule of sheet.formatRules) {
    const own = formatRuleAreas(rule);
    let left = own;
    for (const cut of areas) left = left.flatMap(area => subtractArea(area, cut));
    if (left.length === own.length && left.every((area, index) => areaText(area) === areaText(own[index]))) { next.push(rule); continue; }
    const moved = formatRuleOver(rule, left);
    if (moved) next.push(moved);
  }
  return setRules(doc, sheetId, next, 'Clear format rules');
}

// ---------- words ----------
const OPERATOR_WORDS: Record<ValidationOperator, string> = {
  between: 'between', notBetween: 'not between', equal: 'equal to', notEqual: 'not equal to', greater: 'greater than', less: 'less than',
  greaterOrEqual: 'greater than or equal to', lessOrEqual: 'less than or equal to',
};
export const PERIOD_WORDS: Record<DatePeriod, string> = {
  yesterday: 'yesterday', today: 'today', tomorrow: 'tomorrow', last7Days: 'in the last 7 days', lastWeek: 'last week', thisWeek: 'this week',
  nextWeek: 'next week', lastMonth: 'last month', thisMonth: 'this month', nextMonth: 'next month',
};
const TEXT_WORDS = { contains: 'contains', notContains: 'does not contain', startsWith: 'starts with', endsWith: 'ends with', is: 'is exactly' } as const;
export const ICON_SET_LABELS: Record<IconSetName, string> = {
  '3Arrows': '3 arrows', '3ArrowsGray': '3 grey arrows', '3Flags': '3 flags', '3TrafficLights1': '3 traffic lights', '3TrafficLights2': '3 traffic lights with rims',
  '3Signs': '3 signs', '3Symbols': '3 symbols in circles', '3Symbols2': '3 symbols', '3Stars': '3 stars', '3Triangles': '3 triangles',
  '4Arrows': '4 arrows', '4ArrowsGray': '4 grey arrows', '4RedToBlack': 'Red to black', '4Rating': '4 ratings', '4TrafficLights': '4 traffic lights',
  '5Arrows': '5 arrows', '5ArrowsGray': '5 grey arrows', '5Rating': '5 ratings', '5Quarters': '5 quarters', '5Boxes': '5 boxes',
};
/** A formula as the rule list shows it: with "=" unless it is a plain number or quoted text. */
const shownFormula = (text: string) => (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text.trim()) || /^"(?:[^"]|"")*"$/.test(text.trim()) ? text.trim() : `=${text}`);
/** What a rule tests (or draws), in a few words. */
export function describeFormatRule(rule: SheetFormatRule): string {
  if (rule.kind === 'scale') return `Colour scale, ${rule.points.length} colours`;
  if (rule.kind === 'bar') return 'Data bar';
  if (rule.kind === 'icons') return `Icon set: ${ICON_SET_LABELS[rule.set]}`;
  return describeTest(rule.test);
}
export function describeTest(test: FormatTest): string {
  switch (test.kind) {
    case 'value': return `Value ${OPERATOR_WORDS[test.operator]} ${shownFormula(test.first)}${test.second !== undefined && (test.operator === 'between' || test.operator === 'notBetween') ? ` and ${shownFormula(test.second)}` : ''}`;
    case 'text': return `Text ${TEXT_WORDS[test.operator]} “${test.text}”`;
    case 'date': return `Date is ${PERIOD_WORDS[test.period]}`;
    case 'empty': return 'Cell is empty';
    case 'notEmpty': return 'Cell is not empty';
    case 'error': return 'Cell shows an error';
    case 'notError': return 'Cell shows no error';
    case 'duplicate': return 'Duplicate values';
    case 'unique': return 'Unique values';
    case 'top': case 'bottom': return `${test.kind === 'top' ? 'Top' : 'Bottom'} ${test.count}${test.percent ? ' %' : ''}`;
    case 'above': case 'below': {
      const side = test.kind === 'above' ? 'above' : 'below';
      if (test.deviations) return `${test.deviations} standard deviation${test.deviations === 1 ? '' : 's'} ${side} the average`;
      return `${test.equal ? `Equal to or ${side}` : side === 'above' ? 'Above' : 'Below'} average`;
    }
    case 'formula': return `Formula: =${test.formula}`;
  }
}

// ---------- looks ----------
/** Ready-made looks for a test (both suites offer a few). */
export const STYLE_PRESETS: ReadonlyArray<{ label: string; style: RuleStyle }> = [
  { label: 'Light red fill, dark red text', style: { fill: '#ffc7ce', color: '#9c0006' } },
  { label: 'Yellow fill, dark yellow text', style: { fill: '#ffeb9c', color: '#9c5700' } },
  { label: 'Green fill, dark green text', style: { fill: '#c6efce', color: '#006100' } },
  { label: 'Light red fill', style: { fill: '#ffc7ce' } },
  { label: 'Red text', style: { color: '#9c0006' } },
  { label: 'Red border', style: { border: '#c00000' } },
  { label: 'Bold', style: { bold: true } },
];
export const SCALE_PRESETS: ReadonlyArray<{ label: string; colors: string[] }> = [
  { label: 'Red, yellow, green (high is green)', colors: ['#f8696b', '#ffeb84', '#63be7b'] },
  { label: 'Green, yellow, red (high is red)', colors: ['#63be7b', '#ffeb84', '#f8696b'] },
  { label: 'Red, white, blue', colors: ['#f8696b', '#fcfcff', '#5a8ac6'] },
  { label: 'White to green', colors: ['#fcfcff', '#63be7b'] },
  { label: 'White to red', colors: ['#fcfcff', '#f8696b'] },
  { label: 'Green to white', colors: ['#63be7b', '#fcfcff'] },
];
export const BAR_COLORS: ReadonlyArray<{ label: string; color: string }> = [
  { label: 'Blue', color: '#638ec6' }, { label: 'Green', color: '#63c384' }, { label: 'Red', color: '#ff555a' },
  { label: 'Orange', color: '#ffb628' }, { label: 'Light blue', color: '#008aef' }, { label: 'Purple', color: '#d6007b' },
];
/** Where an icon set's steps sit by default: even percents of the way from lowest to highest (as both suites). */
export function defaultSteps(count: number): Array<RulePoint & { over?: true }> {
  return Array.from({ length: count - 1 }, (_, index) => ({ type: 'percent' as const, value: String(Math.round(((index + 1) * 100) / count)) }));
}

/** What the rules lay over one cell: a style (text and fill), a scale's fill, a bar or an icon; `hideText` when a bar
 * or icon is shown alone. */
export type BarLook = { from: number; to: number; color: string; gradient: boolean; negative: boolean; axis?: number };
export type RuleLook = { style?: RuleStyle; fill?: string; bar?: BarLook; icon?: { set: IconSetName; index: number }; hideText?: true };

// ---------- checking cells ----------
/** What the rules need to know about all their cells' values: numbers in order (top and bottom, averages, scales, bars,
 * icons) and how often each value comes (duplicates). */
export type RuleStats = { numbers: number[]; counts: Map<string, number>; mean: number; deviation: number; min: number; max: number };
/** Whether a rule reads all its cells' values (not just the cell's own). */
export function readsAllCells(rule: SheetFormatRule): boolean {
  if (rule.kind !== 'cells') return true;
  return ['duplicate', 'unique', 'top', 'bottom', 'above', 'below'].includes(rule.test.kind);
}
/** A value as duplicates compare it: numbers by value, text ignoring case, as both suites. Blank and errors have none. */
export function valueKey(value: Scalar): string | null {
  if (value === null || value === '' || isError(value)) return null;
  if (typeof value === 'string') return `s${value.toLowerCase()}`;
  if (typeof value === 'number') return `n${Number(value.toPrecision(15))}`;
  return `b${value}`;
}
/** The statistics of a rule's values (the values given are those inside the rule's areas). */
export function ruleStats(values: Iterable<Scalar>): RuleStats {
  const numbers: number[] = [];
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = valueKey(value);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    if (typeof value === 'number') numbers.push(value);
  }
  numbers.sort((a, b) => a - b);
  const n = numbers.length;
  const mean = n ? numbers.reduce((sum, item) => sum + item, 0) / n : 0;
  // The sample standard deviation (STDEV), as Excel's "standard deviations above the average".
  const deviation = n > 1 ? Math.sqrt(numbers.reduce((sum, item) => sum + (item - mean) ** 2, 0) / (n - 1)) : 0;
  return { numbers, counts, mean, deviation, min: n ? numbers[0] : 0, max: n ? numbers[n - 1] : 0 };
}
/** The value at a percentile (0 to 100) of sorted numbers, as PERCENTILE.INC. */
export function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  const at = (Math.min(100, Math.max(0, p)) / 100) * (sorted.length - 1);
  const low = Math.floor(at), high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}
const constantNumber = (text: string | undefined): number | null => {
  if (text === undefined) return null;
  const trimmed = text.trim();
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(trimmed) ? Number(trimmed) : null;
};
/** Whether a point's value is a formula only the engine can compute. */
export const pointNeedsEngine = (point: RulePoint) => point.value !== undefined && (point.type === 'formula' || constantNumber(point.value) === null);
/** The number a point stands for, given the rule's statistics; `computed` is the engine's value of its formula. Null when
 * it has none (a formula that does not give a number). */
export function pointValue(point: RulePoint, stats: RuleStats, end: 'low' | 'high', computed?: StoredScalar, bar = false): number | null {
  const given = point.value === undefined ? null : constantNumber(point.value) ?? (typeof computed === 'number' ? computed : null);
  switch (point.type) {
    // A bar's lowest and highest start from zero, so each bar is as long as its number (Excel's automatic ends).
    case 'min': return bar ? Math.min(0, stats.min) : stats.min;
    case 'max': return bar ? Math.max(0, stats.max) : stats.max;
    case 'number': case 'formula': return given;
    case 'percent': return given === null ? null : stats.min + ((stats.max - stats.min) * given) / 100;
    case 'percentile': return given === null ? null : percentile(stats.numbers, given);
  }
  void end;
  return null;
}

/** A value's text for text tests: text as it is, a number in General form, TRUE or FALSE. */
const testText = (value: Scalar): string | null => {
  if (value === null) return '';
  if (isError(value)) return null;
  if (typeof value === 'number') return generalText(value, 255);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return value;
};
const patternCache = new Map<string, RegExp>();
/** A text test's pattern; case is ignored. "Contains" and "does not contain" read * as any run of characters and ? as
 * one, ~ before either keeping it literal (Excel finds the text with SEARCH, which does the same); "starts with", "ends
 * with" and "is" compare the text as written (Excel compares LEFT and RIGHT of the value with it). */
function textPattern(text: string, operator: 'contains' | 'notContains' | 'startsWith' | 'endsWith' | 'is'): RegExp {
  const key = `${operator}\u0000${text}`;
  let found = patternCache.get(key);
  if (found) return found;
  const wild = operator === 'contains' || operator === 'notContains';
  let body = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (wild && ch === '~' && (text[i + 1] === '*' || text[i + 1] === '?' || text[i + 1] === '~')) { body += `\\${text[++i]}`; continue; }
    body += wild && ch === '*' ? '[\\s\\S]*' : wild && ch === '?' ? '[\\s\\S]' : ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  const source = operator === 'is' ? `^${body}$` : operator === 'startsWith' ? `^${body}` : operator === 'endsWith' ? `${body}$` : body;
  found = new RegExp(source, 'iu');
  if (patternCache.size > 500) patternCache.clear();
  patternCache.set(key, found);
  return found;
}
/** Today as a serial number (local calendar day). */
export function todaySerial(now = new Date()): number { return dateSerial(now.getFullYear(), now.getMonth() + 1, now.getDate()); }
/** Whether a serial date falls in a period counted from today. */
export function inPeriod(serial: number, period: DatePeriod, today: number): boolean {
  const day = Math.floor(serial);
  const weekStart = today - (serialParts(today).weekday - 1);
  const month = (offset: number) => {
    const { year, month: m } = serialParts(today);
    const first = dateSerial(year, m + offset, 1), next = dateSerial(year, m + offset + 1, 1);
    return day >= first && day < next;
  };
  switch (period) {
    case 'yesterday': return day === today - 1;
    case 'today': return day === today;
    case 'tomorrow': return day === today + 1;
    case 'last7Days': return day >= today - 6 && day <= today;
    case 'lastWeek': return day >= weekStart - 7 && day < weekStart;
    case 'thisWeek': return day >= weekStart && day < weekStart + 7;
    case 'nextWeek': return day >= weekStart + 7 && day < weekStart + 14;
    case 'lastMonth': return month(-1);
    case 'thisMonth': return month(0);
    case 'nextMonth': return month(1);
  }
}
const sameType = (a: Scalar, b: Scalar) => typeof a === typeof b;
const collator = new Intl.Collator('en', { sensitivity: 'accent' });
const order = (a: Scalar, b: Scalar): number => (typeof a === 'string' ? collator.compare(a, b as string) : a === b ? 0 : (a as number) < (b as number) ? -1 : 1);
/** A value compared with one or two operands. Only values of the same kind compare (a number with a number, text with
 * text ignoring case); an empty cell or an error never passes, as in Google Sheets (Excel counts an empty cell as 0). */
export function compareTest(operator: ValidationOperator, value: Scalar, first: Scalar, second?: Scalar): boolean {
  if (value === null || value === '' || isError(value) || isError(first) || (second !== undefined && isError(second))) return false;
  if (!sameType(value, first)) return operator === 'notEqual';
  const a = order(value, first);
  switch (operator) {
    case 'equal': return a === 0;
    case 'notEqual': return a !== 0;
    case 'greater': return a > 0;
    case 'less': return a < 0;
    case 'greaterOrEqual': return a >= 0;
    case 'lessOrEqual': return a <= 0;
    case 'between': case 'notBetween': {
      if (second === undefined || second === null || !sameType(value, second)) return operator === 'notBetween';
      const low = order(first, second) <= 0 ? first : second, high = low === first ? second : first;
      const within = order(value, low) >= 0 && order(value, high) <= 0;
      return operator === 'between' ? within : !within;
    }
  }
}
/** The operands of a value test at a cell (constants, or one cell read), or null when only the engine can tell. */
export function quickOperands(doc: SheetDocument, sheet: SheetData, rule: SheetFormatRule, row: number, column: number, read: ValueReader): [Scalar, Scalar | undefined] | null {
  if (rule.kind !== 'cells' || rule.test.kind !== 'value') return null;
  const anchor = formatRuleAnchor(rule);
  const first = quickOperand(doc, sheet, rule.test.first, anchor, row, column, read);
  if (first === undefined) return null;
  if (rule.test.second === undefined) return [first, undefined];
  const second = quickOperand(doc, sheet, rule.test.second, anchor, row, column, read);
  return second === undefined ? null : [first, second];
}
/** Whether a test passes for a value. `operands` are a value test's operands at the cell; `computed` a formula test's
 * result there; `stats` the rule's statistics (for tests that read all its cells). */
export function testPasses(test: FormatTest, value: Scalar, context: { stats?: RuleStats; operands?: [Scalar, Scalar | undefined]; computed?: StoredScalar; today: number }): boolean {
  switch (test.kind) {
    case 'value': return context.operands ? compareTest(test.operator, value, context.operands[0], context.operands[1]) : false;
    case 'text': {
      const text = testText(value);
      if (text === null) return test.operator === 'notContains';
      const found = textPattern(test.text, test.operator).test(text);
      return test.operator === 'notContains' ? !found : found;
    }
    case 'date': return typeof value === 'number' && inPeriod(value, test.period, context.today);
    case 'empty': return value === null || value === '';
    case 'notEmpty': return !(value === null || value === '');
    case 'error': return isError(value);
    case 'notError': return !isError(value);
    case 'duplicate': case 'unique': {
      const key = valueKey(value);
      if (!key || !context.stats) return false;
      const count = context.stats.counts.get(key) ?? 0;
      return test.kind === 'duplicate' ? count > 1 : count === 1;
    }
    case 'top': case 'bottom': {
      const numbers = context.stats?.numbers;
      if (typeof value !== 'number' || !numbers?.length) return false;
      const n = Math.max(1, Math.min(numbers.length, test.percent ? Math.floor((numbers.length * test.count) / 100) : test.count));
      return test.kind === 'top' ? value >= numbers[numbers.length - n] : value <= numbers[n - 1];
    }
    case 'above': case 'below': {
      const stats = context.stats;
      if (typeof value !== 'number' || !stats?.numbers.length) return false;
      const bar = stats.mean + (test.kind === 'above' ? 1 : -1) * (test.deviations ?? 0) * stats.deviation;
      if (test.kind === 'above') return test.equal ? value >= bar : value > bar;
      return test.equal ? value <= bar : value < bar;
    }
    case 'formula': return passes(context.computed);
  }
}

// ---------- colours ----------
const channels = (color: string) => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16));
const hex = (parts: number[]) => `#${parts.map(part => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, '0')).join('')}`;
/** A colour part of the way from one colour to another. */
export function mix(from: string, to: string, part: number): string {
  const a = channels(from), b = channels(to);
  return hex(a.map((value, index) => value + (b[index] - value) * part));
}
/** A number's colour on a scale whose points have the values given (in order). */
export function scaleColor(value: number, points: ReadonlyArray<{ at: number; color: string }>): string {
  if (value <= points[0].at) return points[0].color;
  const last = points[points.length - 1];
  if (value >= last.at) return last.color;
  for (let i = 1; i < points.length; i++) {
    const low = points[i - 1], high = points[i];
    if (value <= high.at) return high.at === low.at ? high.color : mix(low.color, high.color, (value - low.at) / (high.at - low.at));
  }
  return last.color;
}
/** A number's bar between the two ends: where it starts and ends as parts (0 to 1) of the cell's width. */
export function barLook(value: number, low: number, high: number, color: string, gradient: boolean, negativeColor?: string): BarLook {
  const span = high - low;
  if (!(span > 0)) return { from: 0, to: value >= high ? 1 : 0, color, gradient, negative: false };
  if (low < 0 && high > 0) {
    const axis = -low / span;
    const end = Math.min(1, Math.max(0, axis + value / span));
    return value < 0 ? { from: end, to: axis, color: negativeColor ?? '#ff0000', gradient, negative: true, axis } : { from: axis, to: end, color, gradient, negative: false, axis };
  }
  const part = Math.min(1, Math.max(0, (value - low) / span));
  // All numbers at or below zero grow left from the right edge.
  if (high <= 0) return { from: part, to: 1, color: negativeColor ?? '#ff0000', gradient, negative: true };
  return { from: 0, to: part, color, gradient, negative: false };
}
/** The icon (0 is the lowest) a number takes from the steps' values. */
export function iconIndex(value: number, steps: ReadonlyArray<{ at: number | null; over?: true }>): number {
  for (let k = steps.length; k >= 1; k--) {
    const step = steps[k - 1];
    if (step.at !== null && (step.over ? value > step.at : value >= step.at)) return k;
  }
  return 0;
}

// ---------- looks of a block of cells ----------
/** At most this many cells with values are read for a rule's statistics. */
export const STATS_CELL_LIMIT = 500_000;
/** What looks are worked out from: the sheet, its rules in order, values as shown, the cells that hold values, today,
 * and the engine for formulas (a formula written for `anchor`, computed at each cell without writing it). */
export type LookSource = {
  doc: SheetDocument; sheet: SheetData; rules: readonly SheetFormatRule[];
  read: ValueReader;
  valueCells(): Iterable<readonly [number, number]>;
  today: number;
  probe(formula: string, anchor: [number, number], cells: Array<[number, number]>): Promise<StoredScalar[]>;
};
const cellKey = (row: number, column: number, width: number) => row * width + column;
/** Works out the looks of blocks of cells for one state of a sheet (make a new one after a change). Statistics and the
 * values of rule points are read once and kept. */
export class FormatRuleLooks {
  private readonly stats = new Map<SheetFormatRule, RuleStats>();
  private readonly points = new Map<string, StoredScalar>();
  /** Whether a rule's statistics stopped at STATS_CELL_LIMIT cells. */
  cut = false;
  constructor(private readonly source: LookSource, private readonly width: number) {}
  private readonly value = (row: number, column: number): Scalar => storedToScalar(this.source.read(this.source.sheet.id, row, column));
  /** The statistics of the rules that read all their cells, in one pass over the cells with values. */
  private statsReady(rules: readonly SheetFormatRule[]) {
    const wanted = rules.filter(rule => readsAllCells(rule) && !this.stats.has(rule));
    if (!wanted.length) return;
    const values = wanted.map(() => [] as Scalar[]);
    let read = 0;
    for (const [row, column] of this.source.valueCells()) {
      if (++read > STATS_CELL_LIMIT) { this.cut = true; break; }
      let value: Scalar | undefined;
      wanted.forEach((rule, index) => {
        if (!formatRuleCovers(rule, row, column)) return;
        value ??= this.value(row, column);
        values[index].push(value);
      });
    }
    wanted.forEach((rule, index) => this.stats.set(rule, ruleStats(values[index])));
  }
  private async pointValue(rule: SheetFormatRule, point: RulePoint, end: 'low' | 'high', bar = false): Promise<number | null> {
    const stats = this.stats.get(rule)!;
    if (!pointNeedsEngine(point)) return pointValue(point, stats, end, undefined, bar);
    const anchor = formatRuleAnchor(rule);
    const key = `${anchor.row}:${anchor.column}:${point.value}`;
    if (!this.points.has(key)) {
      const [computed] = await this.source.probe(point.value!, [anchor.row, anchor.column], [[anchor.row, anchor.column]]);
      this.points.set(key, computed ?? null);
    }
    return pointValue(point, stats, end, this.points.get(key), bar);
  }
  /** The looks of the cells of an area (by row × width + column); cells with no look are left out. */
  async block(area: Area): Promise<Map<number, RuleLook>> {
    const { doc, sheet, rules, read, today } = this.source;
    const covering = rules.filter(rule => formatRuleAreas(rule).some(own => meets(own, area)));
    const out = new Map<number, RuleLook>();
    if (!covering.length) return out;
    this.statsReady(covering);
    // Each rule's verdict (cells rules) or look part (scales, bars, icons) for each cell of the block it covers.
    const parts: Array<Map<number, true | RuleLook>> = [];
    for (const rule of covering) {
      const found = new Map<number, true | RuleLook>();
      parts.push(found);
      const cells: Array<[number, number]> = [];
      for (const own of formatRuleAreas(rule)) {
        if (!meets(own, area)) continue;
        for (let row = Math.max(own.top, area.top); row <= Math.min(own.bottom, area.bottom); row++) {
          for (let column = Math.max(own.left, area.left); column <= Math.min(own.right, area.right); column++) cells.push([row, column]);
        }
      }
      const stats = this.stats.get(rule);
      if (rule.kind === 'cells') {
        const test = rule.test;
        const anchor = formatRuleAnchor(rule);
        if (test.kind === 'formula') {
          const results = await this.source.probe(test.formula, [anchor.row, anchor.column], cells);
          cells.forEach(([row, column], index) => { if (passes(results[index])) found.set(cellKey(row, column, this.width), true); });
          continue;
        }
        if (test.kind === 'value') {
          const asks: Array<[number, number]> = [];
          for (const [row, column] of cells) {
            const value = this.value(row, column);
            if (value === null || value === '') continue;
            const operands = quickOperands(doc, sheet, rule, row, column, read);
            if (!operands) { asks.push([row, column]); continue; }
            if (testPasses(test, value, { operands, today })) found.set(cellKey(row, column, this.width), true);
          }
          if (asks.length) {
            const firsts = await this.source.probe(test.first, [anchor.row, anchor.column], asks);
            const seconds = test.second !== undefined ? await this.source.probe(test.second, [anchor.row, anchor.column], asks) : null;
            asks.forEach(([row, column], index) => {
              const operands: [Scalar, Scalar | undefined] = [storedToScalar(firsts[index]), seconds ? storedToScalar(seconds[index]) : undefined];
              if (testPasses(test, this.value(row, column), { operands, today })) found.set(cellKey(row, column, this.width), true);
            });
          }
          continue;
        }
        for (const [row, column] of cells) if (testPasses(test, this.value(row, column), { stats, today })) found.set(cellKey(row, column, this.width), true);
        continue;
      }
      if (rule.kind === 'scale') {
        const points: Array<{ at: number; color: string }> = [];
        for (const [index, point] of rule.points.entries()) {
          const at = await this.pointValue(rule, point, index === 0 ? 'low' : 'high');
          if (at === null) { points.length = 0; break; }
          points.push({ at, color: point.color });
        }
        if (!points.length) continue;
        for (const [row, column] of cells) {
          const value = this.value(row, column);
          if (typeof value === 'number') found.set(cellKey(row, column, this.width), { fill: scaleColor(value, points) });
        }
        continue;
      }
      if (rule.kind === 'bar') {
        const low = await this.pointValue(rule, rule.min, 'low', true), high = await this.pointValue(rule, rule.max, 'high', true);
        if (low === null || high === null) continue;
        for (const [row, column] of cells) {
          const value = this.value(row, column);
          if (typeof value === 'number') found.set(cellKey(row, column, this.width), { bar: barLook(value, low, high, rule.color, rule.gradient === true, rule.negative), ...(rule.barOnly ? { hideText: true as const } : {}) });
        }
        continue;
      }
      const steps: Array<{ at: number | null; over?: true }> = [];
      for (const step of rule.steps) steps.push({ at: await this.pointValue(rule, step, 'high'), ...(step.over ? { over: true as const } : {}) });
      const top = rule.steps.length;
      for (const [row, column] of cells) {
        const value = this.value(row, column);
        if (typeof value !== 'number') continue;
        const index = iconIndex(value, steps);
        found.set(cellKey(row, column, this.width), { icon: { set: rule.set, index: rule.reverse ? top - index : index }, ...(rule.iconOnly ? { hideText: true as const } : {}) });
      }
    }
    // The looks laid together in priority order: the first rule wins what two set; `stop` ends a cell's rules.
    const keys = new Set<number>();
    for (const found of parts) for (const key of found.keys()) keys.add(key);
    for (const key of keys) {
      const look: RuleLook = {};
      let style: RuleStyle | undefined;
      for (let index = 0; index < covering.length; index++) {
        const part = parts[index].get(key);
        if (!part) continue;
        const rule = covering[index];
        if (part === true) {
          if (rule.kind !== 'cells') continue;
          for (const [name, setting] of Object.entries(rule.style) as Array<[keyof RuleStyle, RuleStyle[keyof RuleStyle]]>) {
            if (setting === undefined || (style && style[name] !== undefined)) continue;
            if (name === 'fill' && look.fill !== undefined) continue;
            style = { ...style, [name]: setting };
          }
          if (rule.stop) break;
          continue;
        }
        if (part.fill !== undefined && look.fill === undefined && style?.fill === undefined) look.fill = part.fill;
        if (part.bar && !look.bar) { look.bar = part.bar; if (part.hideText) look.hideText = true; }
        if (part.icon && !look.icon) { look.icon = part.icon; if (part.hideText) look.hideText = true; }
      }
      if (style) look.style = style;
      if (look.style || look.fill || look.bar || look.icon) out.set(key, look);
    }
    return out;
  }
}
