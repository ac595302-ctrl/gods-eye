import { roundTo } from './formula/numbers';
import { isError, serialParts, serialSeconds, type Scalar } from './formula/values';

/** Number formats (F-407 C1), our own reading of the format codes ECMA-376 Part 1, 18.8.30-31 describes and both
 * suites accept: up to four sections (positive; negative; zero; text), conditions ([>100]), colours ([Red]), digit
 * placeholders (0 # ?), grouping and scaling commas, percent, scientific notation, fractions, dates and times
 * (including elapsed [h]:mm and AM/PM), quoted and escaped literals, _x spacing and *x fill. */

export type Formatted = { text: string; color?: string };

type Token =
  | { kind: 'literal'; text: string }
  | { kind: 'space'; char: string }
  | { kind: 'fill'; char: string }
  | { kind: 'digits'; text: string }
  | { kind: 'point' }
  | { kind: 'comma' }
  | { kind: 'percent' }
  | { kind: 'exponent'; sign: '+' | '-' }
  | { kind: 'slash' }
  | { kind: 'text' }
  | { kind: 'date'; part: string }
  | { kind: 'elapsed'; unit: 'h' | 'm' | 's'; width: number }
  | { kind: 'ampm'; style: 'AM/PM' | 'A/P' | 'am/pm' | 'a/p' }
  | { kind: 'general' };

type Section = { tokens: Token[]; color?: string; condition?: { op: string; value: number }; isDate: boolean; hasText: boolean };
/** A format code's tokens and sections, for translators that write formats in another file's terms (ODF data styles). */
export type FormatToken = Token;
export type FormatSection = Section;

const COLORS: Record<string, string> = { black: '#000000', blue: '#0000ff', cyan: '#00ffff', green: '#00ff00', magenta: '#ff00ff', red: '#ff0000', white: '#ffffff', yellow: '#ffff00' };
// The 56-colour legacy palette's first entries ([Color1]…[Color8] match the named colours).
const INDEXED = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#c0c0c0', '#808080'];

function tokenizeSection(code: string): Section {
  const tokens: Token[] = [];
  let color: string | undefined, condition: Section['condition'];
  let i = 0;
  const pushLiteral = (text: string) => {
    const last = tokens[tokens.length - 1];
    if (last?.kind === 'literal') last.text += text; else tokens.push({ kind: 'literal', text });
  };
  while (i < code.length) {
    const char = code[i];
    const rest = code.slice(i);
    if (char === '"') { const end = code.indexOf('"', i + 1); const stop = end < 0 ? code.length : end; pushLiteral(code.slice(i + 1, stop)); i = stop + 1; continue; }
    if (char === '\\') { pushLiteral(code[i + 1] ?? ''); i += 2; continue; }
    if (char === '_') { tokens.push({ kind: 'space', char: code[i + 1] ?? ' ' }); i += 2; continue; }
    if (char === '*') { tokens.push({ kind: 'fill', char: code[i + 1] ?? ' ' }); i += 2; continue; }
    if (char === '[') {
      const end = code.indexOf(']', i);
      const inner = code.slice(i + 1, end < 0 ? code.length : end);
      i = end < 0 ? code.length : end + 1;
      const lower = inner.toLowerCase();
      if (COLORS[lower]) { color = COLORS[lower]; continue; }
      const indexed = /^color\s*(\d+)$/i.exec(inner);
      if (indexed) { color = INDEXED[(Number(indexed[1]) - 1) % INDEXED.length]; continue; }
      const cond = /^(<=|>=|<>|<|>|=)\s*(-?\d+(?:\.\d+)?)$/.exec(inner);
      if (cond) { condition = { op: cond[1], value: Number(cond[2]) }; continue; }
      const elapsed = /^(h+|m+|s+)$/i.exec(inner);
      if (elapsed) { tokens.push({ kind: 'elapsed', unit: inner[0].toLowerCase() as 'h' | 'm' | 's', width: inner.length }); continue; }
      // Currency and locale: [$€-407] shows "€"; [$-409] shows nothing.
      if (inner.startsWith('$')) { const symbol = inner.slice(1).split('-')[0]; if (symbol) pushLiteral(symbol); continue; }
      continue;
    }
    if (/^general/i.test(rest)) { tokens.push({ kind: 'general' }); i += 7; continue; }
    if (/^(AM\/PM|am\/pm|A\/P|a\/p)/.test(rest)) { const style = /^(AM\/PM|am\/pm|A\/P|a\/p)/.exec(rest)![0] as 'AM/PM'; tokens.push({ kind: 'ampm', style }); i += style.length; continue; }
    // A fixed denominator: "?/8", "# ??/16".
    if (/^[1-9]/.test(rest) && tokens[tokens.length - 1]?.kind === 'slash') { const digits = /^\d+/.exec(rest)![0]; tokens.push({ kind: 'digits', text: digits }); i += digits.length; continue; }
    if (/^[0#?]/.test(rest)) {
      let end = i;
      while (end < code.length && /[0#?]/.test(code[end])) end++;
      const last = tokens[tokens.length - 1];
      if (last?.kind === 'digits') last.text += code.slice(i, end); else tokens.push({ kind: 'digits', text: code.slice(i, end) });
      i = end; continue;
    }
    if (char === '.') {
      // After seconds, ".00" is fractional seconds.
      const prev = [...tokens].reverse().find(token => token.kind !== 'literal');
      if (prev?.kind === 'date' && /^s/.test(prev.part) && /^\.0+/.test(rest)) { const digits = /^\.0+/.exec(rest)![0]; tokens.push({ kind: 'date', part: `.${digits.slice(1)}` }); i += digits.length; continue; }
      tokens.push({ kind: 'point' }); i += 1; continue;
    }
    if (char === ',') { tokens.push({ kind: 'comma' }); i += 1; continue; }
    if (char === '%') { tokens.push({ kind: 'percent' }); i += 1; continue; }
    if (/^[Ee][+-]/.test(rest)) { tokens.push({ kind: 'exponent', sign: rest[1] as '+' | '-' }); i += 2; continue; }
    if (char === '/') { tokens.push({ kind: 'slash' }); i += 1; continue; }
    if (char === '@') { tokens.push({ kind: 'text' }); i += 1; continue; }
    const datePart = /^(yyyy|yy|y+|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|e|g+|b+)/i.exec(rest);
    if (datePart) {
      let part = datePart[0].toLowerCase();
      if (part === 'e') part = 'yyyy';
      if (/^y/.test(part)) part = part.length <= 2 ? 'yy' : 'yyyy';
      if (/^[gb]/.test(part)) { i += datePart[0].length; continue; }
      tokens.push({ kind: 'date', part }); i += datePart[0].length; continue;
    }
    pushLiteral(char); i += 1;
  }
  // "m" and "mm" right after hours or right before seconds are minutes.
  const dateIndexes = tokens.map((token, index) => token.kind === 'date' || token.kind === 'elapsed' ? index : -1).filter(index => index >= 0);
  dateIndexes.forEach((index, k) => {
    const token = tokens[index] as { kind: 'date'; part: string };
    if (token.kind !== 'date' || (token.part !== 'm' && token.part !== 'mm')) return;
    const before = k > 0 ? tokens[dateIndexes[k - 1]] : null;
    const after = k + 1 < dateIndexes.length ? tokens[dateIndexes[k + 1]] : null;
    const isHour = (t: Token | null) => t !== null && ((t.kind === 'date' && /^h/.test(t.part)) || (t.kind === 'elapsed' && t.unit === 'h'));
    const isSecond = (t: Token | null) => t !== null && ((t.kind === 'date' && /^s/.test(t.part)) || (t.kind === 'elapsed' && t.unit === 's'));
    if (isHour(before) || isSecond(after)) token.part = token.part === 'm' ? 'n' : 'nn';
  });
  const isDate = tokens.some(token => token.kind === 'date' || token.kind === 'elapsed' || token.kind === 'ampm');
  return { tokens, color, condition, isDate, hasText: tokens.some(token => token.kind === 'text') };
}

function splitSections(code: string): string[] {
  const sections: string[] = [];
  let current = '', quoted = false, bracket = false;
  for (let i = 0; i < code.length; i++) {
    const char = code[i];
    if (char === '\\' && !quoted) { current += char + (code[i + 1] ?? ''); i++; continue; }
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === '[') bracket = true;
    else if (!quoted && char === ']') bracket = false;
    if (char === ';' && !quoted && !bracket) { sections.push(current); current = ''; continue; }
    current += char;
  }
  sections.push(current);
  return sections;
}

const cache = new Map<string, Section[]>();
function sectionsOf(code: string): Section[] {
  let sections = cache.get(code);
  if (!sections) {
    sections = splitSections(code || 'General').map(tokenizeSection);
    if (cache.size > 500) cache.clear();
    cache.set(code, sections);
  }
  return sections;
}

/** The sections of a format code (positive; negative; zero; text), each with its tokens, colour and condition. */
export const formatSections = (code: string): readonly FormatSection[] => sectionsOf(code);
/** Whether a format shows dates or times (so a number in that cell reads as a date). */
export const isDateFormat = (code: string) => sectionsOf(code).some(section => section.isDate);
/** Whether a format shows a calendar day (year, month or day), not only a time of day or an elapsed time. */
export const hasCalendarDate = (code: string) => sectionsOf(code).some(section => section.tokens.some(token => token.kind === 'date' && /^[ydm]/i.test(token.part)));

const test = (op: string, a: number, b: number) => op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : op === '>=' ? a >= b : op === '=' ? a === b : a !== b;

/** The section for a number, and whether its own minus sign is already written (sections after the first). */
function pickSection(sections: Section[], value: number): { section: Section; absolute: boolean } {
  const numeric = sections.filter(section => !(section.hasText && !section.tokens.some(t => t.kind === 'digits' || t.kind === 'general' || t.kind === 'date' || t.kind === 'elapsed')));
  const list = numeric.length ? numeric : sections;
  if (list.some(section => section.condition)) {
    for (let index = 0; index < list.length; index++) {
      const section = list[index];
      if (section.condition && test(section.condition.op, value, section.condition.value)) return { section, absolute: index > 0 && value < 0 };
      if (!section.condition && index >= 2) return { section, absolute: value < 0 };
    }
    const fallback = list.find(section => !section.condition) ?? list[list.length - 1];
    return { section: fallback, absolute: false };
  }
  if (value > 0 || list.length === 1) return { section: list[0], absolute: false };
  if (value < 0) return { section: list[1], absolute: true };
  return { section: list[2] ?? list[0], absolute: false };
}

/** Formats a cell value with a format code. `width` is the cell's width in characters (General and fill use it). */
export function formatValue(value: Scalar, code: string, options: { width?: number } = {}): Formatted {
  if (value === null) return { text: '' };
  if (isError(value)) return { text: value.code };
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE' };
  const sections = sectionsOf(code);
  if (typeof value === 'string') {
    const section = sections.length >= 4 ? sections[3] : sections.find(s => s.hasText);
    if (!section) return { text: value };
    return { text: render(section, value, null, options), color: section.color };
  }
  const { section, absolute } = pickSection(sections, value);
  const shown = absolute ? Math.abs(value) : value;
  return { text: render(section, null, shown, options), color: section.color };
}

/** A number as General shows it in a cell about `width` characters wide (11 by default). */
export function generalText(value: number, width = 11): string {
  if (!Number.isFinite(value)) return '#NUM!';
  if (value === 0) return '0';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const room = Math.max(width - sign.length, 5);
  if (abs >= 1e-9 && abs < 10 ** room) {
    const integer = Math.floor(abs).toString();
    const decimals = Math.max(0, room - integer.length - 1);
    const rounded = roundTo(abs, Math.min(decimals, 15 - integer.length + (integer === '0' ? 1 : 0)), 'half');
    if (rounded !== 0) {
      let text = rounded.toFixed(Math.min(decimals, 20)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
      if (text.replace('.', '').replace(/^0+/, '').length > 15) text = String(Number(rounded.toPrecision(15)));
      if (text.length <= room) return sign + text;
    }
  }
  // Scientific: as many mantissa digits as fit beside "E+nn".
  const exponent = Math.floor(Math.log10(abs));
  const exponentText = `E${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`;
  const digits = Math.max(0, Math.min(14, room - exponentText.length - 2));
  let mantissa = roundTo(abs / 10 ** exponent, digits, 'half');
  let e = exponent;
  if (mantissa >= 10) { mantissa /= 10; e += 1; }
  const mantissaText = mantissa.toFixed(digits).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return `${sign}${mantissaText}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
}

function render(section: Section, text: string | null, value: number | null, options: { width?: number }): string {
  if (text !== null) {
    return section.tokens.map(token => token.kind === 'text' ? text : token.kind === 'literal' ? token.text : token.kind === 'space' ? ' ' : token.kind === 'general' ? text : '').join('');
  }
  const n = value as number;
  if (section.tokens.some(token => token.kind === 'general') && !section.tokens.some(t => t.kind === 'digits')) {
    const width = options.width ?? 11;
    return section.tokens.map(token => token.kind === 'general' ? generalText(n, width) : token.kind === 'literal' ? token.text : token.kind === 'space' ? ' ' : '').join('');
  }
  if (section.isDate) return renderDate(section, n);
  if (section.tokens.some(token => token.kind === 'slash') && section.tokens.some(token => token.kind === 'digits')) return renderFraction(section, n);
  return renderNumber(section, n);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function renderDate(section: Section, serial: number): string {
  if (serial < 0 || serial >= 2958466) return '#'.repeat(11);
  const fraction = section.tokens.find(token => token.kind === 'date' && token.part.startsWith('.')) as { part: string } | undefined;
  const fractionDigits = fraction ? fraction.part.length - 1 : 0;
  // Times round to the shown precision: to the second, or to the shown fraction of a second.
  const scale = 86_400 * 10 ** fractionDigits;
  const ticks = Math.round(serial * scale);
  const day = Math.floor(ticks / scale);
  const within = ticks - day * scale;
  const totalSeconds = Math.floor(within / 10 ** fractionDigits);
  const parts = serialParts(day);
  const hours = Math.floor(totalSeconds / 3600), minutes = Math.floor(totalSeconds / 60) % 60, seconds = totalSeconds % 60;
  const twelve = section.tokens.some(token => token.kind === 'ampm');
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  let out = '';
  for (const token of section.tokens) {
    switch (token.kind) {
      case 'literal': out += token.text; break;
      case 'space': out += ' '; break;
      case 'digits': out += token.text.replace(/[#?]/g, '').replace(/0/g, '0'); break;
      case 'point': out += '.'; break;
      case 'comma': out += ','; break;
      case 'slash': out += '/'; break;
      case 'ampm': {
        const pm = hours >= 12;
        out += token.style === 'AM/PM' ? (pm ? 'PM' : 'AM') : token.style === 'am/pm' ? (pm ? 'pm' : 'am') : token.style === 'A/P' ? (pm ? 'P' : 'A') : (pm ? 'p' : 'a');
        break;
      }
      case 'elapsed': {
        const elapsedSeconds = Math.floor(ticks / 10 ** fractionDigits);
        const total = token.unit === 'h' ? Math.floor(elapsedSeconds / 3600) : token.unit === 'm' ? Math.floor(elapsedSeconds / 60) : elapsedSeconds;
        out += pad(total, token.width);
        break;
      }
      case 'date': {
        const p = token.part;
        if (p === 'yy') out += pad(parts.year % 100, 2);
        else if (p === 'yyyy') out += pad(parts.year, 4);
        else if (p === 'm') out += parts.month;
        else if (p === 'mm') out += pad(parts.month, 2);
        else if (p === 'mmm') out += MONTHS[parts.month - 1].slice(0, 3);
        else if (p === 'mmmm') out += MONTHS[parts.month - 1];
        else if (p === 'mmmmm') out += MONTHS[parts.month - 1][0];
        else if (p === 'd') out += parts.day;
        else if (p === 'dd') out += pad(parts.day, 2);
        else if (p === 'ddd') out += DAYS[parts.weekday - 1].slice(0, 3);
        else if (p === 'dddd') out += DAYS[parts.weekday - 1];
        else if (p === 'h' || p === 'hh') { const h = twelve ? (hours % 12 || 12) : hours; out += p === 'hh' ? pad(h, 2) : h; }
        else if (p === 'n') out += minutes;
        else if (p === 'nn') out += pad(minutes, 2);
        else if (p === 's') out += seconds;
        else if (p === 'ss') out += pad(seconds, 2);
        else if (p.startsWith('.')) out += `.${pad(within % 10 ** fractionDigits, fractionDigits)}`;
        break;
      }
      default: break;
    }
  }
  return out;
}

/** Integer digits across placeholder runs split by literals ("(###) ###-####", "##0° 00' 00''"): digits fill from the
 * right, each run pads as its placeholders say, and surplus digits go into the leftmost run. */
function distributeInteger(digits: string, patterns: string[]): string[] {
  let rest = digits === '0' && !patterns.join('').includes('0') ? '' : digits;
  const parts = patterns.map(() => '');
  for (let run = patterns.length - 1; run >= 0; run--) {
    let text = '';
    for (let i = patterns[run].length - 1; i >= 0; i--) {
      const placeholder = patterns[run][i];
      if (rest) { text = rest[rest.length - 1] + text; rest = rest.slice(0, -1); }
      else text = (placeholder === '0' ? '0' : placeholder === '?' ? ' ' : '') + text;
    }
    parts[run] = text;
  }
  parts[0] = rest + parts[0];
  return parts;
}
/** Digits into placeholders, left to right; surplus integer digits go before the first placeholder. */
function fillInteger(digits: string, pattern: string, group: boolean): string {
  const required = pattern.length;
  let body = digits === '0' && !pattern.includes('0') ? '' : digits;
  // Pad to the placeholders: "0" pads with zeros, "?" with spaces, "#" with nothing.
  const pads: string[] = [];
  for (let i = 0; i < required - body.length; i++) {
    const placeholder = pattern[i];
    pads.push(placeholder === '0' ? '0' : placeholder === '?' ? ' ' : '');
  }
  let text = pads.join('') + body;
  if (group) {
    const lead = text.match(/^[ ]*/)![0];
    const core = text.slice(lead.length);
    text = lead + core.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  return text;
}
function fillDecimals(digits: string, pattern: string): string {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const placeholder = pattern[i];
    const digit = digits[i] ?? '0';
    out += digit;
    if (placeholder !== '0') {
      // Trailing zeros under # disappear, under ? become spaces.
      const restZero = digits.slice(i).replace(/0+$/, '') === '' ;
      if (restZero) {
        out = out.slice(0, -1);
        out += pattern.slice(i).replace(/#/g, '').replace(/\?/g, ' ').replace(/0/g, '0');
        break;
      }
    }
  }
  return out;
}

function renderNumber(section: Section, n: number): string {
  const tokens = section.tokens;
  const percent = tokens.filter(token => token.kind === 'percent').length;
  let value = n * 100 ** percent;
  const exponentAt = tokens.findIndex(token => token.kind === 'exponent');
  const pointAt = tokens.findIndex(token => token.kind === 'point');
  const digitIndexes = tokens.map((token, index) => token.kind === 'digits' ? index : -1).filter(index => index >= 0);
  if (!digitIndexes.length) {
    // A format with no digits ("\"Yes\"", "-"): literals only, with the sign when negative and in the first section.
    return (n < 0 ? '-' : '') + tokens.map(token => token.kind === 'literal' ? token.text : token.kind === 'space' ? ' ' : token.kind === 'percent' ? '%' : '').join('');
  }
  const mantissaEnd = exponentAt >= 0 ? exponentAt : tokens.length;
  const integerTokens = digitIndexes.filter(index => index < mantissaEnd && (pointAt < 0 || index < pointAt));
  const decimalTokens = digitIndexes.filter(index => index < mantissaEnd && pointAt >= 0 && index > pointAt);
  const exponentTokens = exponentAt >= 0 ? digitIndexes.filter(index => index > exponentAt) : [];
  const integerPattern = integerTokens.map(index => (tokens[index] as { text: string }).text).join('');
  const decimalPattern = decimalTokens.map(index => (tokens[index] as { text: string }).text).join('');
  // A comma between integer placeholders groups thousands; commas after the last integer placeholder scale by 1000.
  const lastInteger = integerTokens.length ? integerTokens[integerTokens.length - 1] : -1;
  const firstInteger = integerTokens.length ? integerTokens[0] : -1;
  let group = false, scale = 0;
  const lastMantissaDigit = Math.max(lastInteger, decimalTokens.length ? decimalTokens[decimalTokens.length - 1] : -1);
  tokens.forEach((token, index) => {
    if (token.kind !== 'comma' || index >= mantissaEnd || lastInteger < 0) return;
    if (index > firstInteger && index < lastInteger) group = true;
    else if (index > lastInteger && ((pointAt >= 0 && index < pointAt) || index > lastMantissaDigit)) scale++;
  });
  // A comma inside a digit run ("#,##0") splits it into two digit tokens with a comma between; detect that too.
  if (!group && integerTokens.length > 1) group = tokens.slice(firstInteger, lastInteger).some(token => token.kind === 'comma');
  value /= 1000 ** scale;
  const negative = value < 0;
  value = Math.abs(value);

  let integerText: string, decimalText = '', exponentText = '', wholeDigits = '0';
  if (exponentAt >= 0) {
    const exponentPattern = exponentTokens.map(index => (tokens[index] as { text: string }).text).join('');
    // Engineering notation: "##0.0E+0" keeps the exponent a multiple of the integer placeholders; otherwise the
    // mantissa has as many integer digits as there are "0" placeholders ("00.0E+0" shows 12.3E+3).
    const places = Math.max(1, integerPattern.length);
    const step = integerPattern.includes('#') && places > 1 ? places : 1;
    const leading = step > 1 ? 1 : Math.max(1, (integerPattern.match(/0/g) ?? []).length);
    const magnitude = value === 0 ? 0 : Math.floor(Math.log10(value));
    let exponent = step > 1 ? Math.floor(magnitude / step) * step : magnitude - (leading - 1);
    let mantissa = value === 0 ? 0 : roundTo(value / 10 ** exponent, decimalPattern.length, 'half');
    const ceiling = 10 ** (step > 1 ? step : leading);
    if (mantissa >= ceiling) { mantissa = roundTo(mantissa / 10 ** step, decimalPattern.length, 'half'); exponent += step; }
    const [whole, fraction = ''] = mantissa.toFixed(decimalPattern.length).split('.');
    wholeDigits = whole;
    integerText = fillInteger(whole, integerPattern || '0', false);
    decimalText = fillDecimals(fraction, decimalPattern);
    const sign = exponent < 0 ? '-' : (tokens[exponentAt] as { sign: string }).sign === '+' ? '+' : '';
    exponentText = `${sign}${String(Math.abs(exponent)).padStart(exponentPattern.replace(/[#?]/g, '').length || 1, '0')}`;
  } else {
    const rounded = roundTo(value, decimalPattern.length, 'half');
    const [whole, fraction = ''] = rounded.toFixed(decimalPattern.length).split('.');
    wholeDigits = whole;
    integerText = fillInteger(whole, integerPattern, group);
    decimalText = fillDecimals(fraction, decimalPattern);
  }
  const roundedZero = Number(integerText.replace(/[^0-9]/g, '') || '0') === 0 && Number(decimalText.replace(/[^0-9]/g, '') || '0') === 0;

  // Integer runs split by literals (not by a grouping comma) each take their own digits.
  const splitRuns = !group && integerTokens.length > 1;
  const integerParts = splitRuns ? distributeInteger(wholeDigits, integerTokens.map(index => (tokens[index] as { text: string }).text)) : [];
  let out = '';
  let integerWritten = false, decimalWritten = false, exponentWritten = false;
  tokens.forEach((token, index) => {
    switch (token.kind) {
      case 'literal': out += token.text; break;
      case 'space': out += ' '; break;
      case 'fill': break;
      case 'percent': out += '%'; break;
      case 'point': out += '.'; break;
      case 'comma': break;
      case 'exponent': out += 'E'; break;
      case 'digits':
        if (splitRuns && integerTokens.includes(index)) out += integerParts[integerTokens.indexOf(index)];
        else if (integerTokens.includes(index)) { if (!integerWritten) { out += integerText; integerWritten = true; } }
        else if (decimalTokens.includes(index)) { if (!decimalWritten) { out += decimalText; decimalWritten = true; } }
        else if (exponentTokens.includes(index)) { if (!exponentWritten) { out += exponentText; exponentWritten = true; } }
        break;
      default: break;
    }
  });
  // "0." with no decimal placeholders keeps its point, as the suites show "12."; a point with nothing after stays.
  return (negative && !roundedZero ? '-' : '') + out;
}

/** A fraction: "# ?/?" (denominator up to 9), "# ??/??" (up to 99), "?/8" (fixed denominator). */
function renderFraction(section: Section, n: number): string {
  const tokens = section.tokens;
  const slashAt = tokens.findIndex(token => token.kind === 'slash');
  const before = tokens.slice(0, slashAt).map((token, index) => ({ token, index })).filter(item => item.token.kind === 'digits');
  const after = tokens.slice(slashAt + 1).map((token, index) => ({ token, index: index + slashAt + 1 })).filter(item => item.token.kind === 'digits');
  const denominatorToken = after[0];
  const numeratorToken = before[before.length - 1];
  const wholeToken = before.length > 1 ? before[0] : null;
  const negative = n < 0;
  let value = Math.abs(n);
  let whole = 0;
  if (wholeToken) { whole = Math.floor(value); value -= whole; }
  const denominatorText = denominatorToken ? (denominatorToken.token as { text: string }).text : '?';
  let numerator: number, denominator: number;
  if (/^\d+$/.test(denominatorText)) {
    denominator = Number(denominatorText);
    numerator = Math.round(value * denominator);
  } else {
    const limit = 10 ** denominatorText.length - 1;
    [numerator, denominator] = bestFraction(value, limit);
  }
  if (wholeToken && numerator === denominator) { whole += 1; numerator = 0; }
  const numeratorPattern = numeratorToken ? (numeratorToken.token as { text: string }).text : '?';
  let out = '';
  const showFraction = numerator !== 0 || !wholeToken;
  tokens.forEach((token, index) => {
    if (wholeToken && index === wholeToken.index) { out += whole === 0 && showFraction ? fillInteger('', (token as { text: string }).text.replace(/0/g, '?').replace(/#/g, ''), false) : String(whole); return; }
    if (numeratorToken && index === numeratorToken.index) { out += showFraction ? String(numerator).padStart(numeratorPattern.length, ' ') : ' '.repeat(numeratorPattern.length); return; }
    if (denominatorToken && index === denominatorToken.index) { out += showFraction ? (/^\d+$/.test(denominatorText) ? String(denominator) : String(denominator).padEnd(denominatorText.length, ' ')) : ' '.repeat(denominatorText.length); return; }
    if (token.kind === 'slash') { out += showFraction ? '/' : ' '; return; }
    if (token.kind === 'literal') out += token.text;
    else if (token.kind === 'space') out += ' ';
  });
  if (wholeToken && whole === 0 && !showFraction) out = out.replace(/^\s*/, '0');
  return (negative && (whole !== 0 || numerator !== 0) ? '-' : '') + out.replace(/\s+$/, match => match);
}
/** The closest fraction with a denominator up to `limit` (Stern–Brocot / continued fractions). */
function bestFraction(value: number, limit: number): [number, number] {
  if (value === 0) return [0, 1];
  let [h0, h1, k0, k1] = [0, 1, 1, 0];
  let x = value;
  for (let i = 0; i < 64; i++) {
    const a = Math.floor(x);
    const h2 = a * h1 + h0, k2 = a * k1 + k0;
    if (k2 > limit) {
      // The best semiconvergent within the limit.
      const t = Math.floor((limit - k0) / k1);
      const hs = t * h1 + h0, ks = t * k1 + k0;
      return Math.abs(hs / ks - value) < Math.abs(h1 / k1 - value) ? [hs, ks] : [h1, k1];
    }
    [h0, h1, k0, k1] = [h1, h2, k1, k2];
    if (Math.abs(x - a) < 1e-12) break;
    x = 1 / (x - a);
  }
  return [h1, k1];
}

/** The seconds of a serial (used by the grid to show times without formats). */
export const timeOfDay = (serial: number) => serialSeconds(serial);
