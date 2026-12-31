import { displayFormula, fileFormula } from '../formula/print';
import { moveFormula } from '../formula/references';
import {
  areaText, cellAddress, ICON_COUNTS, parseAddress, parseArea,
  type DatePeriod, type FormatTest, type IconSetName, type RulePoint, type RuleStyle, type SheetFormatRule,
} from '../sheetDocument';
import type { Area } from '../sheetGeometry';
import { xmlAttrNs, xmlChild, xmlChildren, xmlEscapeAttr, xmlEscapeText, type XmlElement } from '../xml';
import { ODF } from './odf';
import { fromOpenFormula, parseRangeAddress, toOpenFormula } from './openFormula';
import { BUILT_IN_FORMATS } from './spreadsheetMl';
import { NUMBER, ODS_OPERATORS, ODS_OPERATOR_SIGNS, splitPair, sqrefAreas, XLSX_OPERATOR_NAMES, XLSX_OPERATORS } from './validationRules';

/** Format rules (conditional formatting) in SpreadsheetML files, F-407 C1d-4b-2. Written from the published standard
 * (ECMA-376 Part 1, 18.3.1.10 conditionalFormatting, 18.3.1.10 cfRule, 18.8.14 dxf) and the published extension for
 * newer rules ([MS-XLSX] 2.6: x14 conditional formatting, data bars, icon sets), with no other program's code.
 *
 * A rule's formulas are kept here for the top-left cell of its first area; a file keeps them for the top-left cell of
 * all its areas, so they are moved on the way in and out. Rules are kept in priority order (the file's priority 1
 * first). A data bar is written twice, as files do: the first form for older apps, and the newer form (solid or
 * gradient fill, the automatic ends from zero, the colour of negative bars) in the sheet's extension list. Icon sets the
 * first form does not have, and rules whose formulas read another sheet, are written in the newer form only. */

export const X14 = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main';
const XM = 'http://schemas.microsoft.com/office/excel/2006/main';
/** The extension that holds a rule's link to its newer form. */
const RULE_ID_EXT = '{B025F937-C7B1-47D3-B67F-A62EFF666E3E}';
/** The sheet extension that holds rules in the newer form. */
const SHEET_RULES_EXT = '{78C0D931-6437-407d-A8EE-F0AAD7539E65}';
/** Icon sets only the newer form has. */
const NEWER_SETS = new Set<IconSetName>(['3Stars', '3Triangles', '5Boxes']);
const PERIODS = new Set<DatePeriod>(['yesterday', 'today', 'tomorrow', 'last7Days', 'lastWeek', 'thisWeek', 'nextWeek', 'lastMonth', 'thisMonth', 'nextMonth']);
const DAYS_1904 = 1462;

const on = (value: string | undefined) => value === '1' || value === 'true';
/** A colour element as #rrggbb (theme colours and tints worked out), or undefined for none or automatic. */
export type ColorReader = (element: XmlElement | undefined) => string | undefined;
type Corner = { row: number; column: number };
const cornerOf = (areas: Area[]): Corner => ({ row: Math.min(...areas.map(area => area.top)), column: Math.min(...areas.map(area => area.left)) });
const parsedAreas = (texts: readonly string[]) => texts.flatMap(text => { const area = parseArea(text); return area ? [area] : []; });
/** A text as a formula's string ("" for each "). */
const quoted = (text: string) => `"${text.replace(/"/g, '""')}"`;
/** Whether a formula reads another sheet (a ! outside its strings). */
const readsOtherSheet = (formula: string) => formula.split('"').some((part, index) => index % 2 === 0 && part.includes('!'));

// ---------- the look a rule lays over its cells (a differential format) ----------
/** A differential format (dxf) as a rule's look. `changed` names what is kept differently. */
export function dxfStyle(dxf: XmlElement, color: ColorReader, changed: (what: string) => void): RuleStyle {
  const style: RuleStyle = {};
  const font = xmlChild(dxf, 'font');
  if (font) {
    const flag = (local: string) => { const item = xmlChild(font, local); return item !== undefined && item.attrs.val !== '0' && item.attrs.val !== 'false'; };
    if (flag('b')) style.bold = true;
    if (flag('i')) style.italic = true;
    if (flag('strike')) style.strike = true;
    const underline = xmlChild(font, 'u');
    if (underline && underline.attrs.val !== 'none') style.underline = true;
    const text = color(xmlChild(font, 'color'));
    if (text) style.color = text;
  }
  const numFmt = xmlChild(dxf, 'numFmt');
  const code = numFmt ? numFmt.attrs.formatCode ?? BUILT_IN_FORMATS[Number(numFmt.attrs.numFmtId)] : undefined;
  if (code && code !== 'General') style.numFmt = code;
  const fill = xmlChild(dxf, 'fill');
  const pattern = xmlChild(fill, 'patternFill');
  // A rule's solid fill keeps its colour as the background colour (the other way round from a cell's own fill).
  if (pattern && pattern.attrs.patternType !== 'none') {
    const shown = color(xmlChild(pattern, 'bgColor')) ?? color(xmlChild(pattern, 'fgColor'));
    if (shown) style.fill = shown;
    if (pattern.attrs.patternType && pattern.attrs.patternType !== 'solid') changed('patterned fills show one colour');
  }
  if (xmlChild(fill, 'gradientFill')) changed('gradient fills are left out');
  const border = xmlChild(dxf, 'border');
  if (border) {
    const sides = (['left', 'right', 'top', 'bottom'] as const).map(side => xmlChild(border, side)).filter((side): side is XmlElement => Boolean(side?.attrs.style && side.attrs.style !== 'none'));
    if (sides.length) {
      const colors = sides.map(side => color(xmlChild(side, 'color')) ?? '#000000');
      style.border = colors[0];
      if (sides.length < 4 || colors.some(item => item !== colors[0])) changed('borders on some sides only, or in more than one colour, are drawn all round in one colour');
    }
  }
  return style;
}
const rgb = (color: string) => `rgb="FF${color.slice(1).toUpperCase()}"`;
/** A rule's look as the inside of a differential format (font, number format, fill, border: the format's order). */
export function dxfBody(style: RuleStyle, numFmtId: (code: string) => number): string {
  const font = `${style.bold ? '<b/>' : ''}${style.italic ? '<i/>' : ''}${style.strike ? '<strike/>' : ''}${style.underline ? '<u/>' : ''}${style.color ? `<color ${rgb(style.color)}/>` : ''}`;
  const numFmt = style.numFmt ? `<numFmt numFmtId="${numFmtId(style.numFmt)}" formatCode="${xmlEscapeAttr(style.numFmt)}"/>` : '';
  // The colour goes in both colours of a solid pattern, so every reader shows it whichever one it takes.
  const fill = style.fill ? `<fill><patternFill patternType="solid"><fgColor ${rgb(style.fill)}/><bgColor ${rgb(style.fill)}/></patternFill></fill>` : '';
  const side = (name: string) => `<${name} style="thin"><color ${rgb(style.border!)}/></${name}>`;
  const border = style.border ? `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}</border>` : '';
  return `${font ? `<font>${font}</font>` : ''}${numFmt}${fill}${border}`;
}

// ---------- reading ----------
type Found = { priority: number; order: number; element: XmlElement; areas: string[]; newer: boolean; id?: string };
export type XlsxRulesRead = { rules: SheetFormatRule[]; unread: number; left: string[]; changed: string[] };

/** Gathers a sheet's conditional formatting as the reader meets it, both forms, and gives the rules at the end. */
export class XlsxFormatRules {
  private readonly found: Found[] = [];
  private readonly newer: Found[] = [];
  private order = 0;
  private pivots = 0;
  private readonly left = new Set<string>();
  private readonly changed = new Set<string>();
  constructor(private readonly context: { dxf(index: number, changed: (what: string) => void): RuleStyle | undefined; color: ColorReader }) {}

  /** A conditionalFormatting element (either form) with everything inside it. */
  add(group: XmlElement) {
    const newer = group.ns === X14;
    const rules = xmlChildren(group, 'cfRule');
    if (on(group.attrs.pivot)) { this.pivots += rules.length; return; }
    const areas = sqrefAreas(newer ? xmlChild(group, 'sqref')?.text ?? '' : group.attrs.sqref ?? '');
    for (const element of rules) {
      const priority = Number(element.attrs.priority);
      const item: Found = { priority: Number.isFinite(priority) ? priority : Infinity, order: this.order++, element, areas, newer };
      if (newer) { item.id = element.attrs.id?.toUpperCase(); this.newer.push(item); }
      else {
        const link = xmlChildren(xmlChild(element, 'extLst'), 'ext').flatMap(ext => xmlChildren(ext, 'id'))[0]?.text.trim().toUpperCase();
        if (link) item.id = link;
        this.found.push(item);
      }
    }
  }

  /** The rules read, first rule first. `datesAt` says whether a cell shows dates (a 1904 file's dates move to 1900). */
  finish(options: { date1904: boolean; datesAt(row: number, column: number): boolean }): XlsxRulesRead {
    const linked = new Set(this.found.flatMap(item => (item.id ? [item.id] : [])));
    const extra = new Map<string, XmlElement>();
    const all = [...this.found];
    for (const item of this.newer) {
      if (item.id && linked.has(item.id)) extra.set(item.id, item.element);
      else all.push(item);
    }
    all.sort((a, b) => a.priority - b.priority || a.order - b.order);
    const rules: SheetFormatRule[] = [];
    let unread = this.pivots;
    if (this.pivots) this.left.add('formats of pivot tables');
    for (const item of all) {
      const rule = this.rule(item, item.id ? extra.get(item.id) : undefined, options);
      if (rule) rules.push(rule); else unread++;
    }
    return { rules, unread, left: [...this.left], changed: [...this.changed] };
  }

  private rule(item: Found, newerForm: XmlElement | undefined, options: { date1904: boolean; datesAt(row: number, column: number): boolean }): SheetFormatRule | null {
    const { element, newer } = item;
    const areas = item.areas;
    const corners = parsedAreas(areas);
    if (!corners.length) { this.left.add('rules without cells'); return null; }
    const anchor = { row: corners[0].top, column: corners[0].left }, base = cornerOf(corners);
    const changed = (what: string) => this.changed.add(what);
    // From the file's form for its top-left cell to ours for the first area's top-left cell.
    const formula = (text: string) => moveFormula(displayFormula(text.trim()), anchor.row - base.row, anchor.column - base.column);
    const formulas = xmlChildren(element, newer ? 'f' : 'formula').map(item => item.text.trim()).filter(Boolean);
    const a = element.attrs;
    const style = (): RuleStyle => {
      if (newer) { const dxf = xmlChild(element, 'dxf'); return dxf ? dxfStyle(dxf, this.context.color, changed) : {}; }
      return a.dxfId !== undefined ? this.context.dxf(Number(a.dxfId), changed) ?? {} : {};
    };
    const cells = (test: FormatTest): SheetFormatRule => ({ areas, kind: 'cells', test, style: style(), ...(on(a.stopIfTrue) ? { stop: true as const } : {}) });
    const formulaTest = () => (formulas[0] ? cells({ kind: 'formula', formula: formula(formulas[0]) }) : (this.left.add('rules without the formula they need'), null));
    const text = a.text;
    switch (a.type) {
      case 'cellIs': {
        const operator = XLSX_OPERATORS[a.operator ?? ''];
        const two = operator === 'between' || operator === 'notBetween';
        if (!operator || !formulas[0] || (two && !formulas[1])) { this.left.add('value tests without their values'); return null; }
        // A 1904 file's dates move to the 1900 count, as its cells did.
        const value = (text: string) => { const moved = formula(text); return options.date1904 && NUMBER.test(moved) && options.datesAt(anchor.row, anchor.column) ? String(Number(moved) + DAYS_1904) : moved; };
        return cells({ kind: 'value', operator, first: value(formulas[0]), ...(two ? { second: value(formulas[1]) } : {}) });
      }
      case 'expression': {
        // Our own "text is" rule, as this writer writes it.
        const own = /^LOWER\(([A-Z]{1,3}\d+)\)=LOWER\("((?:[^"]|"")*)"\)$/.exec(formulas[0] ?? '');
        if (own && own[1] === cellAddress(base.row, base.column)) return cells({ kind: 'text', operator: 'is', text: own[2].replace(/""/g, '"') });
        return formulaTest();
      }
      case 'containsText': return text !== undefined ? cells({ kind: 'text', operator: 'contains', text }) : formulaTest();
      case 'notContainsText': return text !== undefined ? cells({ kind: 'text', operator: 'notContains', text }) : formulaTest();
      case 'beginsWith': return text !== undefined ? cells({ kind: 'text', operator: 'startsWith', text }) : formulaTest();
      case 'endsWith': return text !== undefined ? cells({ kind: 'text', operator: 'endsWith', text }) : formulaTest();
      case 'timePeriod': return PERIODS.has(a.timePeriod as DatePeriod) ? cells({ kind: 'date', period: a.timePeriod as DatePeriod }) : formulaTest();
      case 'containsBlanks': return cells({ kind: 'empty' });
      case 'notContainsBlanks': return cells({ kind: 'notEmpty' });
      case 'containsErrors': return cells({ kind: 'error' });
      case 'notContainsErrors': return cells({ kind: 'notError' });
      case 'duplicateValues': return cells({ kind: 'duplicate' });
      case 'uniqueValues': return cells({ kind: 'unique' });
      case 'top10': {
        const percent = on(a.percent), rank = Math.round(Number(a.rank ?? 10));
        if (!(rank >= 1)) { this.left.add('top and bottom rules without a count'); return null; }
        if (rank > (percent ? 100 : 1000)) changed('top and bottom counts above 1,000 (or 100 %) are kept at the most');
        return cells({ kind: on(a.bottom) ? 'bottom' : 'top', count: Math.min(rank, percent ? 100 : 1000), ...(percent ? { percent: true as const } : {}) });
      }
      case 'aboveAverage': {
        const deviations = Math.round(Number(a.stdDev ?? 0));
        if (deviations > 3) changed('more than 3 standard deviations from the average is kept as 3');
        const below = a.aboveAverage === '0' || a.aboveAverage === 'false';
        return cells({ kind: below ? 'below' : 'above', ...(on(a.equalAverage) ? { equal: true as const } : {}), ...(deviations >= 1 ? { deviations: Math.min(3, deviations) } : {}) });
      }
      case 'colorScale': {
        const scale = xmlChild(element, 'colorScale');
        const points = xmlChildren(scale, 'cfvo').map(cfvo => this.point(cfvo, newer, false, formula));
        const colors = xmlChildren(scale, 'color').map(item => this.context.color(item));
        if ((points.length !== 2 && points.length !== 3) || colors.length !== points.length || points.some(point => !point) || colors.some(color => !color)) { this.left.add('colour scales without two or three points and colours'); return null; }
        return { areas, kind: 'scale', points: points.map((point, index) => ({ ...point!, color: colors[index]! })) };
      }
      case 'dataBar': return this.bar(areas, newer ? undefined : xmlChild(element, 'dataBar'), newer ? xmlChild(element, 'dataBar') : xmlChild(newerForm, 'dataBar'), formula);
      case 'iconSet': {
        const set = xmlChild(element, 'iconSet');
        const name = (set?.attrs.iconSet ?? '3TrafficLights1') as IconSetName;
        const cfvos = xmlChildren(set, 'cfvo');
        if (!ICON_COUNTS[name] || cfvos.length !== ICON_COUNTS[name]) { this.left.add('icon sets this app does not have'); return null; }
        if (on(set?.attrs.custom)) changed('icons chosen one by one show as their set’s own icons');
        const steps = cfvos.slice(1).map(cfvo => { const point = this.point(cfvo, newer, false, formula); return point ? { ...point, ...(cfvo.attrs.gte === '0' || cfvo.attrs.gte === 'false' ? { over: true as const } : {}) } : null; });
        if (steps.some(step => !step)) { this.left.add('icon sets with steps this app cannot read'); return null; }
        return { areas, kind: 'icons', set: name, steps: steps as Array<RulePoint & { over?: true }>, ...(on(set?.attrs.reverse) ? { reverse: true as const } : {}), ...(set?.attrs.showValue === '0' || set?.attrs.showValue === 'false' ? { iconOnly: true as const } : {}) };
      }
      default: this.left.add('rule kinds this app does not have'); return null;
    }
  }

  /** A point of a scale, bar or icon set. A bar's ends follow the newer form: "automatic" ends start from zero, as here;
   * the lowest and highest values themselves are kept as 0 and 100 percent of the way. */
  private point(cfvo: XmlElement, newer: boolean, bar: boolean, formula: (text: string) => string): RulePoint | null {
    const raw = (newer ? xmlChild(cfvo, 'f')?.text : cfvo.attrs.val)?.trim();
    switch (cfvo.attrs.type) {
      case 'min': return bar ? { type: 'percent', value: '0' } : { type: 'min' };
      case 'max': return bar ? { type: 'percent', value: '100' } : { type: 'max' };
      case 'autoMin': return { type: 'min' };
      case 'autoMax': return { type: 'max' };
      case 'num': return raw ? { type: 'number', value: formula(raw) } : null;
      case 'percent': return raw ? { type: 'percent', value: formula(raw) } : null;
      case 'percentile': return raw ? { type: 'percentile', value: formula(raw) } : null;
      case 'formula': return raw ? { type: 'formula', value: formula(raw) } : null;
      default: return null;
    }
  }

  /** A data bar from its first form, its newer form, or both. */
  private bar(areas: string[], first: XmlElement | undefined, newerBar: XmlElement | undefined, formula: (text: string) => string): SheetFormatRule | null {
    const fromNewer = Boolean(newerBar);
    const source = newerBar ?? first;
    const ends = xmlChildren(source, 'cfvo').map(cfvo => this.point(cfvo, fromNewer, true, formula));
    const color = this.context.color(xmlChild(newerBar, 'fillColor')) ?? this.context.color(xmlChild(first, 'color'));
    if (ends.length !== 2 || !ends[0] || !ends[1] || !color) { this.left.add('data bars without two ends and a colour'); return null; }
    const changed = (what: string) => this.changed.add(what);
    const length = (name: string, fallback: number) => { const value = Number(source?.attrs[name] ?? fallback); return Number.isFinite(value) ? value : fallback; };
    if (length('minLength', 10) !== 0 || length('maxLength', 90) !== 100) changed('data bars are drawn from an empty cell to a full one');
    const gradient = fromNewer ? !(newerBar!.attrs.gradient === '0' || newerBar!.attrs.gradient === 'false') : true;
    const negative = fromNewer ? (on(newerBar!.attrs.negativeBarColorSameAsPositive) ? color : this.context.color(xmlChild(newerBar, 'negativeFillColor'))) : undefined;
    if (fromNewer && (newerBar!.attrs.axisPosition === 'middle' || newerBar!.attrs.axisPosition === 'none')) changed('a bar axis set to the middle or none is placed by the values');
    if (fromNewer && newerBar!.attrs.direction === 'rightToLeft') changed('bars that grow from the right grow from the left');
    const barOnly = first?.attrs.showValue === '0' || first?.attrs.showValue === 'false' || newerBar?.attrs.showValue === '0';
    return { areas, kind: 'bar', min: ends[0], max: ends[1], color, ...(gradient ? { gradient: true as const } : {}), ...(barOnly ? { barOnly: true as const } : {}), ...(negative && negative !== '#ff0000' ? { negative } : {}) };
  }
}

// ---------- writing ----------
/** The formulas Excel keeps for each period, for the cell given. */
const PERIOD_FORMULAS: Record<DatePeriod, (cell: string) => string> = {
  today: cell => `FLOOR(${cell},1)=TODAY()`,
  yesterday: cell => `FLOOR(${cell},1)=TODAY()-1`,
  tomorrow: cell => `FLOOR(${cell},1)=TODAY()+1`,
  last7Days: cell => `AND(TODAY()-FLOOR(${cell},1)<=6,FLOOR(${cell},1)<=TODAY())`,
  lastWeek: cell => `AND(TODAY()-ROUNDDOWN(${cell},0)>=(WEEKDAY(TODAY())),TODAY()-ROUNDDOWN(${cell},0)<(WEEKDAY(TODAY())+7))`,
  thisWeek: cell => `AND(TODAY()-ROUNDDOWN(${cell},0)<=WEEKDAY(TODAY())-1,ROUNDDOWN(${cell},0)-TODAY()<=7-WEEKDAY(TODAY()))`,
  nextWeek: cell => `AND(ROUNDDOWN(${cell},0)-TODAY()>(7-WEEKDAY(TODAY())),ROUNDDOWN(${cell},0)-TODAY()<(15-WEEKDAY(TODAY())))`,
  lastMonth: cell => `AND(MONTH(${cell})=MONTH(EDATE(TODAY(),0-1)),YEAR(${cell})=YEAR(EDATE(TODAY(),0-1)))`,
  thisMonth: cell => `AND(MONTH(${cell})=MONTH(TODAY()),YEAR(${cell})=YEAR(TODAY()))`,
  nextMonth: cell => `AND(MONTH(${cell})=MONTH(EDATE(TODAY(),0+1)),YEAR(${cell})=YEAR(EDATE(TODAY(),0+1)))`,
};
/** A sheet's rules as the file keeps them: conditionalFormatting elements (after merged cells, before data
 * validation), and the rules' newer form for the sheet's extension list ('' for none). */
export type XlsxRulesWritten = { xml: string; newer: string; count: number; valueTests: number };
/** A rule's ID linking its two forms; fixed by the sheet and the rule, so the same document writes the same file. */
const ruleId = (sheetIndex: number, index: number) => `{4745${(sheetIndex % 65536).toString(16).toUpperCase().padStart(4, '0')}-0C1D-4B00-8000-${index.toString(16).toUpperCase().padStart(12, '0')}}`;

export function xlsxFormatRulesXml(rules: readonly SheetFormatRule[] | undefined, sheetIndex: number,
  out: { dxf(style: RuleStyle): number; dxfInline(style: RuleStyle): string; left(what: string): void }): XlsxRulesWritten {
  const main: string[] = [], newer: string[] = [];
  let count = 0, valueTests = 0;
  (rules ?? []).forEach((rule, index) => {
    const areas = parsedAreas(rule.areas);
    if (!areas.length) return;
    const anchor = { row: areas[0].top, column: areas[0].left }, base = cornerOf(areas);
    const sqref = rule.areas.join(' ');
    const cell = cellAddress(base.row, base.column);
    const priority = index + 1;
    // From our form for the first area's top-left cell to the file's for the top-left cell of all the areas.
    let offSheet = false;
    const formula = (text: string) => {
      const moved = moveFormula(text, base.row - anchor.row, base.column - anchor.column);
      if (moved.includes('#REF!') && !text.includes('#REF!')) offSheet = true;
      return NUMBER.test(moved) ? moved : fileFormula(moved) ?? moved;
    };
    const id = ruleId(sheetIndex, index);
    const point = (item: RulePoint, form: 'first' | 'newer', bar = false) => {
      const types: Record<RulePoint['type'], string> = { min: form === 'newer' && bar ? 'autoMin' : 'min', max: form === 'newer' && bar ? 'autoMax' : 'max', number: 'num', percent: 'percent', percentile: 'percentile', formula: 'formula' };
      const over = (item as { over?: true }).over ? ' gte="0"' : '';
      if (item.value === undefined) return form === 'newer' ? `<x14:cfvo type="${types[item.type]}"${over}/>` : `<cfvo type="${types[item.type]}"${over}/>`;
      const value = formula(item.value);
      return form === 'newer' ? `<x14:cfvo type="${types[item.type]}"${over}><xm:f>${xmlEscapeText(value)}</xm:f></x14:cfvo>` : `<cfvo type="${types[item.type]}" val="${xmlEscapeAttr(value)}"${over}/>`;
    };
    const newerGroup = (body: string) => `<x14:conditionalFormatting xmlns:xm="${XM}">${body}<xm:sqref>${sqref}</xm:sqref></x14:conditionalFormatting>`;
    let first = '', second = '';
    if (rule.kind === 'cells') {
      const test = rule.test;
      let type = '', attrs = '', formulas: string[] = [];
      switch (test.kind) {
        case 'value': {
          type = 'cellIs'; attrs = ` operator="${XLSX_OPERATOR_NAMES[test.operator]}"`; valueTests++;
          formulas = [formula(test.first), ...((test.operator === 'between' || test.operator === 'notBetween') && test.second !== undefined ? [formula(test.second)] : [])];
          break;
        }
        case 'text': {
          const words = quoted(test.text);
          const text = ` text="${xmlEscapeAttr(test.text)}"`;
          if (test.operator === 'contains') { type = 'containsText'; attrs = ` operator="containsText"${text}`; formulas = [`NOT(ISERROR(SEARCH(${words},${cell})))`]; }
          else if (test.operator === 'notContains') { type = 'notContainsText'; attrs = ` operator="notContains"${text}`; formulas = [`ISERROR(SEARCH(${words},${cell}))`]; }
          else if (test.operator === 'startsWith') { type = 'beginsWith'; attrs = ` operator="beginsWith"${text}`; formulas = [`LEFT(${cell},LEN(${words}))=${words}`]; }
          else if (test.operator === 'endsWith') { type = 'endsWith'; attrs = ` operator="endsWith"${text}`; formulas = [`RIGHT(${cell},LEN(${words}))=${words}`]; }
          else { type = 'expression'; formulas = [`LOWER(${cell})=LOWER(${words})`]; }
          break;
        }
        case 'date': type = 'timePeriod'; attrs = ` timePeriod="${test.period}"`; formulas = [PERIOD_FORMULAS[test.period](cell)]; break;
        case 'empty': type = 'containsBlanks'; formulas = [`LEN(TRIM(${cell}))=0`]; break;
        case 'notEmpty': type = 'notContainsBlanks'; formulas = [`LEN(TRIM(${cell}))>0`]; break;
        case 'error': type = 'containsErrors'; formulas = [`ISERROR(${cell})`]; break;
        case 'notError': type = 'notContainsErrors'; formulas = [`NOT(ISERROR(${cell}))`]; break;
        case 'duplicate': type = 'duplicateValues'; break;
        case 'unique': type = 'uniqueValues'; break;
        case 'top': case 'bottom': type = 'top10'; attrs = `${test.percent ? ' percent="1"' : ''}${test.kind === 'bottom' ? ' bottom="1"' : ''} rank="${test.count}"`; break;
        case 'above': case 'below': type = 'aboveAverage'; attrs = `${test.kind === 'below' ? ' aboveAverage="0"' : ''}${test.equal ? ' equalAverage="1"' : ''}${test.deviations ? ` stdDev="${test.deviations}"` : ''}`; break;
        case 'formula': type = 'expression'; formulas = [formula(test.formula)]; break;
      }
      const stop = rule.stop ? ' stopIfTrue="1"' : '';
      // Formulas that read another sheet go in the newer form only (the first form cannot hold them).
      if ((test.kind === 'value' || test.kind === 'formula') && formulas.some(readsOtherSheet)) {
        second = newerGroup(`<x14:cfRule type="${type}" priority="${priority}"${stop}${attrs} id="${id}">${formulas.map(item => `<xm:f>${xmlEscapeText(item)}</xm:f>`).join('')}<x14:dxf>${out.dxfInline(rule.style)}</x14:dxf></x14:cfRule>`);
      } else first = `<cfRule type="${type}" dxfId="${out.dxf(rule.style)}" priority="${priority}"${stop}${attrs}>${formulas.map(item => `<formula>${xmlEscapeText(item)}</formula>`).join('')}</cfRule>`;
    } else if (rule.kind === 'scale') {
      first = `<cfRule type="colorScale" priority="${priority}"><colorScale>${rule.points.map(item => point(item, 'first')).join('')}${rule.points.map(item => `<color ${rgb(item.color)}/>`).join('')}</colorScale></cfRule>`;
    } else if (rule.kind === 'bar') {
      const link = `<extLst><ext uri="${RULE_ID_EXT}" xmlns:x14="${X14}"><x14:id>${id}</x14:id></ext></extLst>`;
      first = `<cfRule type="dataBar" priority="${priority}"><dataBar${rule.barOnly ? ' showValue="0"' : ''}>${point(rule.min, 'first')}${point(rule.max, 'first')}<color ${rgb(rule.color)}/></dataBar>${link}</cfRule>`;
      second = newerGroup(`<x14:cfRule type="dataBar" id="${id}"><x14:dataBar minLength="0" maxLength="100"${rule.gradient ? '' : ' gradient="0"'} negativeBarColorSameAsPositive="0" axisPosition="automatic">${point(rule.min, 'newer', true)}${point(rule.max, 'newer', true)}<x14:negativeFillColor ${rgb(rule.negative ?? '#ff0000')}/><x14:axisColor rgb="FF000000"/></x14:dataBar></x14:cfRule>`);
    } else {
      const lowest: RulePoint = { type: 'percent', value: '0' };
      const look = `${rule.iconOnly ? ' showValue="0"' : ''}${rule.reverse ? ' reverse="1"' : ''}`;
      if (NEWER_SETS.has(rule.set)) second = newerGroup(`<x14:cfRule type="iconSet" priority="${priority}" id="${id}"><x14:iconSet iconSet="${rule.set}"${look}>${[lowest, ...rule.steps].map(item => point(item, 'newer')).join('')}</x14:iconSet></x14:cfRule>`);
      else first = `<cfRule type="iconSet" priority="${priority}"><iconSet iconSet="${rule.set}"${look}>${[lowest, ...rule.steps].map(item => point(item, 'first')).join('')}</iconSet></cfRule>`;
    }
    if (offSheet) { out.left('rules whose formulas would point off the sheet from the top-left cell of all their cells'); if (rule.kind === 'cells' && rule.test.kind === 'value') valueTests--; return; }
    if (first) main.push(`<conditionalFormatting sqref="${sqref}">${first}</conditionalFormatting>`);
    if (second) newer.push(second);
    count++;
  });
  return {
    xml: main.join(''),
    newer: newer.length ? `<ext uri="${SHEET_RULES_EXT}" xmlns:x14="${X14}"><x14:conditionalFormattings>${newer.join('')}</x14:conditionalFormattings></ext>` : '',
    count, valueTests,
  };
}

// --- OpenDocument (.ods) conditional formatting: standard ODF 1.3 style:map + LibreOffice calcext:conditional-formats ---

const CALCEXT_DATE_PERIODS: Record<string, DatePeriod> = {
  today: 'today', yesterday: 'yesterday', tomorrow: 'tomorrow',
  'last-7-days': 'last7Days', last7Days: 'last7Days',
  'last-week': 'lastWeek', lastWeek: 'lastWeek', 'this-week': 'thisWeek', thisWeek: 'thisWeek', 'next-week': 'nextWeek', nextWeek: 'nextWeek',
  'last-month': 'lastMonth', lastMonth: 'lastMonth', 'this-month': 'thisMonth', thisMonth: 'thisMonth', 'next-month': 'nextMonth', nextMonth: 'nextMonth',
};

const CALCEXT_POINT_TYPES: Record<string, RulePoint['type']> = {
  minimum: 'min', 'auto-minimum': 'min',
  maximum: 'max', 'auto-maximum': 'max',
  number: 'number', percent: 'percent', percentile: 'percentile', formula: 'formula',
};

function odfQuoteSheet(name: string): string {
  return /^[A-Za-z0-9_]+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

function odsCellAddress(sheetName: string, row: number, column: number): string {
  return `${odfQuoteSheet(sheetName)}.${cellAddress(row, column)}`;
}

function odsAreaAddress(sheetName: string, area: Area): string {
  const prefix = odfQuoteSheet(sheetName);
  const start = `${prefix}.${cellAddress(area.top, area.left)}`;
  return area.top === area.bottom && area.left === area.right ? start : `${start}:${prefix}.${cellAddress(area.bottom, area.right)}`;
}

/** Splits space-separated ODF range addresses without breaking sheet names quoted with single quotes. */
function splitOdfRanges(text: string): string[] {
  const parts: string[] = [];
  let start = 0, quoted = false;
  for (let at = 0; at < text.length; at++) {
    const ch = text[at];
    if (ch === "'") {
      if (quoted && text[at + 1] === "'") { at++; continue; }
      quoted = !quoted;
    } else if (!quoted && /\s/.test(ch)) {
      if (at > start) parts.push(text.slice(start, at));
      start = at + 1;
    }
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts;
}

function parseOdsArea(token: string): Area | null {
  const parsed = parseRangeAddress(token);
  if (!parsed) return null;
  const ref = `${parsed.start.replace(/\$/g, '')}${parsed.end ? `:${parsed.end.replace(/\$/g, '')}` : ''}`;
  return parseArea(ref);
}

function parseOdsBaseCell(raw: string | undefined, fallback: { row: number; column: number }): { row: number; column: number } {
  if (!raw?.trim()) return fallback;
  const parsed = parseOdsArea(raw.trim());
  if (parsed) return { row: parsed.top, column: parsed.left };
  const stripped = raw.trim().replace(/^.*?\./, '').replace(/\$/g, '');
  return parseAddress(stripped) ?? fallback;
}

function odsColorHex(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
  if (/^#[0-9a-fA-F]{8}$/.test(value)) return `#${value.slice(3).toLowerCase()}`;
  return null;
}

function fixedCell(row: number, column: number): string {
  return `$${cellAddress(row, column).replace(/(\d+)$/, '$$$1')}`;
}

function fixedAreasFormula(areas: Area[]): string {
  return areas.map(area => {
    const start = fixedCell(area.top, area.left);
    const end = fixedCell(area.bottom, area.right);
    return start === end ? start : `${start}:${end}`;
  }).join(',');
}

function decodeOdsFormula(openExpr: string, shiftRow: number, shiftCol: number): string | null {
  const translated = fromOpenFormula(openExpr.trim());
  if (translated === null) return null;
  return shiftRow || shiftCol ? moveFormula(translated, shiftRow, shiftCol) : translated;
}

function encodeOdsFormula(displayExpr: string): string | null {
  const open = toOpenFormula(displayExpr.trim());
  return open ? open.replace(/^of:=/, '') : null;
}

function shiftDateOperand(expr: string, dateShift: number, isDate: boolean): string {
  if (!dateShift || !isDate || !NUMBER.test(expr)) return expr;
  return String(Number(expr) + dateShift);
}

/** Recognizes formulas we emit for rule kinds that ODF calcext / style:map encode via formula-is / is-true-formula. */
function classifyOdsFormula(formula: string, areas: Area[]): FormatTest {
  const anchor = cellAddress(areas[0].top, areas[0].left);
  const normalize = (expr: string) => {
    const open = toOpenFormula(expr);
    return (open ? fromOpenFormula(open) ?? expr : expr).replace(/\s+/g, '');
  };
  const clean = normalize(formula);
  if (clean === `LEN(TRIM(${anchor}))=0`) return { kind: 'empty' };
  if (clean === `LEN(TRIM(${anchor}))>0`) return { kind: 'notEmpty' };
  const exactText = new RegExp(`^LOWER\\(${anchor}\\)=LOWER\\("((?:[^"]|"")*)"\\)$`).exec(formula.trim());
  if (exactText) return { kind: 'text', operator: 'is', text: exactText[1].replace(/""/g, '"') };
  for (const [period, build] of Object.entries(PERIOD_FORMULAS) as [DatePeriod, (cell: string) => string][]) {
    if (clean === normalize(build(anchor))) return { kind: 'date', period };
  }
  const fixed = fixedAreasFormula(areas);
  const stdDev = new RegExp(`^${anchor}(>=|>|<=|<)AVERAGE\\(([^)]+)\\)([+-])([123])\\*STDEV\\(([^)]+)\\)$`).exec(clean);
  if (stdDev && stdDev[2] === fixed && stdDev[5] === fixed) {
    const above = stdDev[1].startsWith('>');
    const signMatches = (above && stdDev[3] === '+') || (!above && stdDev[3] === '-');
    if (signMatches) {
      return {
        kind: above ? 'above' : 'below',
        ...(stdDev[1].endsWith('=') ? { equal: true as const } : {}),
        deviations: Number(stdDev[4]) as 1 | 2 | 3,
      };
    }
  }
  return { kind: 'formula', formula };
}

function decodeOdsTextLiteral(raw: string): string {
  const trimmed = raw.trim();
  const quoted = /^"((?:[^"]|"")*)"$/.exec(trimmed);
  return quoted ? quoted[1].replace(/""/g, '"') : trimmed;
}

/** Parses one LibreOffice calcext:condition value into a FormatTest. */
function parseCalcextCondition(rawValue: string, areas: Area[], shiftRow: number, shiftCol: number, dateShift: number, isDate: boolean): FormatTest | null {
  const value = rawValue.trim();
  if (!value) return null;
  if (value === 'duplicate') return { kind: 'duplicate' };
  if (value === 'unique') return { kind: 'unique' };
  // LibreOffice writes and reads is-error / is-no-error; files saved here before 10 Dec 2026 say contains-(no-)error.
  if (value === 'is-error' || value === 'contains-error') return { kind: 'error' };
  if (value === 'is-no-error' || value === 'contains-no-error') return { kind: 'notError' };
  if (value === 'above-average') return { kind: 'above' };
  if (value === 'below-average') return { kind: 'below' };
  if (value === 'above-equal-average') return { kind: 'above', equal: true };
  if (value === 'below-equal-average') return { kind: 'below', equal: true };

  const rank = /^(top|bottom)-(elements|percent)\(([\s\S]+)\)$/.exec(value);
  if (rank) {
    const count = Math.max(1, Math.min(1000, Math.round(Number(rank[3].trim())) || 10));
    return { kind: rank[1] as 'top' | 'bottom', count, ...(rank[2] === 'percent' ? { percent: true as const } : {}) };
  }

  const textFn = /^(contains-text|not-contains-text|begins-with|ends-with)\(([\s\S]*)\)$/.exec(value);
  if (textFn) {
    const opMap = { 'contains-text': 'contains', 'not-contains-text': 'notContains', 'begins-with': 'startsWith', 'ends-with': 'endsWith' } as const;
    return { kind: 'text', operator: opMap[textFn[1] as keyof typeof opMap], text: decodeOdsTextLiteral(textFn[2]) };
  }

  const formulaIs = /^(?:formula-is|is-true-formula)\(([\s\S]+)\)$/.exec(value);
  if (formulaIs) {
    const decoded = decodeOdsFormula(formulaIs[1], shiftRow, shiftCol);
    return decoded === null ? null : classifyOdsFormula(decoded, areas);
  }

  const between = /^(not-)?between\(([\s\S]+)\)$/.exec(value);
  if (between) {
    const pair = splitPair(between[2]);
    if (!pair) return null;
    const first = decodeOdsFormula(pair[0], shiftRow, shiftCol);
    const second = decodeOdsFormula(pair[1], shiftRow, shiftCol);
    if (first === null || second === null) return null;
    return {
      kind: 'value',
      operator: between[1] ? 'notBetween' : 'between',
      first: shiftDateOperand(first, dateShift, isDate),
      second: shiftDateOperand(second, dateShift, isDate),
    };
  }

  const compare = /^(<=|>=|!=|<>|<|>|=)([\s\S]+)$/.exec(value);
  if (compare) {
    const op = compare[1] === '<>' ? 'notEqual' : ODS_OPERATORS[compare[1]];
    const first = decodeOdsFormula(compare[2], shiftRow, shiftCol);
    if (first === null) return null;
    return { kind: 'value', operator: op, first: shiftDateOperand(first, dateShift, isDate) };
  }

  return null;
}

/** Parses one standard ODF 1.3 style:map style:condition expression into a FormatTest. */
function parseStyleMapCondition(rawCondition: string, areas: Area[], shiftRow: number, shiftCol: number, dateShift: number, isDate: boolean): FormatTest | null {
  const value = rawCondition.trim().replace(/^(?:of|oooc):/, '').trim();
  if (!value) return null;
  const formulaIs = /^is-true-formula\(([\s\S]+)\)$/.exec(value);
  if (formulaIs) {
    const decoded = decodeOdsFormula(formulaIs[1], shiftRow, shiftCol);
    return decoded === null ? null : classifyOdsFormula(decoded, areas);
  }
  const between = /^cell-content-is-(not-)?between\(([\s\S]+)\)$/.exec(value);
  if (between) {
    const pair = splitPair(between[2]);
    if (!pair) return null;
    const first = decodeOdsFormula(pair[0], shiftRow, shiftCol);
    const second = decodeOdsFormula(pair[1], shiftRow, shiftCol);
    if (first === null || second === null) return null;
    return {
      kind: 'value',
      operator: between[1] ? 'notBetween' : 'between',
      first: shiftDateOperand(first, dateShift, isDate),
      second: shiftDateOperand(second, dateShift, isDate),
    };
  }
  const compare = /^cell-content\(\)\s*(<=|>=|!=|<>|<|>|=)\s*([\s\S]+)$/.exec(value);
  if (compare) {
    const op = compare[1] === '<>' ? 'notEqual' : ODS_OPERATORS[compare[1]];
    const first = decodeOdsFormula(compare[2], shiftRow, shiftCol);
    if (first === null) return null;
    return { kind: 'value', operator: op, first: shiftDateOperand(first, dateShift, isDate) };
  }
  return null;
}

function readOdsRulePoint(entry: XmlElement, bar: boolean, shiftRow: number, shiftCol: number): RulePoint | null {
  const rawType = xmlAttrNs(entry, ODF.calcext, 'type');
  if (!rawType) return null;
  if (bar && rawType === 'minimum') return { type: 'percent', value: '0' };
  if (bar && rawType === 'maximum') return { type: 'percent', value: '100' };
  const type = CALCEXT_POINT_TYPES[rawType];
  if (!type) return null;
  const rawValue = xmlAttrNs(entry, ODF.calcext, 'value')?.trim() ?? '';
  if (type === 'min' || type === 'max') return { type };
  if (type === 'formula') {
    const decoded = rawValue ? decodeOdsFormula(rawValue, shiftRow, shiftCol) : '';
    if (decoded === null) return null;
    return { type: 'formula', value: decoded };
  }
  return { type, value: rawValue || '0' };
}

export interface OdsStyleMapEntry {
  condition: string;
  applyStyleName: string;
  baseCellAddress?: string;
}

export interface OdsReadRuleResult {
  rules: SheetFormatRule[];
  changed: string[];
  left: string[];
}

/** Reads `<calcext:conditional-formats>` from one sheet in an .ods file. */
export function readOdsConditionalFormats(
  root: XmlElement,
  styleFor: (name: string) => RuleStyle | null,
  dateShift: number,
  datesAt: (areas: string[]) => boolean = () => false,
): OdsReadRuleResult {
  const rules: SheetFormatRule[] = [];
  const changed = new Set<string>();
  const left = new Set<string>();

  for (const group of xmlChildren(root, 'conditional-format')) {
    const targetRaw = xmlAttrNs(group, ODF.calcext, 'target-range-address');
    if (!targetRaw) continue;
    const parsedAreas = splitOdfRanges(targetRaw)
      .map(parseOdsArea)
      .filter((area): area is Area => !!area);
    if (!parsedAreas.length) continue;
    const areas = parsedAreas.map(area => areaText(area));
    const anchor = { row: parsedAreas[0].top, column: parsedAreas[0].left };
    const isDate = datesAt(areas);

    for (const child of group.children) {
      if (child.ns && child.ns !== ODF.calcext) continue;
      if (child.local === 'condition') {
        const styleName = xmlAttrNs(child, ODF.calcext, 'apply-style-name');
        const rawValue = xmlAttrNs(child, ODF.calcext, 'value');
        const base = parseOdsBaseCell(xmlAttrNs(child, ODF.calcext, 'base-cell-address'), anchor);
        if (!styleName || !rawValue) { left.add('conditional formatting rules with missing condition or style'); continue; }
        const style = styleFor(styleName);
        if (!style) { left.add('conditional formatting rules whose style was missing'); continue; }
        const test = parseCalcextCondition(rawValue, parsedAreas, anchor.row - base.row, anchor.column - base.column, dateShift, isDate);
        if (!test) { left.add(`unsupported conditional formatting condition (${rawValue.slice(0, 32)})`); continue; }
        rules.push({ areas, kind: 'cells', test, style });
      } else if (child.local === 'date-is' || child.local === 'date') {
        // LibreOffice: <calcext:date-is calcext:date="last-7-days" calcext:style="…"/>. The other spelling is read too.
        const styleName = xmlAttrNs(child, ODF.calcext, 'style') ?? xmlAttrNs(child, ODF.calcext, 'apply-style-name');
        const rawDate = xmlAttrNs(child, ODF.calcext, child.local === 'date-is' ? 'date' : 'date-is');
        const period = rawDate ? CALCEXT_DATE_PERIODS[rawDate] : undefined;
        const style = styleName ? styleFor(styleName) : null;
        if (!period || !style) { left.add('unsupported date conditional formatting rules'); continue; }
        rules.push({ areas, kind: 'cells', test: { kind: 'date', period }, style });
      } else if (child.local === 'color-scale') {
        const entries = xmlChildren(child, 'color-scale-entry');
        const points = entries.map(entry => {
          const point = readOdsRulePoint(entry, false, 0, 0);
          const color = odsColorHex(xmlAttrNs(entry, ODF.calcext, 'color'));
          return point && color ? { ...point, color } : null;
        });
        if (points.length >= 2 && points.length <= 3 && points.every((item): item is RulePoint & { color: string } => item !== null)) {
          rules.push({ areas, kind: 'scale', points });
        } else left.add('color scale rules with unsupported stops');
      } else if (child.local === 'data-bar') {
        const entries = xmlChildren(child, 'formatting-entry');
        const min = entries[0] ? readOdsRulePoint(entries[0], true, 0, 0) : { type: 'min' as const };
        const max = entries[1] ? readOdsRulePoint(entries[1], true, 0, 0) : { type: 'max' as const };
        const color = odsColorHex(xmlAttrNs(child, ODF.calcext, 'positive-color')) ?? '#38bdf8';
        const negative = odsColorHex(xmlAttrNs(child, ODF.calcext, 'negative-color')) ?? undefined;
        if (!min || !max) { left.add('data bar rules with unsupported stops'); continue; }
        const gradientAttr = xmlAttrNs(child, ODF.calcext, 'gradient');
        const showValueAttr = xmlAttrNs(child, ODF.calcext, 'show-value');
        rules.push({
          areas, kind: 'bar', min, max, color,
          ...(negative && negative !== '#ff0000' ? { negative } : {}),
          // As in LibreOffice, a bar is a gradient unless calcext:gradient says false.
          ...(gradientAttr !== 'false' ? { gradient: true as const } : {}),
          ...(showValueAttr === 'false' ? { barOnly: true as const } : {}),
        });
      } else if (child.local === 'icon-set') {
        const rawSet = xmlAttrNs(child, ODF.calcext, 'icon-set-type') ?? '3TrafficLights1';
        const set: IconSetName = rawSet in ICON_COUNTS ? (rawSet as IconSetName) : '3TrafficLights1';
        if (!(rawSet in ICON_COUNTS)) changed.add(`unknown icon set (${rawSet}) shown as three traffic lights`);
        const entries = xmlChildren(child, 'formatting-entry');
        const steps = entries.slice(1).map(entry => readOdsRulePoint(entry, false, 0, 0));
        if (steps.length === ICON_COUNTS[set] - 1 && steps.every((item): item is RulePoint => item !== null)) {
          const reverseAttr = xmlAttrNs(child, ODF.calcext, 'reverse');
          const showValueAttr = xmlAttrNs(child, ODF.calcext, 'show-value');
          rules.push({
            areas, kind: 'icons', set, steps,
            ...(reverseAttr === 'true' ? { reverse: true as const } : {}),
            ...(showValueAttr === 'false' ? { iconOnly: true as const } : {}),
          });
        } else left.add('icon set rules with unsupported thresholds');
      }
    }
  }

  return { rules, changed: [...changed], left: [...left] };
}

/** Fallback reader for ODF 1.3 `<style:map>` conditional formats (such as .ods files saved by Excel). */
export function readOdsStyleMaps(
  entries: Array<{ map: OdsStyleMapEntry; areas: Area[] }>,
  styleFor: (name: string) => RuleStyle | null,
  dateShift: number,
  datesAt: (areas: string[]) => boolean = () => false,
): OdsReadRuleResult {
  const rules: SheetFormatRule[] = [];
  const left = new Set<string>();
  for (const { map, areas: parsedAreas } of entries) {
    if (!parsedAreas.length) continue;
    const style = styleFor(map.applyStyleName);
    if (!style) { left.add('conditional formatting rules whose style was missing'); continue; }
    const areas = parsedAreas.map(area => areaText(area));
    const anchor = { row: parsedAreas[0].top, column: parsedAreas[0].left };
    const base = parseOdsBaseCell(map.baseCellAddress, anchor);
    const test = parseStyleMapCondition(map.condition, parsedAreas, anchor.row - base.row, anchor.column - base.column, dateShift, datesAt(areas));
    if (!test) { left.add(`unsupported style:map condition (${map.condition.slice(0, 32)})`); continue; }
    rules.push({ areas, kind: 'cells', test, style });
  }
  return { rules, changed: [], left: [...left] };
}

export interface OdsStyleMapTarget {
  areas: Area[];
  map: OdsStyleMapEntry;
}

export interface OdsWriteRulesResult {
  xml: string;
  styleMaps: OdsStyleMapTarget[];
  count: number;
  valueTests: number;
}

function encodeCalcextCondition(test: FormatTest, areas: Area[]): { calcext: string; styleMap?: string } | null {
  const anchor = cellAddress(areas[0].top, areas[0].left);
  switch (test.kind) {
    case 'value': {
      const first = encodeOdsFormula(test.first);
      if (first === null) return null;
      if (test.operator === 'between' || test.operator === 'notBetween') {
        const second = encodeOdsFormula(test.second ?? '');
        if (second === null) return null;
        const prefix = test.operator === 'notBetween' ? 'not-' : '';
        return {
          calcext: `${prefix}between(${first},${second})`,
          styleMap: `of:cell-content-is-${prefix}between(${first},${second})`,
        };
      }
      const sign = ODS_OPERATOR_SIGNS[test.operator];
      return { calcext: `${sign}${first}`, styleMap: `of:cell-content()${sign}${first}` };
    }
    case 'text': {
      const quoted = `"${test.text.replace(/"/g, '""')}"`;
      if (test.operator === 'is') {
        const expr = encodeOdsFormula(`LOWER(${anchor})=LOWER(${quoted})`);
        return expr ? { calcext: `formula-is(${expr})`, styleMap: `of:is-true-formula(${expr})` } : null;
      }
      const fn = { contains: 'contains-text', notContains: 'not-contains-text', startsWith: 'begins-with', endsWith: 'ends-with' }[test.operator];
      const mapExpr = encodeOdsFormula(
        test.operator === 'contains' ? `ISNUMBER(SEARCH(${quoted},${anchor}))`
          : test.operator === 'notContains' ? `ISERROR(SEARCH(${quoted},${anchor}))`
          : test.operator === 'startsWith' ? `LEFT(${anchor},${test.text.length})=${quoted}`
          : `RIGHT(${anchor},${test.text.length})=${quoted}`,
      );
      return { calcext: `${fn}(${quoted})`, ...(mapExpr ? { styleMap: `of:is-true-formula(${mapExpr})` } : {}) };
    }
    case 'date': {
      const expr = encodeOdsFormula(PERIOD_FORMULAS[test.period](anchor));
      return expr ? { calcext: `formula-is(${expr})`, styleMap: `of:is-true-formula(${expr})` } : null;
    }
    case 'empty': {
      const expr = encodeOdsFormula(`LEN(TRIM(${anchor}))=0`);
      return expr ? { calcext: `formula-is(${expr})`, styleMap: `of:is-true-formula(${expr})` } : null;
    }
    case 'notEmpty': {
      const expr = encodeOdsFormula(`LEN(TRIM(${anchor}))>0`);
      return expr ? { calcext: `formula-is(${expr})`, styleMap: `of:is-true-formula(${expr})` } : null;
    }
    case 'error': {
      const expr = encodeOdsFormula(`ISERROR(${anchor})`);
      return { calcext: 'is-error', ...(expr ? { styleMap: `of:is-true-formula(${expr})` } : {}) };
    }
    case 'notError': {
      const expr = encodeOdsFormula(`NOT(ISERROR(${anchor}))`);
      return { calcext: 'is-no-error', ...(expr ? { styleMap: `of:is-true-formula(${expr})` } : {}) };
    }
    case 'duplicate': return { calcext: 'duplicate' };
    case 'unique': return { calcext: 'unique' };
    case 'top': case 'bottom':
      return { calcext: `${test.kind}-${test.percent ? 'percent' : 'elements'}(${test.count})` };
    case 'above': case 'below': {
      if (test.deviations) {
        const fixed = fixedAreasFormula(areas);
        const op = test.kind === 'above' ? (test.equal ? '>=' : '>') : (test.equal ? '<=' : '<');
        const sign = test.kind === 'above' ? '+' : '-';
        const expr = encodeOdsFormula(`${anchor}${op}AVERAGE(${fixed})${sign}${test.deviations}*STDEV(${fixed})`);
        return expr ? { calcext: `formula-is(${expr})`, styleMap: `of:is-true-formula(${expr})` } : null;
      }
      return { calcext: `${test.kind}${test.equal ? '-equal' : ''}-average` };
    }
    case 'formula': {
      const expr = encodeOdsFormula(test.formula);
      return expr ? { calcext: `formula-is(${expr})`, styleMap: `of:is-true-formula(${expr})` } : null;
    }
  }
}

function encodeOdsPoint(point: RulePoint, autoMinMax: boolean): { type: string; value: string } | null {
  if (point.type === 'min') return { type: autoMinMax ? 'auto-minimum' : 'minimum', value: '0' };
  if (point.type === 'max') return { type: autoMinMax ? 'auto-maximum' : 'maximum', value: '0' };
  if (point.type === 'formula') {
    const expr = encodeOdsFormula(point.value ?? '');
    return expr === null ? null : { type: 'formula', value: expr };
  }
  return { type: point.type, value: point.value ?? '0' };
}

/** Writes one sheet's conditional formatting rules as `<calcext:conditional-formats>` plus standard ODF 1.3 `<style:map>` entries. */
export function odsFormatRulesXml(
  sheetName: string,
  rules: SheetFormatRule[],
  out: {
    ruleStyle(style: RuleStyle): string;
    changed(reason: string): void;
    left(reason: string): void;
  },
): OdsWriteRulesResult {
  const groups: string[] = [];
  const styleMaps: OdsStyleMapTarget[] = [];
  let count = 0, valueTests = 0;

  for (const rule of rules) {
    const parsedAreas = rule.areas.map(parseArea).filter((area): area is Area => !!area);
    if (!parsedAreas.length) continue;
    const target = parsedAreas.map(area => odsAreaAddress(sheetName, area)).join(' ');
    const baseCell = odsCellAddress(sheetName, parsedAreas[0].top, parsedAreas[0].left);

    if (rule.kind === 'cells') {
      const encoded = encodeCalcextCondition(rule.test, parsedAreas);
      if (!encoded) {
        out.left('rules whose formula has no OpenFormula equivalent');
        continue;
      }
      const styleName = out.ruleStyle(rule.style);
      if (rule.stop) out.changed('stopping later rules after a match is not kept in this format');
      if (rule.test.kind === 'value') valueTests++;
      groups.push(
        `<calcext:conditional-format calcext:target-range-address="${xmlEscapeAttr(target)}">`
        + `<calcext:condition calcext:apply-style-name="${xmlEscapeAttr(styleName)}" calcext:value="${xmlEscapeAttr(encoded.calcext)}" calcext:base-cell-address="${xmlEscapeAttr(baseCell)}"/>`
        + `</calcext:conditional-format>`,
      );
      if (encoded.styleMap) {
        styleMaps.push({
          areas: parsedAreas,
          map: { condition: encoded.styleMap, applyStyleName: styleName, baseCellAddress: baseCell },
        });
      }
      count++;
    } else if (rule.kind === 'scale') {
      const entries = rule.points.map(point => {
        const encoded = encodeOdsPoint(point, false);
        return encoded ? `<calcext:color-scale-entry calcext:value="${xmlEscapeAttr(encoded.value)}" calcext:type="${encoded.type}" calcext:color="${xmlEscapeAttr(point.color)}"/>` : null;
      });
      if (entries.some(item => item === null)) {
        out.left('color scale rules whose formula stop has no OpenFormula equivalent');
        continue;
      }
      groups.push(
        `<calcext:conditional-format calcext:target-range-address="${xmlEscapeAttr(target)}">`
        + `<calcext:color-scale>${entries.join('')}</calcext:color-scale>`
        + `</calcext:conditional-format>`,
      );
      count++;
    } else if (rule.kind === 'bar') {
      const min = encodeOdsPoint(rule.min, true);
      const max = encodeOdsPoint(rule.max, true);
      if (!min || !max) {
        out.left('data bar rules whose formula stop has no OpenFormula equivalent');
        continue;
      }
      const negative = rule.negative ?? '#ff0000';
      groups.push(
        `<calcext:conditional-format calcext:target-range-address="${xmlEscapeAttr(target)}">`
        + `<calcext:data-bar calcext:positive-color="${xmlEscapeAttr(rule.color)}" calcext:negative-color="${xmlEscapeAttr(negative)}" calcext:axis-color="#000000" calcext:max-length="100"${rule.gradient ? '' : ' calcext:gradient="false"'}${rule.barOnly ? ' calcext:show-value="false"' : ''}>`
        + `<calcext:formatting-entry calcext:value="${xmlEscapeAttr(min.value)}" calcext:type="${min.type}"/>`
        + `<calcext:formatting-entry calcext:value="${xmlEscapeAttr(max.value)}" calcext:type="${max.type}"/>`
        + `</calcext:data-bar>`
        + `</calcext:conditional-format>`,
      );
      count++;
    } else {
      const lowest: RulePoint = { type: 'percent', value: '0' };
      const entries = [lowest, ...rule.steps].map(step => {
        const encoded = encodeOdsPoint(step, false);
        return encoded ? `<calcext:formatting-entry calcext:value="${xmlEscapeAttr(encoded.value)}" calcext:type="${encoded.type}"/>` : null;
      });
      if (entries.some(item => item === null)) {
        out.left('icon set rules whose formula threshold has no OpenFormula equivalent');
        continue;
      }
      if (rule.reverse) out.changed('reversed icon order is not kept in this format');
      if (rule.iconOnly) out.changed('hiding cell values beside icons is not kept in this format');
      if (rule.steps.some(step => step.over)) out.changed('strictly-greater icon thresholds are saved as greater-or-equal in this format');
      groups.push(
        `<calcext:conditional-format calcext:target-range-address="${xmlEscapeAttr(target)}">`
        + `<calcext:icon-set calcext:icon-set-type="${xmlEscapeAttr(rule.set)}">${entries.join('')}</calcext:icon-set>`
        + `</calcext:conditional-format>`,
      );
      count++;
    }
  }

  return {
    xml: groups.length ? `<calcext:conditional-formats>${groups.join('')}</calcext:conditional-formats>` : '',
    styleMaps,
    count,
    valueTests,
  };
}
