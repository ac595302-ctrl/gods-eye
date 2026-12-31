/** Shared facts of the SpreadsheetML format (ECMA-376 Part 1) for our own xlsx reader and writer (F-407 C1b):
 * namespaces, the built-in number formats, the legacy colour palette, theme colours with tint, and the _xHHHH_ escapes
 * of string values. Written from the published standard; no other program's code. */

export const NS = {
  main: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  rel: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  pkg: 'http://schemas.openxmlformats.org/package/2006/relationships',
  types: 'http://schemas.openxmlformats.org/package/2006/content-types',
  drawing: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  strictMain: 'http://purl.oclc.org/ooxml/spreadsheetml/main',
  strictRel: 'http://purl.oclc.org/ooxml/officeDocument/relationships',
} as const;

export const REL_TYPE = {
  officeDocument: `${NS.rel}/officeDocument`,
  worksheet: `${NS.rel}/worksheet`,
  chartsheet: `${NS.rel}/chartsheet`,
  styles: `${NS.rel}/styles`,
  sharedStrings: `${NS.rel}/sharedStrings`,
  theme: `${NS.rel}/theme`,
  hyperlink: `${NS.rel}/hyperlink`,
  table: `${NS.rel}/table`,
  comments: `${NS.rel}/comments`,
  drawing: `${NS.rel}/drawing`,
  pivotTable: `${NS.rel}/pivotTable`,
  customProperties: `${NS.rel}/custom-properties`,
  sheetMetadata: `${NS.rel}/sheetMetadata`,
} as const;

/** The number formats a file may give by number alone (ECMA-376 Part 1, 18.8.30). 14 is the reader's short date;
 * 5-8 and 37-44 are written here as an English-language reader sees them. */
export const BUILT_IN_FORMATS: Readonly<Record<number, string>> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00',
  5: '"$"#,##0_);("$"#,##0)', 6: '"$"#,##0_);[Red]("$"#,##0)', 7: '"$"#,##0.00_);("$"#,##0.00)', 8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
  9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yyyy h:mm',
  37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)',
  41: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)', 42: '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)', 44: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
};
/** Built-in numbers whose shown form depends on the reader's language and region: kept by number when written back. */
export const REGIONAL_FORMATS: ReadonlySet<number> = new Set([5, 6, 7, 8, 14, 15, 16, 17, 18, 19, 20, 21, 22, 37, 38, 39, 40, 41, 42, 43, 44]);
const FORMAT_IDS = new Map(Object.entries(BUILT_IN_FORMATS).map(([id, code]) => [code, Number(id)]));
/** The built-in number of a format code, when it is one that means the same everywhere. */
export const builtInFormatId = (code: string): number | undefined => {
  const id = FORMAT_IDS.get(code);
  return id !== undefined && !REGIONAL_FORMATS.has(id) ? id : undefined;
};

/** The legacy colour palette (indexed colours 0-63, ECMA-376 Part 1, 18.8.27); 64 and 65 are the system's text and
 * background colours. */
const PALETTE = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF',
  'FFFF00', 'FF00FF', '00FFFF', '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366',
  'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF', '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080',
  '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99', '3366FF', '33CCCC', '99CC00', 'FFCC00',
  'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333',
];
export function paletteColor(index: number, custom?: readonly string[]): string | undefined {
  if (index === 64) return '#000000';
  if (index === 65) return '#ffffff';
  const hex = custom?.[index] ?? PALETTE[index];
  return hex ? `#${hex.toLowerCase()}` : undefined;
}

/** A theme's colours in the order cells refer to them: theme="0" is the first light colour, 1 the first dark, 2 the
 * second light, 3 the second dark, then accents 1-6, the link and the followed link colour. */
export type ThemeColors = string[];
export const DEFAULT_THEME: ThemeColors = ['#ffffff', '#000000', '#e7e6e6', '#44546a', '#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#0563c1', '#954f72'];

/** A colour lightened (tint above 0) or darkened (below 0) in HSL lightness, as SpreadsheetML's tint attribute says. */
export function applyTint(hex: string, tint: number): string {
  if (!tint) return hex;
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  let out: number[];
  if (s === 0) out = [l, l, l];
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    out = [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
  }
  return `#${out.map(value => Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** A colour element's attributes (rgb="FFRRGGBB", theme, indexed, tint, auto) as #rrggbb, or undefined for automatic. */
export function colorOf(attrs: Readonly<Record<string, string>> | undefined, theme: ThemeColors, palette?: readonly string[]): string | undefined {
  if (!attrs) return undefined;
  let hex: string | undefined;
  if (attrs.rgb && /^[0-9A-Fa-f]{6,8}$/.test(attrs.rgb)) hex = `#${attrs.rgb.slice(-6).toLowerCase()}`;
  else if (attrs.theme !== undefined) hex = theme[Number(attrs.theme)];
  else if (attrs.indexed !== undefined) hex = paletteColor(Number(attrs.indexed), palette);
  if (!hex) return undefined;
  const tint = Number(attrs.tint ?? 0);
  return Number.isFinite(tint) && tint ? applyTint(hex, Math.max(-1, Math.min(1, tint))) : hex;
}

/** String values escape characters XML cannot hold as _xHHHH_ (and a literal "_x0041_" as "_x005F_x0041_"). */
export const decodeXString = (text: string) => (text.includes('_x') ? text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) : text);
export const encodeXString = (text: string) => text
  .replace(/_x([0-9A-Fa-f]{4})_/g, '_x005F_x$1_')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, char => `_x${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`);

/** The path of a part a relationship points at, from the folder of the part that holds the relationship. */
export function resolvePartPath(from: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = from.split('/').slice(0, -1);
  for (const piece of target.split('/')) {
    if (piece === '..') parts.pop();
    else if (piece && piece !== '.') parts.push(piece);
  }
  return parts.join('/');
}
/** The relationships part of a part: xl/workbook.xml → xl/_rels/workbook.xml.rels. */
export const relsPathOf = (part: string) => {
  const slash = part.lastIndexOf('/');
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
};
