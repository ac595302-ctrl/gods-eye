import { readTyped } from '../input';
import type { FilterCondition, FilterRule } from '../sheetDocument';
import { xmlEscapeAttr } from '../xml';

/** Filter rules in files (F-407 C1c-3): the autoFilter columns of ECMA-376 (SpreadsheetML 18.3.2) and the table:filter
 * of OpenDocument 1.3 (9.5.x), translated to and from our rules. What a format cannot hold is named, never dropped
 * silently. */

/** "*" and "?" are wildcards in a file's filter text; "~" keeps the next one literal. */
const escapeWild = (text: string) => text.replace(/[~*?]/g, '~$&');
/** The plain text of a pattern without wildcards, or null when it has one. */
function literal(pattern: string): string | null {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '~' && /[~*?]/.test(pattern[i + 1] ?? '')) { out += pattern[++i]; continue; }
    if (ch === '*' || ch === '?') return null;
    out += ch;
  }
  return out;
}
/** A rule value as a file stores it: numbers (and dates, percents) as plain numbers, anything else as text. */
function fileValue(text: string): { text: string; number: boolean } {
  const value = readTyped(text.trim(), { formulas: false }).value;
  return typeof value === 'number' ? { text: String(value), number: true } : { text, number: false };
}

// ---------- xlsx ----------
export type XlsxFilterColumn = {
  colId: number;
  list: boolean; blank: boolean; values: string[];
  customs: Array<{ operator: string; val: string }>; and: boolean;
  top?: { top: boolean; percent: boolean; val: number };
  dynamic?: string;
  lost: string[];
};
export const newXlsxFilterColumn = (colId: number): XlsxFilterColumn => ({ colId, list: false, blank: false, values: [], customs: [], and: false, lost: [] });

function customCondition(operator: string, val: string): FilterCondition | null {
  switch (operator) {
    case 'equal': {
      const contains = /^\*([\s\S]*)\*$/.exec(val);
      if (contains && val.length > 1) { const inner = literal(contains[1]); if (inner !== null) return { kind: 'contains', text: inner }; }
      if (val.endsWith('*') && !val.endsWith('~*')) { const inner = literal(val.slice(0, -1)); if (inner !== null && inner) return { kind: 'startsWith', text: inner }; }
      if (val.startsWith('*')) { const inner = literal(val.slice(1)); if (inner !== null && inner) return { kind: 'endsWith', text: inner }; }
      return { kind: 'eq', value: val };
    }
    case 'notEqual': {
      if (val === ' ') return { kind: 'notEmpty' };
      const contains = /^\*([\s\S]*)\*$/.exec(val);
      if (contains && val.length > 1) { const inner = literal(contains[1]); if (inner !== null) return { kind: 'notContains', text: inner }; }
      return { kind: 'ne', value: val };
    }
    case 'greaterThan': return { kind: 'gt', value: val };
    case 'greaterThanOrEqual': return { kind: 'ge', value: val };
    case 'lessThan': return { kind: 'lt', value: val };
    case 'lessThanOrEqual': return { kind: 'le', value: val };
    default: return null;
  }
}

/** Our rule for an autoFilter column read from a file, with what it could not keep. */
export function xlsxColumnRule(column: XlsxFilterColumn): { rule: FilterRule | null; lost: string[] } {
  const lost = [...column.lost];
  if (column.list) {
    if (!column.values.length && !column.blank) return { rule: null, lost };
    return { rule: { values: column.values, ...(column.blank ? { blanks: true as const } : {}) }, lost };
  }
  if (column.customs.length) {
    const conditions = column.customs.map(item => customCondition(item.operator, item.val));
    if (conditions.some(item => !item)) return { rule: null, lost: [...lost, 'a filter test this app does not know'] };
    const [a, b] = conditions as FilterCondition[];
    if (b && column.and && a.kind === 'ge' && b.kind === 'le') return { rule: { conditions: [{ kind: 'between', value: a.value, value2: b.value }] }, lost };
    if (b && !column.and && a.kind === 'lt' && b.kind === 'gt') return { rule: { conditions: [{ kind: 'notBetween', value: a.value, value2: b.value }] }, lost };
    return { rule: { conditions: conditions.slice(0, 2) as FilterCondition[], ...(b && !column.and ? { any: true as const } : {}) }, lost };
  }
  if (column.top && Number.isFinite(column.top.val) && column.top.val > 0) {
    return { rule: { conditions: [{ kind: column.top.top ? 'top' : 'bottom', count: column.top.val, ...(column.top.percent ? { percent: true as const } : {}) }] }, lost };
  }
  if (column.dynamic === 'aboveAverage' || column.dynamic === 'belowAverage') return { rule: { conditions: [{ kind: column.dynamic }] }, lost };
  if (column.dynamic) return { rule: null, lost: [...lost, 'dates relative to today'] };
  return { rule: null, lost };
}

const XLSX_OPERATOR: Record<string, string> = { eq: 'equal', ne: 'notEqual', gt: 'greaterThan', ge: 'greaterThanOrEqual', lt: 'lessThan', le: 'lessThanOrEqual' };
function customFilters(condition: FilterCondition): Array<{ operator: string; val: string }> | null {
  switch (condition.kind) {
    case 'empty': return [{ operator: 'equal', val: '' }];
    case 'notEmpty': return [{ operator: 'notEqual', val: ' ' }];
    case 'contains': return [{ operator: 'equal', val: `*${escapeWild(condition.text)}*` }];
    case 'notContains': return [{ operator: 'notEqual', val: `*${escapeWild(condition.text)}*` }];
    case 'startsWith': return [{ operator: 'equal', val: `${escapeWild(condition.text)}*` }];
    case 'endsWith': return [{ operator: 'equal', val: `*${escapeWild(condition.text)}` }];
    case 'textIs': return [{ operator: 'equal', val: escapeWild(condition.text) }];
    case 'eq': case 'ne': case 'gt': case 'ge': case 'lt': case 'le': return [{ operator: XLSX_OPERATOR[condition.kind], val: fileValue(condition.value).text }];
    default: return null;
  }
}
/** The <filterColumn> for a rule, or what could not be written. */
export function xlsxFilterColumnXml(colId: number, rule: FilterRule): { xml: string | null; lost?: string } {
  const open = `<filterColumn colId="${colId}">`, close = '</filterColumn>';
  if (rule.values) {
    const values = rule.values.map(value => `<filter val="${xmlEscapeAttr(value)}"/>`).join('');
    return { xml: `${open}<filters${rule.blanks ? ' blank="1"' : ''}>${values}</filters>${close}`, ...(rule.conditions?.length ? { lost: 'a test beside a value list' } : {}) };
  }
  const tests = rule.conditions ?? [];
  if (!tests.length) return { xml: null };
  const [first] = tests;
  if (tests.length === 1) {
    if (first.kind === 'empty') return { xml: `${open}<filters blank="1"/>${close}` };
    if (first.kind === 'top' || first.kind === 'bottom') return { xml: `${open}<top10${first.kind === 'bottom' ? ' top="0"' : ''}${first.percent ? ' percent="1"' : ''} val="${first.count}"/>${close}` };
    if (first.kind === 'aboveAverage' || first.kind === 'belowAverage') return { xml: `${open}<dynamicFilter type="${first.kind}"/>${close}` };
    if (first.kind === 'between' || first.kind === 'notBetween') {
      const low = fileValue(first.value).text, high = fileValue(first.value2).text;
      return { xml: first.kind === 'between'
        ? `${open}<customFilters and="1"><customFilter operator="greaterThanOrEqual" val="${xmlEscapeAttr(low)}"/><customFilter operator="lessThanOrEqual" val="${xmlEscapeAttr(high)}"/></customFilters>${close}`
        : `${open}<customFilters><customFilter operator="lessThan" val="${xmlEscapeAttr(low)}"/><customFilter operator="greaterThan" val="${xmlEscapeAttr(high)}"/></customFilters>${close}` };
    }
  }
  const parts = tests.slice(0, 2).map(customFilters);
  if (parts.some(part => !part)) return { xml: null, lost: 'two tests where one is top, bottom, average or between' };
  const items = parts.flat().map(part => `<customFilter${part!.operator === 'equal' ? '' : ` operator="${part!.operator}"`} val="${xmlEscapeAttr(part!.val)}"/>`).join('');
  return { xml: `${open}<customFilters${tests.length > 1 && !rule.any ? ' and="1"' : ''}>${items}</customFilters>${close}` };
}

// ---------- OpenDocument ----------
export type OdsFilterNode =
  | { kind: 'and' | 'or'; children: OdsFilterNode[] }
  | { kind: 'condition'; field: number; value: string; operator: string; number: boolean; items: string[] };

function odsCondition(node: Extract<OdsFilterNode, { kind: 'condition' }>): FilterRule | null {
  const value = node.value;
  switch (node.operator.toLowerCase()) {
    case '=': return node.items.length
      ? { values: node.items.filter(item => item !== ''), ...(node.items.includes('') ? { blanks: true as const } : {}) }
      : { conditions: [{ kind: 'eq', value: node.number ? value : escapeWild(value) }] };
    case '!=': return { conditions: [{ kind: 'ne', value: node.number ? value : escapeWild(value) }] };
    case '<': return { conditions: [{ kind: 'lt', value }] };
    case '>': return { conditions: [{ kind: 'gt', value }] };
    case '<=': return { conditions: [{ kind: 'le', value }] };
    case '>=': return { conditions: [{ kind: 'ge', value }] };
    case 'contains': return { conditions: [{ kind: 'contains', text: value }] };
    case '!contains': return { conditions: [{ kind: 'notContains', text: value }] };
    case 'begins': return { conditions: [{ kind: 'startsWith', text: value }] };
    case 'ends': return { conditions: [{ kind: 'endsWith', text: value }] };
    case 'empty': return { conditions: [{ kind: 'empty' }] };
    case '!empty': return { conditions: [{ kind: 'notEmpty' }] };
    case 'top values': case 'bottom values': case 'top percent': case 'bottom percent': {
      const count = Number(value);
      if (!Number.isFinite(count) || count <= 0) return null;
      return { conditions: [{ kind: node.operator.startsWith('top') ? 'top' : 'bottom', count, ...(node.operator.endsWith('percent') ? { percent: true as const } : {}) }] };
    }
    default: return null;
  }
}

/** Our rules (by sheet column) for an OpenDocument filter on an area starting at column left. */
export function odsRules(filter: OdsFilterNode, left: number): { rules: Record<string, FilterRule>; lost: string[] } {
  const rules: Record<string, FilterRule> = {};
  const lost: string[] = [];
  const add = (field: number, rule: FilterRule | null) => {
    if (!rule) { lost.push('a filter test this app does not know'); return; }
    const key = String(left + field);
    if (rules[key]) { lost.push('more than one test on a column joined with other columns'); return; }
    rules[key] = rule;
  };
  /** A group of conditions on one column, joined by or (or by and). */
  const sameColumn = (node: Extract<OdsFilterNode, { kind: 'and' | 'or' }>) => {
    const conditions = node.children.filter((child): child is Extract<OdsFilterNode, { kind: 'condition' }> => child.kind === 'condition');
    if (conditions.length !== node.children.length || conditions.length < 2 || conditions.length > 2 || conditions.some(item => item.field !== conditions[0].field)) return null;
    const parts = conditions.map(odsCondition);
    if (parts.some(part => !part?.conditions || part.conditions.length !== 1)) return null;
    const [a, b] = parts.map(part => part!.conditions![0]);
    if (node.kind === 'or' && a.kind === 'lt' && b.kind === 'gt') return { field: conditions[0].field, rule: { conditions: [{ kind: 'notBetween', value: a.value, value2: b.value }] } as FilterRule };
    return { field: conditions[0].field, rule: { conditions: [a, b], ...(node.kind === 'or' ? { any: true as const } : {}) } as FilterRule };
  };
  const walkAnd = (children: OdsFilterNode[]) => {
    // Under "and", two conditions on one column (>= and <=) read as between.
    const byField = new Map<number, Array<Extract<OdsFilterNode, { kind: 'condition' }>>>();
    for (const child of children) {
      if (child.kind === 'condition') { byField.set(child.field, [...(byField.get(child.field) ?? []), child]); continue; }
      const group = sameColumn(child);
      if (group) add(group.field, group.rule); else lost.push('filter groups this app does not keep');
    }
    for (const [field, conditions] of byField) {
      if (conditions.length === 1) { add(field, odsCondition(conditions[0])); continue; }
      const group = sameColumn({ kind: 'and', children: conditions });
      const pair = group?.rule.conditions;
      if (pair && pair.length === 2 && pair[0].kind === 'ge' && pair[1].kind === 'le') add(field, { conditions: [{ kind: 'between', value: pair[0].value, value2: pair[1].value }] });
      else if (group) add(field, group.rule); else lost.push('more than two tests on one column');
    }
  };
  if (filter.kind === 'condition') add(filter.field, odsCondition(filter));
  else if (filter.kind === 'and') walkAnd(filter.children);
  else { const group = sameColumn(filter); if (group) add(group.field, group.rule); else lost.push('filter groups this app does not keep'); }
  return { rules, lost };
}

const ODS_OPERATOR: Partial<Record<FilterCondition['kind'], string>> = {
  eq: '=', ne: '!=', lt: '<', gt: '>', le: '<=', ge: '>=', contains: 'contains', notContains: '!contains', startsWith: 'begins', endsWith: 'ends', empty: 'empty', notEmpty: '!empty', textIs: '=',
};
function odsConditionXml(field: number, condition: FilterCondition): string[] | null {
  const element = (operator: string, value: string, number = false) => `<table:filter-condition table:field-number="${field}" table:value="${xmlEscapeAttr(value)}" table:operator="${xmlEscapeAttr(operator)}"${number ? ' table:data-type="number"' : ''}/>`;
  switch (condition.kind) {
    case 'top': case 'bottom': return [element(`${condition.kind} ${condition.percent ? 'percent' : 'values'}`, String(condition.count), true)];
    case 'aboveAverage': case 'belowAverage': return null;
    case 'between': case 'notBetween': {
      const low = fileValue(condition.value), high = fileValue(condition.value2);
      return condition.kind === 'between' ? [element('>=', low.text, low.number), element('<=', high.text, high.number)] : [element('<', low.text, low.number), element('>', high.text, high.number)];
    }
    case 'eq': case 'ne': case 'gt': case 'ge': case 'lt': case 'le': {
      const value = fileValue(condition.value);
      const plain = value.number ? value.text : literal(value.text);
      // A wildcard pattern has no plain OpenDocument operator.
      if (plain === null) return null;
      return [element(ODS_OPERATOR[condition.kind]!, plain, value.number)];
    }
    case 'empty': case 'notEmpty': return [element(ODS_OPERATOR[condition.kind]!, '')];
    default: return [element(ODS_OPERATOR[condition.kind]!, condition.text)];
  }
}
/** The <table:filter> for an area's rules, and what could not be written. */
export function odsFilterXml(rules: Record<string, FilterRule>, left: number): { xml: string | null; lost: string[] } {
  const lost: string[] = [];
  const parts: string[] = [];
  for (const [key, rule] of Object.entries(rules)) {
    const field = Number(key) - left;
    if (field < 0) continue;
    if (rule.values) {
      const items = [...rule.values, ...(rule.blanks ? [''] : [])];
      if (!items.length) continue;
      if (!rule.values.length) { parts.push(`<table:filter-condition table:field-number="${field}" table:value="" table:operator="empty"/>`); continue; }
      parts.push(`<table:filter-condition table:field-number="${field}" table:value="${xmlEscapeAttr(items[0])}" table:operator="=">${items.map(item => `<table:filter-set-item table:value="${xmlEscapeAttr(item)}"/>`).join('')}</table:filter-condition>`);
      continue;
    }
    const tests = (rule.conditions ?? []).map(test => odsConditionXml(field, test));
    if (!tests.length) continue;
    if (tests.some(test => !test)) { lost.push('average and wildcard tests'); continue; }
    const flat = tests.flatMap(test => test!);
    const single = tests.length === 1 ? rule.conditions![0] : null;
    if (single?.kind === 'notBetween' || (tests.length > 1 && rule.any)) {
      if (tests.length > 1 && tests.some(test => test!.length > 1)) { lost.push('two tests where one is between'); continue; }
      parts.push(`<table:filter-or>${flat.join('')}</table:filter-or>`);
    } else parts.push(...flat);
  }
  if (!parts.length) return { xml: null, lost };
  return { xml: `<table:filter>${parts.length > 1 ? `<table:filter-and>${parts.join('')}</table:filter-and>` : parts[0]}</table:filter>`, lost };
}
