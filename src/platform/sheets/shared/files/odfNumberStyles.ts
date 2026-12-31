import { formatSections, type FormatSection, type FormatToken } from '../format';
import { xmlAttrNs, xmlChildren, xmlEscapeText, type XmlElement } from '../xml';
import { ODF } from './odf';

/** Number formats between our format codes and OpenDocument data styles (ODF 1.3 Part 3, 16.29), F-407 C1b. A data
 * style is a list of parts (number, fraction, scientific number, date and time parts, text, currency symbol); other
 * sections of a code (negative, zero, text) are separate styles chosen by style:map conditions. Written from the
 * published standard. */

export type DataStyleLookup = (name: string) => XmlElement | undefined;
export type ReadCode = { code: string; approximate: boolean };

const NAMED_COLORS: Array<[string, number, number, number]> = [
  ['Black', 0, 0, 0], ['Blue', 0, 0, 255], ['Cyan', 0, 255, 255], ['Green', 0, 255, 0], ['Magenta', 255, 0, 255], ['Red', 255, 0, 0], ['White', 255, 255, 255], ['Yellow', 255, 255, 0],
];
const CURRENCY_CODES: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR', '₩': 'KRW', '₽': 'RUB', '₺': 'TRY', '₪': 'ILS', '₫': 'VND', '฿': 'THB', '₱': 'PHP', '₴': 'UAH' };
const CURRENCY_SYMBOLS = /[$€£¥₹₩₽₺₪₫฿₱₴]/;

const attr = (element: XmlElement, ns: string, local: string) => xmlAttrNs(element, ns, local);
const numberAttr = (element: XmlElement, local: string): number | undefined => {
  const text = attr(element, ODF.number, local) ?? attr(element, ODF.loext, local);
  if (text === undefined || text === '') return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
};
const isLong = (element: XmlElement) => attr(element, ODF.number, 'style') === 'long';
const quoted = (text: string) => text.split('"').map(part => (part ? `"${part}"` : '')).join('\\"');

// ---------- reading: a data style as a format code ----------
/** A data style (by name) as our format code; undefined for a style that adds nothing (a boolean style) or a name not
 * found. `approximate` reports parts a code cannot say (a quarter, a week number, a colour outside the code's palette). */
export function dataStyleCode(name: string, lookup: DataStyleLookup): ReadCode | undefined {
  const main = lookup(name);
  if (!main || main.local === 'boolean-style') return undefined;
  const state = { approximate: false };
  const mainCode = sectionCode(main, state);
  const maps = xmlChildren(main, 'map', ODF.style).map(map => ({ condition: conditionOf(attr(map, ODF.style, 'condition')), style: lookup(attr(map, ODF.style, 'apply-style-name') ?? '') }))
    .filter((map): map is { condition: string; style: XmlElement } => map.condition !== null && map.style !== undefined && map.style !== main);
  if (!maps.length) return { code: mainCode, approximate: state.approximate };
  const codes = maps.map(map => sectionCode(map.style, state));
  const conditions = maps.map(map => map.condition).join(' ');
  const text = main.local === 'text-style';
  let code: string;
  if (!text && conditions === '>=0') code = `${codes[0]};${mainCode}`;
  else if (!text && conditions === '>0 <0') code = `${codes[0]};${codes[1]};${mainCode}`;
  else if (text && conditions === '>0 <0 =0') code = `${codes.join(';')};${mainCode}`;
  else if (text && conditions === '>=0 <0') code = `${codes[0]};${codes[1]};${codes[0]};${mainCode}`;
  else {
    // Other conditions are written as the code's own conditions; a code holds two besides its last section.
    if (maps.length > 2) state.approximate = true;
    code = `${maps.slice(0, 2).map((map, index) => `[${map.condition}]${codes[index]}`).join(';')};${mainCode}`;
  }
  return { code, approximate: state.approximate };
}

/** "value()>=0" as ">=0"; null for a condition a code cannot hold. */
function conditionOf(text: string | undefined): string | null {
  const match = /^\s*value\(\)\s*(<=|>=|<>|!=|==|<|>|=)\s*(-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?)\s*$/.exec(text ?? '');
  if (!match) return null;
  const op = match[1] === '!=' ? '<>' : match[1] === '==' ? '=' : match[1];
  return `${op}${Number(match[2])}`;
}

/** One data style's own parts as one section of a code (its maps are read by the caller). */
function sectionCode(style: XmlElement, state: { approximate: boolean }): string {
  const kind = style.local;
  const elapsed = kind === 'time-style' && attr(style, ODF.number, 'truncate-on-overflow') === 'false';
  let elapsedWritten = false, color = '', out = '';
  for (const child of style.children) {
    if (child.ns === ODF.style && child.local === 'text-properties') { const value = attr(child, ODF.fo, 'color'); if (value) color = colorCode(value, state); continue; }
    if (child.ns !== ODF.number && child.ns !== ODF.loext) continue;
    const long = isLong(child);
    switch (child.local) {
      case 'text': out += literalCode(child.text, kind); break;
      case 'text-content': out += '@'; break;
      case 'currency-symbol': { const symbol = child.text.trim(); out += symbol === '$' || !CURRENCY_SYMBOLS.test(symbol) || symbol.length > 1 ? quoted(symbol) : symbol; break; }
      case 'fill-character': out += `*${child.text[0] ?? ' '}`; break;
      case 'number': out += numberCode(child, state); break;
      case 'scientific-number': out += scientificCode(child, state); break;
      case 'fraction': out += fractionCode(child); break;
      case 'day': out += long ? 'dd' : 'd'; break;
      case 'month': out += attr(child, ODF.number, 'textual') === 'true' ? (long ? 'mmmm' : 'mmm') : long ? 'mm' : 'm'; break;
      case 'year': out += long ? 'yyyy' : 'yy'; break;
      case 'day-of-week': out += long ? 'dddd' : 'ddd'; break;
      case 'hours': case 'minutes': case 'seconds': {
        const letter = child.local === 'hours' ? 'h' : child.local === 'minutes' ? 'm' : 's';
        let part = long ? `${letter}${letter}` : letter;
        if (elapsed && !elapsedWritten) { part = `[${part}]`; elapsedWritten = true; }
        const places = letter === 's' ? numberAttr(child, 'decimal-places') ?? 0 : 0;
        out += places > 0 ? `${part}.${'0'.repeat(places)}` : part;
        break;
      }
      case 'am-pm': out += 'AM/PM'; break;
      case 'era': case 'quarter': case 'week-of-year': state.approximate = true; break;
      default: break;
    }
  }
  return `${color}${out}`;
}

/** Literal text in a code: unquoted where the code reads those characters as themselves, else quoted. */
function literalCode(text: string, kind: string): string {
  if (!text) return '';
  if (kind === 'percentage-style' && text.includes('%')) return text.split('%').map(part => literalCode(part, 'number-style')).join('%');
  const plain = kind === 'date-style' || kind === 'time-style' ? /^[-/.,: ()]+$/ : /^[- ():+]+$/;
  return plain.test(text) ? text : quoted(text);
}

function colorCode(value: string, state: { approximate: boolean }): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim());
  if (!match) return '';
  const [r, g, b] = [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)];
  let best = NAMED_COLORS[0], distance = Infinity;
  for (const color of NAMED_COLORS) {
    const d = (color[1] - r) ** 2 + (color[2] - g) ** 2 + (color[3] - b) ** 2;
    if (d < distance) { best = color; distance = d; }
  }
  if (distance > 0) state.approximate = true;
  return `[${best[0]}]`;
}

function numberCode(element: XmlElement, state: { approximate: boolean }): string {
  const places = numberAttr(element, 'decimal-places');
  const minPlaces = Math.min(numberAttr(element, 'min-decimal-places') ?? places ?? 0, places ?? 0);
  const minInteger = numberAttr(element, 'min-integer-digits') ?? 0;
  const grouping = attr(element, ODF.number, 'grouping') === 'true';
  const factor = numberAttr(element, 'display-factor') ?? 1;
  const embedded = xmlChildren(element, 'embedded-text', ODF.number).map(item => ({ position: numberAttr(item, 'position') ?? 0, text: item.text }));
  if (attr(element, ODF.number, 'decimal-replacement') !== undefined) state.approximate = true;
  // No decimal places at all: the general format, as many decimals as the value needs.
  if (places === undefined && !grouping && !embedded.length && factor === 1 && minInteger <= 1) return 'General';
  let integer = grouping ? `${'#'.repeat(Math.max(0, 4 - minInteger))}${'0'.repeat(minInteger)}` : minInteger ? '0'.repeat(minInteger) : '#';
  for (const item of [...embedded].sort((a, b) => a.position - b.position).reverse()) {
    while (item.position > (integer.match(/[0#?]/g) ?? []).length) integer = `#${integer}`;
    let seen = 0, at = integer.length;
    while (at > 0 && seen < item.position) { at--; if (/[0#?]/.test(integer[at])) seen++; }
    integer = `${integer.slice(0, at)}${literalCode(item.text, 'number-style')}${integer.slice(at)}`;
  }
  if (grouping) {
    // One comma between the last four digit places says "grouped".
    let seen = 0, at = integer.length;
    while (at > 0 && seen < 3) { at--; if (/[0#?]/.test(integer[at])) seen++; }
    integer = `${integer.slice(0, at)},${integer.slice(at)}`;
  }
  const decimals = places === undefined ? '.##########' : places > 0 ? `.${'0'.repeat(minPlaces)}${'#'.repeat(places - minPlaces)}` : '';
  const thousands = Math.round(Math.log(factor) / Math.log(1000));
  if (factor !== 1 && 1000 ** thousands !== factor) state.approximate = true;
  return `${integer}${decimals}${','.repeat(Math.max(0, thousands))}`;
}

function scientificCode(element: XmlElement, state: { approximate: boolean }): string {
  const places = numberAttr(element, 'decimal-places') ?? 0;
  const minInteger = Math.max(1, numberAttr(element, 'min-integer-digits') ?? 1);
  const minExponent = Math.max(1, numberAttr(element, 'min-exponent-digits') ?? 1);
  if (numberAttr(element, 'exponent-interval') !== undefined && numberAttr(element, 'exponent-interval') !== 1) state.approximate = true;
  const sign = attr(element, ODF.number, 'forced-exponent-sign') === 'false' ? 'E-' : 'E+';
  return `${'0'.repeat(minInteger)}${places ? `.${'0'.repeat(places)}` : ''}${sign}${'0'.repeat(minExponent)}`;
}

function fractionCode(element: XmlElement): string {
  const whole = attr(element, ODF.number, 'min-integer-digits');
  const numerator = Math.max(1, numberAttr(element, 'min-numerator-digits') ?? 1);
  const denominator = Math.max(1, numberAttr(element, 'min-denominator-digits') ?? 1);
  const fixed = numberAttr(element, 'denominator-value');
  const wholePart = whole === undefined ? '' : `${Number(whole) > 0 ? '0'.repeat(Number(whole)) : '#'} `;
  return `${wholePart}${'?'.repeat(numerator)}/${fixed ? String(fixed) : '?'.repeat(denominator)}`;
}

// ---------- writing: a format code as data styles ----------
export type ValueType = 'float' | 'percentage' | 'currency' | 'date' | 'time';
export type WrittenDataStyle = {
  /** The data styles, sub-styles first; the last one carries the name given. */
  xml: string;
  /** The office:value-type a number shown with this format is written as. */
  valueType: ValueType;
  /** For a currency format: the ISO 4217 code of its symbol, when known. */
  currency?: string;
  /** Parts the data style cannot say exactly (a space as wide as a character, an engineering exponent). */
  approximate: boolean;
};

type Kind = 'number-style' | 'currency-style' | 'percentage-style' | 'date-style' | 'time-style' | 'text-style';

/** A format code as ODF data styles named `name` (and `name`P0, P1, P2 for its other sections); null for General. */
export function writeDataStyle(code: string, name: string): WrittenDataStyle | null {
  if (!code || /^general$/i.test(code.trim())) return null;
  const sections = [...formatSections(code)];
  const state = { approximate: false };
  const lastIsText = sections.length > 1 && sectionKind(sections[sections.length - 1]) === 'text-style';
  const numeric = lastIsText ? sections.slice(0, -1) : sections;
  const xml: string[] = [];
  const maps: Array<{ condition: string; name: string }> = [];
  const sub = (section: FormatSection, condition: string) => {
    const subName = `${name}P${maps.length}`;
    xml.push(sectionStyle(section, subName, '', state).xml);
    maps.push({ condition, name: subName });
  };
  let main: FormatSection;
  const explicit = numeric.some(section => section.condition);
  if (lastIsText) {
    // Numbers in a code ending with a text section: positive, negative and zero sections, filled as the code reads them.
    const [positive, negative, zero] = numeric;
    sub(positive, '>0');
    sub(negative ?? withMinus(positive), '<0');
    sub(zero ?? positive, '=0');
    main = sections[sections.length - 1];
  } else if (explicit && numeric.length > 1) {
    numeric.slice(0, -1).forEach((section, index) => sub(section, section.condition ? `${section.condition.op}${section.condition.value}` : index === 0 ? '>=0' : '<0'));
    main = numeric[numeric.length - 1];
  } else if (numeric.length === 1) main = numeric[0];
  else if (numeric.length === 2) { sub(numeric[0], '>=0'); main = numeric[1]; }
  else { sub(numeric[0], '>0'); sub(numeric[1], '<0'); main = numeric[2]; }
  const mapXml = maps.map(map => `<style:map style:condition="value()${xmlEscapeText(map.condition).replace(/"/g, '&quot;')}" style:apply-style-name="${map.name}"/>`).join('');
  const written = sectionStyle(main, name, mapXml, state);
  xml.push(written.xml);
  const first = sectionStyle(numeric[0], '', '', { approximate: false });
  return { xml: xml.join(''), valueType: first.valueType, ...(first.currency ? { currency: first.currency } : {}), approximate: state.approximate };
}

/** A copy of a section that shows a minus sign first (a code's first section serves negative numbers this way). */
const withMinus = (section: FormatSection): FormatSection => ({ ...section, tokens: [{ kind: 'literal', text: '-' }, ...section.tokens] });

function sectionKind(section: FormatSection): Kind {
  const tokens = section.tokens;
  if (section.isDate) return tokens.some(token => token.kind === 'date' && /^[ydm]/.test(token.part)) ? 'date-style' : 'time-style';
  const numbers = tokens.some(token => token.kind === 'digits' || token.kind === 'general' || token.kind === 'point');
  if (tokens.some(token => token.kind === 'text') && !numbers) return 'text-style';
  if (!numbers && !tokens.some(token => token.kind === 'percent')) return 'text-style';
  if (tokens.some(token => token.kind === 'percent')) return 'percentage-style';
  if (tokens.some(token => token.kind === 'literal' && CURRENCY_SYMBOLS.test(token.text))) return 'currency-style';
  return 'number-style';
}

/** Elements of a style, with neighbouring text joined (a style holds one text element between its other parts). */
class Parts {
  private items: string[] = [];
  private text = '';
  addText(text: string) { this.text += text; }
  add(xml: string) { this.flush(); this.items.push(xml); }
  flush() { if (this.text) { this.items.push(`<number:text>${xmlEscapeText(this.text)}</number:text>`); this.text = ''; } }
  get xml() { this.flush(); return this.items.join(''); }
}

function sectionStyle(section: FormatSection, name: string, maps: string, state: { approximate: boolean }): { xml: string; valueType: ValueType; currency?: string } {
  const kind = sectionKind(section);
  const tokens = section.tokens;
  const parts = new Parts();
  let currency: string | undefined;
  const literal = (text: string) => {
    if (kind !== 'currency-style') { parts.addText(text); return; }
    // The currency symbol is its own part; the text around it stays text.
    for (const piece of text.split(/([$€£¥₹₩₽₺₪₫฿₱₴])/)) {
      if (!piece) continue;
      if (CURRENCY_SYMBOLS.test(piece) && piece.length === 1) { currency ??= CURRENCY_CODES[piece]; parts.add(`<number:currency-symbol>${xmlEscapeText(piece)}</number:currency-symbol>`); }
      else parts.addText(piece);
    }
  };
  const other = (token: FormatToken) => {
    switch (token.kind) {
      case 'literal': literal(token.text); break;
      case 'space': parts.addText(' '); if (token.char !== ' ') state.approximate = true; break;
      case 'fill': parts.add(`<number:fill-character>${xmlEscapeText(token.char)}</number:fill-character>`); break;
      case 'percent': parts.addText('%'); break;
      case 'comma': parts.addText(','); break;
      case 'point': parts.addText('.'); break;
      case 'slash': parts.addText('/'); break;
      case 'text': if (kind === 'text-style') parts.add('<number:text-content/>'); break;
      default: break;
    }
  };
  if (kind === 'date-style' || kind === 'time-style') {
    const items: string[] = [];
    let text = '', secondsAt = -1;
    const push = (xml: string) => { if (text) { items.push(`<number:text>${xmlEscapeText(text)}</number:text>`); text = ''; } items.push(xml); };
    for (const token of tokens) {
      switch (token.kind) {
        case 'date': {
          // Fractions of a second (".00") belong to the seconds before them.
          if (token.part.startsWith('.')) { if (secondsAt >= 0) items[secondsAt] = items[secondsAt].replace('/>', ` number:decimal-places="${token.part.length - 1}"/>`); break; }
          const element = dateElement(token.part);
          if (element) { push(element); if (token.part[0] === 's') secondsAt = items.length - 1; }
          break;
        }
        case 'elapsed': push(`<number:${token.unit === 'h' ? 'hours' : token.unit === 'm' ? 'minutes' : 'seconds'}${token.width > 1 ? ' number:style="long"' : ''}/>`); if (token.unit === 's') secondsAt = items.length - 1; break;
        case 'ampm': push('<number:am-pm/>'); break;
        case 'literal': text += token.text; break;
        case 'space': text += ' '; break;
        case 'comma': text += ','; break;
        case 'point': text += '.'; break;
        case 'slash': text += '/'; break;
        case 'percent': text += '%'; break;
        case 'digits': text += token.text.replace(/[#?]/g, ''); break;
        case 'fill': push(`<number:fill-character>${xmlEscapeText(token.char)}</number:fill-character>`); break;
        default: break;
      }
    }
    if (text) items.push(`<number:text>${xmlEscapeText(text)}</number:text>`);
    const elapsed = tokens.some(token => token.kind === 'elapsed');
    const head = `<number:${kind} style:name="${name}"${elapsed ? ' number:truncate-on-overflow="false"' : ''}>`;
    return { xml: `${head}${colorXml(section)}${items.join('')}${maps}</number:${kind}>`, valueType: kind === 'date-style' ? 'date' : 'time' };
  }
  if (kind === 'text-style') {
    tokens.forEach(other);
    return { xml: `<number:text-style style:name="${name}">${colorXml(section)}${parts.xml}${maps}</number:text-style>`, valueType: 'float' };
  }
  // A number: the part from the first digit place to the last, with text before and after.
  const first = tokens.findIndex(token => token.kind === 'digits' || token.kind === 'general' || token.kind === 'point');
  let last = -1;
  tokens.forEach((token, index) => { if (token.kind === 'digits' || token.kind === 'general') last = index; });
  while (tokens[last + 1]?.kind === 'comma') last++;
  tokens.slice(0, first).forEach(other);
  parts.add(numberElement(tokens.slice(first, last + 1), state));
  tokens.slice(last + 1).forEach(other);
  const valueType: ValueType = kind === 'percentage-style' ? 'percentage' : kind === 'currency-style' ? 'currency' : 'float';
  return { xml: `<number:${kind} style:name="${name}">${colorXml(section)}${parts.xml}${maps}</number:${kind}>`, valueType, ...(currency ? { currency } : {}) };
}

function colorXml(section: FormatSection): string {
  return section.color ? `<style:text-properties fo:color="${section.color}"/>` : '';
}

function dateElement(part: string): string | null {
  switch (part) {
    case 'd': return '<number:day/>';
    case 'dd': return '<number:day number:style="long"/>';
    case 'ddd': return '<number:day-of-week/>';
    case 'dddd': return '<number:day-of-week number:style="long"/>';
    case 'm': return '<number:month/>';
    case 'mm': return '<number:month number:style="long"/>';
    case 'mmm': case 'mmmmm': return '<number:month number:textual="true"/>';
    case 'mmmm': return '<number:month number:style="long" number:textual="true"/>';
    case 'yy': return '<number:year/>';
    case 'yyyy': return '<number:year number:style="long"/>';
    case 'h': return '<number:hours/>';
    case 'hh': return '<number:hours number:style="long"/>';
    case 'n': return '<number:minutes/>';
    case 'nn': return '<number:minutes number:style="long"/>';
    case 's': return '<number:seconds/>';
    case 'ss': return '<number:seconds number:style="long"/>';
    default: return null;
  }
}

/** The number part of a section: plain (with grouping, decimals, a display factor and text inside the digits), a
 * fraction, or a scientific number. */
function numberElement(tokens: FormatToken[], state: { approximate: boolean }): string {
  if (tokens.some(token => token.kind === 'general')) return '<number:number number:min-integer-digits="1"/>';
  const slash = tokens.findIndex(token => token.kind === 'slash');
  if (slash > 0) {
    const numerator = tokens[slash - 1], denominator = tokens[slash + 1];
    const wholeToken = tokens[slash - 3];
    const whole = wholeToken?.kind === 'digits' && tokens[slash - 2]?.kind === 'literal' ? wholeToken.text : null;
    const numeratorDigits = numerator?.kind === 'digits' ? numerator.text.length : 1;
    const denominatorText = denominator?.kind === 'digits' ? denominator.text : '?';
    const fixed = /^[1-9]\d*$/.test(denominatorText) ? ` number:denominator-value="${denominatorText}"` : ` number:min-denominator-digits="${denominatorText.length}"`;
    return `<number:fraction${whole !== null ? ` number:min-integer-digits="${(whole.match(/0/g) ?? []).length}"` : ''} number:min-numerator-digits="${numeratorDigits}"${fixed}/>`;
  }
  let integer = '', decimals = '', exponent = '', grouping = false, thousands = 0, afterPoint = false, afterExponent = false, forcedSign = true;
  const embedded: Array<{ after: number; text: string }> = [];
  tokens.forEach((token, index) => {
    switch (token.kind) {
      case 'digits': if (afterExponent) exponent += token.text; else if (afterPoint) decimals += token.text; else integer += token.text; break;
      case 'point': afterPoint = true; break;
      case 'exponent': afterExponent = true; forcedSign = token.sign === '+'; break;
      case 'comma': if (!afterPoint && tokens[index + 1]?.kind === 'digits') grouping = true; else thousands++; break;
      case 'literal': case 'space': if (!afterPoint && !afterExponent) embedded.push({ after: integer.length, text: token.kind === 'literal' ? token.text : ' ' }); else state.approximate = true; break;
      default: break;
    }
  });
  const minInteger = (integer.match(/0/g) ?? []).length;
  if (afterExponent) {
    if (integer.includes('#')) state.approximate = true;
    return `<number:scientific-number number:decimal-places="${decimals.length}" number:min-integer-digits="${Math.max(1, minInteger)}" number:min-exponent-digits="${Math.max(1, exponent.length)}"${forcedSign ? '' : ' number:forced-exponent-sign="false"'}/>`;
  }
  const places = decimals.length, minPlaces = (decimals.match(/0/g) ?? []).length;
  const factor = thousands ? ` number:display-factor="${1000 ** thousands}"` : '';
  const texts = embedded.map(item => `<number:embedded-text number:position="${integer.length - item.after}">${xmlEscapeText(item.text)}</number:embedded-text>`).join('');
  const head = `<number:number number:decimal-places="${places}"${minPlaces !== places ? ` number:min-decimal-places="${minPlaces}"` : ''} number:min-integer-digits="${minInteger}"${grouping ? ' number:grouping="true"' : ''}${factor}`;
  return texts ? `${head}>${texts}</number:number>` : `${head}/>`;
}
