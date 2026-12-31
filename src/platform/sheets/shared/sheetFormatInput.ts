import { formatValue, generalText } from './format';
import { parseFormula } from './formula/parse';
import { readTyped } from './input';
import { areaText, ICON_COUNTS, parseArea, type DatePeriod, type FormatTest, type IconSetName, type RulePoint, type RuleStyle, type SheetFormatRule, type ValidationOperator } from './sheetDocument';
import type { Area } from './sheetGeometry';
import { defaultSteps } from './sheetFormatRules';

/** The format rules panel's input (F-407 C1d-4b): what a person types and chooses, read into a stored rule with the
 * first problem in words, and a stored rule shown back as input. Values are typed as in a cell (a number, a date, text)
 * or as a formula that starts with =. */

export type FormatChoice = 'value' | 'text' | 'date' | 'empty' | 'notEmpty' | 'error' | 'notError' | 'duplicate' | 'unique' | 'top' | 'bottom' | 'above' | 'below' | 'formula' | 'scale' | 'bar' | 'icons';
export type TextOperator = Extract<FormatTest, { kind: 'text' }>['operator'];
/** A scale point, a bar's end or an icon step as typed: its type, its value (a number or =formula) and its colour. */
export type PointInput = { type: RulePoint['type']; value: string; color?: string; over?: boolean };
export type FormatRuleInput = {
  areas: string;
  choice: FormatChoice;
  operator?: ValidationOperator; first?: string; second?: string;
  textOperator?: TextOperator; text?: string;
  period?: DatePeriod;
  count?: string; percent?: boolean;
  /** Above or below: 'average', 'orAverage' (the average too), or a number of standard deviations. */
  above?: 'average' | 'orAverage' | '1' | '2' | '3';
  formula?: string;
  style?: RuleStyle; stop?: boolean;
  points?: PointInput[];
  bar?: { min: PointInput; max: PointInput; color: string; gradient: boolean; barOnly: boolean };
  icons?: { set: IconSetName; steps: PointInput[]; reverse: boolean; iconOnly: boolean };
};

export const FORMAT_CHOICES: ReadonlyArray<{ group: string; items: ReadonlyArray<{ choice: FormatChoice; label: string }> }> = [
  { group: 'Values', items: [{ choice: 'value', label: 'Value is greater, less, between or equal' }, { choice: 'text', label: 'Text contains, starts with or ends with' }, { choice: 'date', label: 'Date is in a period' }] },
  { group: 'Cells', items: [{ choice: 'empty', label: 'Cell is empty' }, { choice: 'notEmpty', label: 'Cell is not empty' }, { choice: 'error', label: 'Cell shows an error' }, { choice: 'notError', label: 'Cell shows no error' }] },
  { group: 'Compared with the other cells', items: [
    { choice: 'duplicate', label: 'Duplicate values' }, { choice: 'unique', label: 'Unique values' }, { choice: 'top', label: 'Top values' }, { choice: 'bottom', label: 'Bottom values' },
    { choice: 'above', label: 'Above average' }, { choice: 'below', label: 'Below average' },
  ] },
  { group: 'Formula', items: [{ choice: 'formula', label: 'Formula is TRUE' }] },
  { group: 'Drawn from each number', items: [{ choice: 'scale', label: 'Colour scale' }, { choice: 'bar', label: 'Data bar' }, { choice: 'icons', label: 'Icon set' }] },
];
export const TEXT_OPERATORS: ReadonlyArray<{ operator: TextOperator; label: string }> = [
  { operator: 'contains', label: 'contains' }, { operator: 'notContains', label: 'does not contain' }, { operator: 'startsWith', label: 'starts with' },
  { operator: 'endsWith', label: 'ends with' }, { operator: 'is', label: 'is exactly' },
];
export const PERIODS: ReadonlyArray<{ period: DatePeriod; label: string }> = [
  { period: 'yesterday', label: 'Yesterday' }, { period: 'today', label: 'Today' }, { period: 'tomorrow', label: 'Tomorrow' }, { period: 'last7Days', label: 'In the last 7 days' },
  { period: 'lastWeek', label: 'Last week' }, { period: 'thisWeek', label: 'This week' }, { period: 'nextWeek', label: 'Next week' },
  { period: 'lastMonth', label: 'Last month' }, { period: 'thisMonth', label: 'This month' }, { period: 'nextMonth', label: 'Next month' },
];
export const POINT_TYPES: ReadonlyArray<{ type: RulePoint['type']; label: string }> = [
  { type: 'min', label: 'Lowest value' }, { type: 'max', label: 'Highest value' }, { type: 'number', label: 'Number' }, { type: 'percent', label: 'Percent' },
  { type: 'percentile', label: 'Percentile' }, { type: 'formula', label: 'Formula' },
];
/** Text a text test looks for holds at most this many characters (Excel's limit). */
export const TEXT_LIMIT = 255;

/** The areas a person typed ("A2:A40, C2:C40"), or null when one is not an area of cells. */
export function readAreas(text: string): Area[] | null {
  const parts = text.split(/[,;]/).map(part => part.replace(/\$/g, '').trim().toUpperCase()).filter(Boolean);
  const areas = parts.map(part => parseArea(part));
  return areas.length && areas.every(Boolean) ? (areas as Area[]) : null;
}
const quote = (text: string) => `"${text.replace(/"/g, '""')}"`;
/** A typed value as a rule keeps it: a number (a date as its serial number), quoted text, TRUE or FALSE, or a formula
 * without "=". */
function readValue(typed: string | undefined, which: string, options: { dayFirst?: boolean; numbers?: boolean }): string | { problem: string } {
  const text = (typed ?? '').trim();
  if (!text) return { problem: `Type the ${which} value.` };
  if (text.startsWith('=')) {
    const body = text.slice(1).trim();
    if (!body) return { problem: `Type a formula after = for the ${which} value.` };
    try { parseFormula(body); } catch (problem) { return { problem: `“${text}” is not a formula this Sheet reads: ${problem instanceof Error ? problem.message : String(problem)}` }; }
    return body;
  }
  const value = readTyped(text, { formulas: false, dayFirst: options.dayFirst }).value;
  if (typeof value === 'number') return String(value);
  if (options.numbers) return { problem: `Type a number or a formula that starts with =, for the ${which} value.` };
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return quote(String(value));
}
/** A kept value as the panel shows it: a number (a date when the cells hold dates), text without its quotes, or a
 * formula with "=". */
export function valueText(text: string | undefined, dates = false): string {
  if (text === undefined) return '';
  const trimmed = text.trim();
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(trimmed)) {
    const value = Number(trimmed);
    if (dates && Number.isInteger(value) && value > 0) return formatValue(value, 'yyyy-mm-dd').text;
    return generalText(value);
  }
  const quoted = /^"((?:[^"]|"")*)"$/.exec(trimmed);
  if (quoted) return quoted[1].replace(/""/g, '"');
  if (/^(TRUE|FALSE)$/.test(trimmed)) return trimmed;
  return `=${text}`;
}
function readPoint(input: PointInput, which: string, options: { dayFirst?: boolean }): RulePoint | { problem: string } {
  if (input.type === 'min' || input.type === 'max') return { type: input.type };
  const text = input.type === 'formula' && input.value.trim() && !input.value.trim().startsWith('=') ? `=${input.value.trim()}` : input.value;
  const value = readValue(text, which, { ...options, numbers: true });
  if (typeof value !== 'string') return value;
  if ((input.type === 'percent' || input.type === 'percentile') && !(/^[-+\d.]/.test(value) && Number(value) >= 0 && Number(value) <= 100)) return { problem: `A ${input.type} for the ${which} value is a number from 0 to 100.` };
  return { type: input.type, value };
}
const pointInput = (point: RulePoint & { color?: string; over?: true }): PointInput => ({ type: point.type, value: point.value === undefined ? '' : valueText(point.value), ...(point.color ? { color: point.color } : {}), ...(point.over ? { over: true } : {}) });

/** A rule from the panel's input, or the first problem with it in words. */
export function formatRuleFromInput(input: FormatRuleInput, options: { dayFirst?: boolean } = {}): { rule: SheetFormatRule } | { problem: string } {
  const areas = readAreas(input.areas);
  if (!areas) return { problem: 'Type the cells as areas on this sheet, for example A2:A40 or A2:A40, C2:C40.' };
  const where = { areas: areas.map(areaText) };
  const style = cleanStyle(input.style ?? {});
  const cells = (test: FormatTest): { rule: SheetFormatRule } | { problem: string } => {
    if (!Object.keys(style).length) return { problem: 'Choose how the cells look: a fill, a text colour, or bold, italic, underline or strikethrough.' };
    return { rule: { ...where, kind: 'cells', test, style, ...(input.stop ? { stop: true as const } : {}) } };
  };
  switch (input.choice) {
    case 'value': {
      const operator = input.operator ?? 'greater';
      const two = operator === 'between' || operator === 'notBetween';
      const first = readValue(input.first, two ? 'lowest' : 'compared', options);
      if (typeof first !== 'string') return first;
      if (!two) return cells({ kind: 'value', operator, first });
      const second = readValue(input.second, 'highest', options);
      if (typeof second !== 'string') return second;
      return cells({ kind: 'value', operator, first, second });
    }
    case 'text': {
      const text = input.text ?? '';
      if (!text) return { problem: 'Type the text to look for.' };
      if (text.length > TEXT_LIMIT) return { problem: `The text to look for holds at most ${TEXT_LIMIT} characters, as in xlsx files.` };
      return cells({ kind: 'text', operator: input.textOperator ?? 'contains', text });
    }
    case 'date': return cells({ kind: 'date', period: input.period ?? 'today' });
    case 'top': case 'bottom': {
      const count = Number((input.count ?? '').trim());
      const limit = input.percent ? 100 : 1000;
      if (!Number.isInteger(count) || count < 1 || count > limit) return { problem: input.percent ? 'Type a whole percent from 1 to 100.' : 'Type how many values, a whole number from 1 to 1,000.' };
      return cells({ kind: input.choice, count, ...(input.percent ? { percent: true as const } : {}) });
    }
    case 'above': case 'below': {
      const above = input.above ?? 'average';
      return cells({ kind: input.choice, ...(above === 'orAverage' ? { equal: true as const } : {}), ...(/^[123]$/.test(above) ? { deviations: Number(above) } : {}) });
    }
    case 'formula': {
      const text = (input.formula ?? '').trim().replace(/^=/, '').trim();
      if (!text) return { problem: 'Type a formula that is TRUE for the cells to format, for example =$C2>100 for the first cell.' };
      try { parseFormula(text); } catch (problem) { return { problem: `“=${text}” is not a formula this Sheet reads: ${problem instanceof Error ? problem.message : String(problem)}` }; }
      return cells({ kind: 'formula', formula: text });
    }
    case 'scale': {
      const points = input.points ?? [];
      if (points.length < 2 || points.length > 3) return { problem: 'A colour scale has two or three points.' };
      const names = points.length === 2 ? ['lowest', 'highest'] : ['lowest', 'middle', 'highest'];
      const out: Array<RulePoint & { color: string }> = [];
      for (const [index, point] of points.entries()) {
        const read = readPoint(point, names[index], options);
        if ('problem' in read) return read;
        out.push({ ...read, color: (point.color ?? '#ffffff').toLowerCase() });
      }
      return { rule: { ...where, kind: 'scale', points: out } };
    }
    case 'bar': {
      const bar = input.bar;
      if (!bar) return { problem: 'Choose the bar’s colour.' };
      const min = readPoint(bar.min, 'shortest bar', options), max = readPoint(bar.max, 'longest bar', options);
      if ('problem' in min) return min;
      if ('problem' in max) return max;
      return { rule: { ...where, kind: 'bar', min, max, color: bar.color.toLowerCase(), ...(bar.gradient ? { gradient: true as const } : {}), ...(bar.barOnly ? { barOnly: true as const } : {}) } };
    }
    case 'icons': {
      const icons = input.icons;
      if (!icons) return { problem: 'Choose an icon set.' };
      const steps: Array<RulePoint & { over?: true }> = [];
      for (const [index, step] of icons.steps.entries()) {
        const read = readPoint(step, `icon ${index + 2}`, options);
        if ('problem' in read) return read;
        steps.push({ ...read, ...(step.over ? { over: true as const } : {}) });
      }
      if (steps.length !== ICON_COUNTS[icons.set] - 1) return { problem: 'Each icon after the first needs a step.' };
      return { rule: { ...where, kind: 'icons', set: icons.set, steps, ...(icons.reverse ? { reverse: true as const } : {}), ...(icons.iconOnly ? { iconOnly: true as const } : {}) } };
    }
    default: return cells({ kind: input.choice });
  }
}
/** A look without unset parts (so equal looks are kept the same). */
export function cleanStyle(style: RuleStyle): RuleStyle {
  const out: RuleStyle = {};
  if (style.bold) out.bold = true;
  if (style.italic) out.italic = true;
  if (style.underline) out.underline = true;
  if (style.strike) out.strike = true;
  if (style.color) out.color = style.color.toLowerCase();
  if (style.fill) out.fill = style.fill.toLowerCase();
  if (style.numFmt) out.numFmt = style.numFmt;
  if (style.border) out.border = style.border.toLowerCase();
  return out;
}

/** The panel's input for a new rule on some cells. */
export function newFormatInput(areas: string): FormatRuleInput {
  return { areas, choice: 'value', operator: 'greater', first: '', style: { fill: '#ffc7ce', color: '#9c0006' } };
}
/** Defaults for the parts a choice needs that the input lacks (a scale's points, a bar, an icon set). */
export function withChoice(input: FormatRuleInput, choice: FormatChoice): FormatRuleInput {
  const next: FormatRuleInput = { ...input, choice };
  if (choice === 'scale' && !next.points) next.points = [{ type: 'min', value: '', color: '#f8696b' }, { type: 'percentile', value: '50', color: '#ffeb84' }, { type: 'max', value: '', color: '#63be7b' }];
  if (choice === 'bar' && !next.bar) next.bar = { min: { type: 'min', value: '' }, max: { type: 'max', value: '' }, color: '#638ec6', gradient: true, barOnly: false };
  if (choice === 'icons' && !next.icons) next.icons = { set: '3Arrows', steps: defaultSteps(3).map(step => ({ type: step.type, value: step.value ?? '' })), reverse: false, iconOnly: false };
  if ((choice === 'top' || choice === 'bottom') && !next.count) next.count = '10';
  if (choice === 'formula' && !next.formula) next.formula = '=';
  return next;
}
/** The panel's input for a stored rule. `dates`: the rule's cells hold dates (values show as dates). */
export function formatRuleInput(rule: SheetFormatRule, dates = false): FormatRuleInput {
  const areas = rule.areas.join(', ');
  if (rule.kind === 'scale') return { areas, choice: 'scale', points: rule.points.map(pointInput) };
  if (rule.kind === 'bar') return { areas, choice: 'bar', bar: { min: pointInput(rule.min), max: pointInput(rule.max), color: rule.color, gradient: rule.gradient === true, barOnly: rule.barOnly === true } };
  if (rule.kind === 'icons') return { areas, choice: 'icons', icons: { set: rule.set, steps: rule.steps.map(pointInput), reverse: rule.reverse === true, iconOnly: rule.iconOnly === true } };
  const base: FormatRuleInput = { areas, choice: rule.test.kind, style: rule.style, ...(rule.stop ? { stop: true } : {}) };
  const test = rule.test;
  switch (test.kind) {
    case 'value': return { ...base, operator: test.operator, first: valueText(test.first, dates), second: valueText(test.second, dates) };
    case 'text': return { ...base, textOperator: test.operator, text: test.text };
    case 'date': return { ...base, period: test.period };
    case 'top': case 'bottom': return { ...base, count: String(test.count), percent: test.percent === true };
    case 'above': case 'below': return { ...base, above: test.deviations ? (String(test.deviations) as '1' | '2' | '3') : test.equal ? 'orAverage' : 'average' };
    case 'formula': return { ...base, formula: `=${test.formula}` };
    default: return base;
  }
}
/** An icon set's steps when the set changes: kept where they fit, else even percents. */
export function stepsFor(set: IconSetName, steps: PointInput[]): PointInput[] {
  const count = ICON_COUNTS[set] - 1;
  return steps.length === count ? steps : defaultSteps(count + 1).map(step => ({ type: step.type, value: step.value ?? '' }));
}
