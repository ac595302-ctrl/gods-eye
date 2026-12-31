/** Cell rules (data validation) in files, both ways (F-407 C1d-4a). Written from the formats' public standards:
 * ECMA-376 Part 1 (the worksheet's dataValidations, and the x14 form [MS-XLSX] adds for lists on other sheets), and
 * OpenDocument 1.3 (table:content-validations and the table:condition grammar). A rule here keeps its formulas as
 * written for the top-left cell of its first area; the files say where theirs are written for (xlsx: the first cell of
 * the first area as well; OpenDocument: its base cell), so a rule read from OpenDocument is moved to that cell. */
import { displayFormula, fileFormula } from '../formula/print';
import { moveFormula } from '../formula/references';
import { MAX_ROWS } from '../formula/values';
import { areaText, cellAddress, parseAddress, parseArea, type SheetValidation, type ValidationOperator } from '../sheetDocument';
import type { Area } from '../sheetGeometry';
import { xmlEscapeAttr, xmlEscapeText } from '../xml';
import { paragraphsXml } from './odf';
import { fromOpenFormula, parseRangeAddress, toOpenFormula } from './openFormula';

export const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
const twoValues = (operator: ValidationOperator | undefined) => operator === undefined || operator === 'between' || operator === 'notBetween';
/** Days between the 1900 and 1904 date counts. */
const DAYS_1904 = 1462;

// ---------- xlsx ----------
/** A dataValidation element as the worksheet reader meets it: its attributes, formulas and cells. */
export type XlsxRuleText = { attrs: Readonly<Record<string, string>>; formula1?: string; formula2?: string; sqref: string };

const on = (value: string | undefined) => value === '1' || value === 'true';
const XLSX_KINDS: Record<string, SheetValidation['kind']> = { whole: 'whole', decimal: 'decimal', list: 'list', date: 'date', time: 'time', textLength: 'length', custom: 'custom' };
const XLSX_TYPES = Object.fromEntries(Object.entries(XLSX_KINDS).map(([type, kind]) => [kind, type])) as Record<SheetValidation['kind'], string>;
export const XLSX_OPERATORS: Record<string, ValidationOperator> = { between: 'between', notBetween: 'notBetween', equal: 'equal', notEqual: 'notEqual', lessThan: 'less', lessThanOrEqual: 'lessOrEqual', greaterThan: 'greater', greaterThanOrEqual: 'greaterOrEqual' };
export const XLSX_OPERATOR_NAMES = Object.fromEntries(Object.entries(XLSX_OPERATORS).map(([name, operator]) => [operator, name])) as Record<ValidationOperator, string>;
/** Excel's limits for a rule's messages: a title of 32 characters, help of 255 and an error message of 225. */
const TITLE_LIMIT = 32, HELP_LIMIT = 255, ERROR_LIMIT = 225;
/** Excel's limit for a typed list (its items with their commas). */
const LIST_LIMIT = 255;

/** The cells an sqref names ("A2:A9 C1", "A:A", "3:3") as areas here. */
export function sqrefAreas(sqref: string): string[] {
  return sqref.trim().split(/\s+/).flatMap(part => {
    const text = part.replace(/\$/g, '').toUpperCase();
    const columns = /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(text);
    const rows = /^(\d+):(\d+)$/.exec(text);
    const area = parseArea(columns ? `${columns[1]}1:${columns[2]}${MAX_ROWS}` : rows ? `A${rows[1]}:XFD${rows[2]}` : text);
    return area ? [areaText(area)] : [];
  });
}

/** A compared value from a file: a number as written (a date moved to the 1900 count), otherwise a formula. */
function fileValue(text: string | undefined, kind: SheetValidation['kind'], date1904: boolean): string | undefined {
  const trimmed = text?.trim().replace(/^=/, '');
  if (!trimmed) return undefined;
  if (NUMBER.test(trimmed)) { const value = Number(trimmed); return String(kind === 'date' && date1904 ? value + DAYS_1904 : value); }
  return displayFormula(trimmed);
}

function message(title: string | undefined, text: string | undefined): { title?: string; text: string } | undefined {
  if (!title?.trim() && !text?.trim()) return undefined;
  return { ...(title?.trim() ? { title } : {}), text: text ?? '' };
}

/** A rule from an xlsx dataValidation; null for one that checks nothing (type none) or that this model cannot keep. */
export function xlsxRule(text: XlsxRuleText, date1904: boolean): SheetValidation | null {
  const a = text.attrs;
  const kind = XLSX_KINDS[a.type ?? 'none'];
  const areas = sqrefAreas(text.sqref);
  if (!kind || !areas.length) return null;
  const rule: SheetValidation = { areas, kind };
  if (kind === 'list') {
    const source = text.formula1?.trim().replace(/^=/, '');
    if (!source) return null;
    const literal = /^"((?:[^"]|"")*)"$/.exec(source);
    if (literal) {
      const items = literal[1].replace(/""/g, '"').split(',').map(item => item.trim()).filter(Boolean);
      if (!items.length) return null;
      rule.items = items;
    } else rule.source = displayFormula(source);
    // showDropDown="1" hides the button (the attribute's name says the opposite of what it does).
    if (on(a.showDropDown)) rule.arrow = false;
  } else if (kind === 'custom') {
    const formula = text.formula1?.trim().replace(/^=/, '');
    if (!formula) return null;
    rule.first = displayFormula(formula);
  } else {
    const operator = XLSX_OPERATORS[a.operator ?? 'between'];
    const first = fileValue(text.formula1, kind, date1904);
    if (!operator || first === undefined) return null;
    rule.operator = operator;
    rule.first = first;
    if (twoValues(operator)) {
      const second = fileValue(text.formula2, kind, date1904);
      if (second === undefined) return null;
      rule.second = second;
    }
  }
  // Without showErrorMessage the other suite takes any value and says nothing: kept and marked here.
  if (!on(a.showErrorMessage)) rule.invalid = 'quiet';
  else if (a.errorStyle === 'warning' || a.errorStyle === 'information') rule.invalid = a.errorStyle;
  if (!on(a.allowBlank)) rule.blank = false;
  const help = message(a.promptTitle, a.prompt);
  if (help) rule.help = on(a.showInputMessage) ? help : { ...help, hidden: true };
  const error = message(a.errorTitle, a.error);
  if (error) rule.error = error;
  return rule;
}

/** A rule's formula as the file keeps it. */
const xlsxFormula = (text: string) => (NUMBER.test(text) ? text : fileFormula(text) ?? text);

/** A sheet's rules as its dataValidations element ('' for none). `lost` names what the format cannot hold. */
export function xlsxRulesXml(rules: readonly SheetValidation[] | undefined, lost: (what: string) => void): { xml: string; count: number } {
  const out: string[] = [];
  const limit = (text: string, most: number) => {
    if (text.length <= most) return text;
    lost(`messages longer than the format holds (a title of ${TITLE_LIMIT} characters, help of ${HELP_LIMIT}, an error message of ${ERROR_LIMIT}) are written shortened`);
    return text.slice(0, most);
  };
  for (const rule of rules ?? []) {
    const attrs: string[] = [`type="${XLSX_TYPES[rule.kind]}"`];
    let formulas = '';
    if (rule.kind === 'list') {
      if (rule.items) {
        const joined = rule.items.join(',');
        if (rule.items.some(item => item.includes(',')) || joined.length > LIST_LIMIT) { lost(`typed lists with a comma inside an item, or longer than ${LIST_LIMIT} characters, are left out`); continue; }
        formulas = `<formula1>${xmlEscapeText(`"${joined.replace(/"/g, '""')}"`)}</formula1>`;
      } else if (rule.source !== undefined) formulas = `<formula1>${xmlEscapeText(xlsxFormula(rule.source))}</formula1>`;
      else continue;
      if (rule.arrow === false) attrs.push('showDropDown="1"');
    } else {
      if (rule.first === undefined) continue;
      if (rule.kind !== 'custom' && rule.operator && rule.operator !== 'between') attrs.push(`operator="${XLSX_OPERATOR_NAMES[rule.operator]}"`);
      formulas = `<formula1>${xmlEscapeText(xlsxFormula(rule.first))}</formula1>`;
      if (rule.kind !== 'custom' && twoValues(rule.operator)) {
        if (rule.second === undefined) continue;
        formulas += `<formula2>${xmlEscapeText(xlsxFormula(rule.second))}</formula2>`;
      }
    }
    if (rule.blank !== false) attrs.push('allowBlank="1"');
    if (rule.invalid === 'warning' || rule.invalid === 'information') attrs.push(`errorStyle="${rule.invalid}"`);
    if (rule.help && !rule.help.hidden) attrs.push('showInputMessage="1"');
    if (rule.invalid !== 'quiet') attrs.push('showErrorMessage="1"');
    if (rule.help?.title) attrs.push(`promptTitle="${xmlEscapeAttr(limit(rule.help.title, TITLE_LIMIT))}"`);
    if (rule.help?.text) attrs.push(`prompt="${xmlEscapeAttr(limit(rule.help.text, HELP_LIMIT))}"`);
    if (rule.error?.title) attrs.push(`errorTitle="${xmlEscapeAttr(limit(rule.error.title, TITLE_LIMIT))}"`);
    if (rule.error?.text) attrs.push(`error="${xmlEscapeAttr(limit(rule.error.text, ERROR_LIMIT))}"`);
    attrs.push(`sqref="${rule.areas.join(' ')}"`);
    out.push(`<dataValidation ${attrs.join(' ')}>${formulas}</dataValidation>`);
  }
  return { xml: out.length ? `<dataValidations count="${out.length}">${out.join('')}</dataValidations>` : '', count: out.length };
}

// ---------- OpenDocument ----------
/** A table:content-validation as the reader meets it. */
export type OdsRuleText = {
  name: string;
  condition: string;
  base?: string;
  allowEmpty?: string;
  displayList?: string;
  help?: { title?: string; display?: string; paragraphs: string[] };
  error?: { title?: string; display?: string; type?: string; paragraphs: string[] };
};

/** The cells each named rule covers, gathered as the reader meets them (row by row, with repeats). */
export class OdsRuleCells {
  private runs = new Map<string, { sheet: string; name: string; areas: Area[] }>();
  add(sheet: string, name: string, top: number, left: number, rows: number, columns: number) {
    const key = `${sheet}\u0000${name}`;
    let entry = this.runs.get(key);
    if (!entry) { entry = { sheet, name, areas: [] }; this.runs.set(key, entry); }
    const bottom = top + rows - 1, right = left + columns - 1;
    const last = entry.areas[entry.areas.length - 1];
    if (last && last.top === top && last.bottom === bottom && last.right + 1 === left) last.right = right;
    else entry.areas.push({ top, left, bottom, right });
  }
  /** Each sheet's rule names with their areas: runs of rows over the same columns joined, top-left area first. */
  *entries(): Generator<{ sheet: string; name: string; areas: string[] }> {
    for (const { sheet, name, areas } of this.runs.values()) {
      const sorted = [...areas].sort((a, b) => a.left - b.left || a.right - b.right || a.top - b.top);
      const joined: Area[] = [];
      for (const area of sorted) {
        const last = joined[joined.length - 1];
        if (last && last.left === area.left && last.right === area.right && last.bottom + 1 >= area.top) last.bottom = Math.max(last.bottom, area.bottom);
        else joined.push({ ...area });
      }
      joined.sort((a, b) => a.top - b.top || a.left - b.left);
      yield { sheet, name, areas: joined.map(areaText) };
    }
  }
}

/** Splits at a separator outside quotes, brackets and parentheses. */
export function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0, start = 0, quote = '';
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[' || char === '{') depth++;
    else if (char === ')' || char === ']' || char === '}') depth--;
    else if (char === separator && depth === 0) { parts.push(text.slice(start, at)); start = at + 1; }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim());
}
/** Two values of a between test: the format separates them with a comma; some files use a semicolon. */
export function splitPair(text: string): [string, string] | null {
  for (const separator of [',', ';']) { const parts = splitTop(text, separator); if (parts.length === 2 && parts[0] && parts[1]) return [parts[0], parts[1]]; }
  return null;
}
export const ODS_OPERATORS: Record<string, ValidationOperator> = { '=': 'equal', '!=': 'notEqual', '>': 'greater', '<': 'less', '>=': 'greaterOrEqual', '<=': 'lessOrEqual' };
export const ODS_OPERATOR_SIGNS = Object.fromEntries(Object.entries(ODS_OPERATORS).map(([sign, operator]) => [operator, sign])) as Record<ValidationOperator, string>;
const ODS_KINDS: Record<string, SheetValidation['kind']> = { 'whole-number': 'whole', 'decimal-number': 'decimal', date: 'date', time: 'time' };
const ODS_TYPES: Partial<Record<SheetValidation['kind'], string>> = { whole: 'whole-number', decimal: 'decimal-number', date: 'date', time: 'time' };

type RuleTest = Pick<SheetValidation, 'kind' | 'items' | 'source' | 'operator' | 'first' | 'second'>;

/** A table:condition as a rule's test (formulas still in OpenFormula); null for one this model cannot keep. */
function odsTest(condition: string): (Omit<RuleTest, 'first' | 'second' | 'source'> & { first?: string; second?: string; source?: string }) | null {
  // The namespace prefix comes once at the start; files written by hand may repeat it on each part.
  const text = condition.trim().replace(/(^|\s)(?:of|oooc):(?=cell-content|is-true-formula)/g, '$1');
  const extended = (kind: SheetValidation['kind'], rest: string) => {
    const compare = /^cell-content\(\)\s*(<=|>=|!=|<|>|=)\s*([\s\S]+)$/.exec(rest);
    if (compare) return { kind, operator: ODS_OPERATORS[compare[1]], first: compare[2] };
    const between = /^cell-content-is-(not-)?between\(([\s\S]*)\)$/.exec(rest);
    const values = between ? splitPair(between[2]) : null;
    if (between && values) return { kind, operator: (between[1] ? 'notBetween' : 'between') as ValidationOperator, first: values[0], second: values[1] };
    return null;
  };
  const typed = /^cell-content-is-(whole-number|decimal-number|date|time)\(\)\s+and\s+([\s\S]+)$/.exec(text);
  if (typed) return extended(ODS_KINDS[typed[1]], typed[2].trim());
  const list = /^cell-content-is-in-list\(([\s\S]*)\)$/.exec(text);
  if (list) {
    const parts = splitTop(list[1], ';').filter(Boolean);
    const literal = (part: string) => /^"((?:[^"]|"")*)"$/.exec(part)?.[1].replace(/""/g, '"') ?? (NUMBER.test(part) ? part : null);
    const items = parts.map(literal);
    if (parts.length && items.every(item => item !== null)) return { kind: 'list', items: items.filter((item): item is string => !!item?.trim()).map(item => item.trim()) };
    return parts.length === 1 ? { kind: 'list', source: parts[0] } : null;
  }
  const length = /^cell-content-text-length\(\)\s*(<=|>=|!=|<|>|=)\s*([\s\S]+)$/.exec(text);
  if (length) return { kind: 'length', operator: ODS_OPERATORS[length[1]], first: length[2] };
  const lengthBetween = /^cell-content-text-length-is-(not-)?between\(([\s\S]*)\)$/.exec(text);
  const lengthValues = lengthBetween ? splitPair(lengthBetween[2]) : null;
  if (lengthBetween && lengthValues) return { kind: 'length', operator: lengthBetween[1] ? 'notBetween' : 'between', first: lengthValues[0], second: lengthValues[1] };
  const formula = /^is-true-formula\(([\s\S]*)\)$/.exec(text);
  if (formula) return { kind: 'custom', first: formula[1] };
  return null;
}

/** A rule read from an OpenDocument file for the areas that name it; null for a test this model cannot keep.
 * `dateShift` moves date values to the count used here (a file whose dates start elsewhere). */
export function odsRule(text: OdsRuleText, areas: string[], dateShift = 0): SheetValidation | null {
  const test = odsTest(text.condition);
  const first = parseArea(areas[0] ?? '');
  if (!test || !first) return null;
  // Relative references are written for the base cell; here they are written for the first cell of the first area.
  const base = text.base ? parseRangeAddress(text.base.trim()) : null;
  const baseCell = base ? parseAddress(base.start.replace(/\$/g, '')) : null;
  const rows = baseCell ? first.top - baseCell.row : 0, columns = baseCell ? first.left - baseCell.column : 0;
  const formula = (value: string): string | null => {
    const read = fromOpenFormula(value);
    return read === null ? null : moveFormula(read, rows, columns);
  };
  const value = (raw: string | undefined): string | null => {
    const trimmed = raw?.trim();
    if (!trimmed) return null;
    if (NUMBER.test(trimmed)) return String(Number(trimmed) + (test.kind === 'date' ? dateShift : 0));
    return formula(trimmed);
  };
  const rule: SheetValidation = { areas, kind: test.kind };
  if (test.kind === 'list') {
    if (test.items) { if (!test.items.length) return null; rule.items = test.items; }
    else { const source = formula(test.source ?? ''); if (source === null) return null; rule.source = source; }
    if (text.displayList === 'none') rule.arrow = false;
  } else if (test.kind === 'custom') {
    const read = formula(test.first ?? '');
    if (read === null) return null;
    rule.first = read;
  } else {
    const firstValue = value(test.first);
    if (firstValue === null || !test.operator) return null;
    rule.operator = test.operator;
    rule.first = firstValue;
    if (twoValues(test.operator)) { const second = value(test.second); if (second === null) return null; rule.second = second; }
  }
  // Without a shown error message the other suite takes any value: kept and marked here.
  const error = text.error;
  if (!error || error.display === 'false') rule.invalid = 'quiet';
  else if (error.type === 'warning' || error.type === 'information') rule.invalid = error.type;
  if (text.allowEmpty === 'false') rule.blank = false;
  const help = text.help ? message(text.help.title, text.help.paragraphs.join('\n')) : undefined;
  if (help) rule.help = text.help!.display === 'false' ? { ...help, hidden: true } : help;
  const errorMessage = error ? message(error.title, error.paragraphs.join('\n')) : undefined;
  if (errorMessage) rule.error = errorMessage;
  return rule;
}

const odfSheet = (name: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
/** A rule's formula as OpenFormula without its prefix; null when the format cannot say it. */
const odsFormula = (text: string) => (NUMBER.test(text) ? text : toOpenFormula(text)?.replace(/^of:=/, '') ?? null);

/** The condition of a rule in the format's grammar (with its "of:" prefix); null when a value cannot be written. */
export function odsCondition(rule: SheetValidation): string | null {
  if (rule.kind === 'list') {
    if (rule.items) return rule.items.length ? `of:cell-content-is-in-list(${rule.items.map(item => `"${item.replace(/"/g, '""')}"`).join(';')})` : null;
    const source = rule.source !== undefined ? odsFormula(rule.source) : null;
    return source === null ? null : `of:cell-content-is-in-list(${source})`;
  }
  const first = rule.first !== undefined ? odsFormula(rule.first) : null;
  if (first === null) return null;
  if (rule.kind === 'custom') return `of:is-true-formula(${first})`;
  const operator = rule.operator ?? 'between';
  let second: string | null = null;
  if (twoValues(operator)) { second = rule.second !== undefined ? odsFormula(rule.second) : null; if (second === null) return null; }
  const not = operator === 'notBetween' ? 'not-' : '';
  if (rule.kind === 'length') return second !== null ? `of:cell-content-text-length-is-${not}between(${first},${second})` : `of:cell-content-text-length()${ODS_OPERATOR_SIGNS[operator]}${first}`;
  const test = second !== null ? `cell-content-is-${not}between(${first},${second})` : `cell-content()${ODS_OPERATOR_SIGNS[operator]}${first}`;
  return `of:cell-content-is-${ODS_TYPES[rule.kind]}() and ${test}`;
}

/** A rule as a table:content-validation named `name` on the sheet `sheetName`; null when the format cannot hold it. */
export function odsRuleXml(rule: SheetValidation, name: string, sheetName: string): string | null {
  const condition = odsCondition(rule);
  const first = parseArea(rule.areas[0] ?? '');
  if (!condition || !first) return null;
  const attrs = [
    `table:name="${xmlEscapeAttr(name)}"`,
    `table:condition="${xmlEscapeAttr(condition)}"`,
    `table:allow-empty-cell="${rule.blank !== false}"`,
    `table:base-cell-address="${xmlEscapeAttr(`${odfSheet(sheetName)}.${cellAddress(first.top, first.left)}`)}"`,
  ];
  if (rule.kind === 'list') attrs.push(`table:display-list="${rule.arrow === false ? 'none' : 'unsorted'}"`);
  const help = rule.help ? `<table:help-message${rule.help.title ? ` table:title="${xmlEscapeAttr(rule.help.title)}"` : ''} table:display="${!rule.help.hidden}">${paragraphsXml(rule.help.text)}</table:help-message>` : '';
  const type = rule.invalid === 'warning' || rule.invalid === 'information' ? rule.invalid : 'stop';
  const error = `<table:error-message${rule.error?.title ? ` table:title="${xmlEscapeAttr(rule.error.title)}"` : ''} table:display="${rule.invalid !== 'quiet'}" table:message-type="${type}">${rule.error?.text ? paragraphsXml(rule.error.text) : ''}</table:error-message>`;
  return `<table:content-validation ${attrs.join(' ')}>${help}${error}</table:content-validation>`;
}

/** The covered column runs of one row: [left, right, name], sorted, for writing cells with their rule names. */
export type RuleSegment = { left: number; right: number; name: string };
export function ruleSegments(areas: ReadonlyArray<{ area: Area; name: string }>, row: number): RuleSegment[] {
  return areas.filter(item => row >= item.area.top && row <= item.area.bottom).map(item => ({ left: item.area.left, right: item.area.right, name: item.name })).sort((a, b) => a.left - b.left);
}
