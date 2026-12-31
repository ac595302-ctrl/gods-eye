import type { PackageParts } from '../../../studio/originals/shared/packageParts';
import type { CellStyle, SheetDocument } from '../sheetDocument';
import { applyXmlEdits, xmlChild, xmlChildren, xmlEscapeAttr, xmlTagWith, xmlTree, type XmlEdit, type XmlSourceElement } from '../xml';
import { BUILT_IN_FORMATS, builtInFormatId, NS } from './spreadsheetMl';

/** The cell formats of a workbook that is saved back into itself (21 Dec 2026): the file's own formats stay as they are,
 * with everything our Sheet does not know (gradients, protection, named styles, theme colours), and a look a person
 * made is added after them. It starts from the cell's own format, so only what the person changed is written anew. */

/** A value as text with its fields in one order, so two equal values always give the same text. */
export const stableKey = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => `${JSON.stringify(key)}:${stableKey(item)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
};

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const EMPTY = `${HEAD}<styleSheet xmlns="${NS.main}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`;
/** The styles part's sections in the order the format asks for. */
const SECTIONS = ['numFmts', 'fonts', 'fills', 'borders', 'cellStyleXfs', 'cellXfs', 'cellStyles', 'dxfs', 'tableStyles', 'colors', 'extLst'];
const FONT_ORDER = ['b', 'i', 'strike', 'condense', 'extend', 'outline', 'shadow', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme'];
const argb = (color: string) => `rgb="FF${color.slice(1).toUpperCase()}"`;

export class XlsxStylePatch {
  private readonly text: string;
  private readonly root: XmlSourceElement;
  private readonly added: Record<'numFmts' | 'fonts' | 'fills' | 'borders' | 'cellXfs' | 'dxfs', string[]> = { numFmts: [], fonts: [], fills: [], borders: [], cellXfs: [], dxfs: [] };
  private readonly known = new Map<string, number>();
  private readonly numbers = new Map<string, number>();
  private nextNumber = 164;

  constructor(private readonly parts: PackageParts, private readonly path: string, private readonly font: SheetDocument['font']) {
    this.text = parts.text(path) ?? EMPTY;
    this.root = xmlTree(this.text);
    for (const item of xmlChildren(xmlChild(this.root, 'numFmts'), 'numFmt')) {
      const id = Number(item.attrs.numFmtId);
      if (item.attrs.formatCode !== undefined && !this.numbers.has(item.attrs.formatCode)) this.numbers.set(item.attrs.formatCode, id);
      this.nextNumber = Math.max(this.nextNumber, id + 1);
    }
    // What the file has already is used again, so saving many times does not make its styles grow.
    for (const name of ['fonts', 'fills', 'borders', 'cellXfs', 'dxfs'] as const) this.section(name)?.children.forEach((child, id) => { const key = `${name}\u0000${this.slice(child)}`; if (!this.known.has(key)) this.known.set(key, id); });
  }
  private section(name: string) { return xmlChild(this.root, name); }
  private count(name: 'fonts' | 'fills' | 'borders' | 'cellXfs' | 'dxfs') { return (this.section(name)?.children.length ?? 0) + this.added[name].length; }
  private slice(element: XmlSourceElement) { return this.text.slice(element.start, element.end); }
  private add(name: 'fonts' | 'fills' | 'borders' | 'cellXfs' | 'dxfs', xml: string): number {
    const key = `${name}\u0000${xml}`;
    let id = this.known.get(key);
    if (id === undefined) { id = this.count(name); this.added[name].push(xml); this.known.set(key, id); }
    return id;
  }
  /** The number of a number format, added to the file when it is new. */
  numberFormat(code: string | undefined, builtIn?: number): number {
    if (!code || code === 'General') return 0;
    if (builtIn !== undefined && builtIn < 164 && BUILT_IN_FORMATS[builtIn] === code) return builtIn;
    const own = this.numbers.get(code) ?? builtInFormatId(code);
    if (own !== undefined) return own;
    const id = this.nextNumber++;
    this.numbers.set(code, id);
    this.added.numFmts.push(`<numFmt numFmtId="${id}" formatCode="${xmlEscapeAttr(code)}"/>`);
    return id;
  }
  /** A differential format (the look of a rule that colours cells by their values). */
  ruleLook(body: string): number { return this.add('dxfs', `<dxf>${body}</dxf>`); }

  /** A cell format for `style`, made from the format `base` (which shows as `from`) with only the differences written. */
  format(style: CellStyle, base: number, from: CellStyle): number {
    const xfs = this.section('cellXfs')?.children ?? [];
    const xf = xfs[base] ?? xfs[0];
    const attrs: Record<string, string | number | null> = {};
    const differs = (field: keyof CellStyle) => stableKey(style[field]) !== stableKey(from[field]);
    if (differs('numFmt') || differs('numFmtId')) { attrs.numFmtId = this.numberFormat(style.numFmt, style.numFmtId); attrs.applyNumberFormat = 1; }
    if (differs('font')) { attrs.fontId = this.fontOf(style.font ?? {}, Number(xf?.attrs.fontId ?? 0), from.font ?? {}); attrs.applyFont = 1; }
    if (differs('fill')) { attrs.fillId = style.fill ? this.add('fills', `<fill><patternFill patternType="solid"><fgColor ${argb(style.fill.color)}/><bgColor indexed="64"/></patternFill></fill>`) : 0; attrs.applyFill = 1; }
    if (differs('border')) { attrs.borderId = style.border ? this.add('borders', borderXml(style.border)) : 0; attrs.applyBorder = 1; }
    const keep = (xf?.children ?? []).filter(child => child.local !== 'alignment').map(child => this.slice(child)).join('');
    const own = xf && xmlChild(xf, 'alignment');
    let alignment = own ? this.slice(own) : '';
    if (differs('align')) { alignment = alignmentXml(style.align); attrs.applyAlignment = alignment ? 1 : 0; }
    const open = xf ? this.text.slice(xf.start, xf.openEnd).replace(/^<[\w.-]+:/, '<') : '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>';
    const tag = xmlTagWith(open, attrs).replace(/\s*\/?>$/, '');
    const inside = alignment + keep;
    return this.add('cellXfs', inside ? `${tag}>${inside}</xf>` : `${tag}/>`);
  }
  private fontOf(font: NonNullable<CellStyle['font']>, base: number, from: NonNullable<CellStyle['font']>): number {
    const fonts = this.section('fonts')?.children ?? [];
    const element = fonts[base] ?? fonts[0];
    const pieces = new Map<string, string>((element?.children ?? []).map(child => [child.local, this.slice(child)]));
    const put = (name: string, xml: string | null) => { if (xml === null) pieces.delete(name); else pieces.set(name, xml); };
    if (font.bold !== from.bold) put('b', font.bold ? '<b/>' : null);
    if (font.italic !== from.italic) put('i', font.italic ? '<i/>' : null);
    if (font.strike !== from.strike) put('strike', font.strike ? '<strike/>' : null);
    if (font.underline !== from.underline) put('u', font.underline ? (font.underline === 'double' ? '<u val="double"/>' : '<u/>') : null);
    if (font.size !== from.size) put('sz', `<sz val="${font.size ?? this.font?.size ?? 11}"/>`);
    if (font.color !== from.color) put('color', font.color ? `<color ${argb(font.color)}/>` : null);
    if (font.name !== from.name) { put('name', `<name val="${xmlEscapeAttr(font.name ?? this.font?.name ?? 'Calibri')}"/>`); put('family', null); put('charset', null); put('scheme', null); }
    const rank = (name: string) => { const at = FONT_ORDER.indexOf(name); return at < 0 ? FONT_ORDER.length : at; };
    return this.add('fonts', `<font>${[...pieces].sort(([a], [b]) => rank(a) - rank(b)).map(([, xml]) => xml).join('')}</font>`);
  }

  /** Writes what was added into the file's styles part. */
  finish() {
    const edits: XmlEdit[] = [];
    for (const [name, items] of Object.entries(this.added)) {
      if (!items.length) continue;
      const section = this.section(name), count = (section?.children.length ?? 0) + items.length;
      if (!section) {
        const after = SECTIONS.slice(0, SECTIONS.indexOf(name)).reverse().map(item => this.section(item)).find(Boolean);
        const at = after?.end ?? this.root.openEnd;
        edits.push({ start: at, end: at, text: `<${name} count="${count}">${items.join('')}</${name}>` });
        continue;
      }
      const tag = xmlTagWith(this.text.slice(section.start, section.openEnd), { count });
      if (tag.endsWith('/>')) edits.push({ start: section.start, end: section.end, text: `${tag.slice(0, -2).trimEnd()}>${items.join('')}</${section.name}>` });
      else edits.push({ start: section.start, end: section.openEnd, text: tag }, { start: section.closeStart, end: section.closeStart, text: items.join('') });
    }
    if (edits.length) this.parts.set(this.path, withNamespace(applyXmlEdits(this.text, edits), '', NS.main));
  }
}

function borderXml(border: NonNullable<CellStyle['border']>): string {
  const side = (name: 'left' | 'right' | 'top' | 'bottom') => {
    const line = border[name];
    return line ? `<${name} style="${xmlEscapeAttr(line.style)}">${line.color ? `<color ${argb(line.color)}/>` : '<color indexed="64"/>'}</${name}>` : `<${name}/>`;
  };
  return `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`;
}
function alignmentXml(align: CellStyle['align']): string {
  if (!align || !Object.keys(align).length) return '';
  return `<alignment${align.horizontal ? ` horizontal="${xmlEscapeAttr(align.horizontal)}"` : ''}${align.vertical ? ` vertical="${xmlEscapeAttr(align.vertical)}"` : ''}${align.wrap ? ' wrapText="1"' : ''}${align.indent ? ` indent="${align.indent}"` : ''}${align.rotation ? ` textRotation="${align.rotation}"` : ''}${align.shrink ? ' shrinkToFit="1"' : ''}/>`;
}

/** A part whose own tag declares this prefix ('' for the default one), so elements written into it are read right. */
export function withNamespace(text: string, prefix: string, address: string): string {
  const root = xmlTree(text);
  if (root.scope.has(prefix)) return text;
  const tag = xmlTagWith(text.slice(root.start, root.openEnd), { [prefix ? `xmlns:${prefix}` : 'xmlns']: address });
  return text.slice(0, root.start) + tag + text.slice(root.openEnd);
}
