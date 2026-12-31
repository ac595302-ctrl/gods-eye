import { msToSerial, serialToMs } from '../formula/values';
import { xmlEscapeAttr, xmlEscapeText } from '../xml';

/** Shared facts of the OpenDocument format (OASIS ODF 1.3) for our own spreadsheet reader and writer (F-407 C1b):
 * namespaces, lengths, dates and durations, and the white-space rules of paragraph text. Written from the published
 * standard; no other program's code. */

export const ODF = {
  office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
  number: 'urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0',
  svg: 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0',
  meta: 'urn:oasis:names:tc:opendocument:xmlns:meta:1.0',
  config: 'urn:oasis:names:tc:opendocument:xmlns:config:1.0',
  manifest: 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0',
  of: 'urn:oasis:names:tc:opendocument:xmlns:of:1.2',
  xlink: 'http://www.w3.org/1999/xlink',
  dc: 'http://purl.org/dc/elements/1.1/',
  /** Extensions that spreadsheet apps write beside the standard: the error value type, and the sheet tab colour. */
  calcext: 'urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0',
  tableooo: 'http://openoffice.org/2009/table',
  loext: 'urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0',
  /** Formula namespaces: the older office suite syntax, and formulas written in the other suite's own syntax. */
  oooc: 'http://openoffice.org/2004/calc',
  msoxl: 'http://schemas.microsoft.com/office/excel/formula',
} as const;

export const ODS_MEDIA_TYPE = 'application/vnd.oasis.opendocument.spreadsheet';
export const ODS_TEMPLATE_MEDIA_TYPE = 'application/vnd.oasis.opendocument.spreadsheet-template';

/** The namespace declarations our parts carry. */
export const ODF_DECLARATIONS = (['office', 'style', 'text', 'table', 'fo', 'number', 'svg', 'xlink', 'dc', 'meta', 'of', 'calcext', 'tableooo', 'loext'] as const)
  .map(prefix => `xmlns:${prefix}="${ODF[prefix]}"`).join(' ');

// ---------- lengths ----------
const POINTS_PER: Record<string, number> = { pt: 1, pc: 12, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, px: 0.75 };
/** A length ("2.258cm", "0.1in", "12pt") in points; null when it is not a length. */
export function lengthPoints(text: string | undefined): number | null {
  const match = /^\s*(-?\d+(?:\.\d+)?|-?\.\d+)\s*(pt|pc|in|cm|mm|px)\s*$/i.exec(text ?? '');
  return match ? Number(match[1]) * POINTS_PER[match[2].toLowerCase()] : null;
}
/** Points as a length written in centimetres, to the hundredth of a millimetre. */
export const pointsLength = (points: number) => `${Math.round((points * 2.54 / 72) * 10_000) / 10_000}cm`;

/** Column width in characters of the default font (the unit our documents keep) from a length, and back: a character
 * is 7 pixels and a column has 5 pixels of padding, at 96 pixels to the inch. */
export const widthCharacters = (points: number) => Math.max(0, Math.round(((points / 0.75 - 5) / 7) * 100) / 100);
export const charactersWidthPoints = (characters: number) => (characters * 7 + 5) * 0.75;

// ---------- dates and durations ----------
/** office:date-value ("2026-03-15", "2026-03-15T14:30:00.5") as a serial day number; null when it is not a date. */
export function isoDateSerial(text: string): number | null {
  const match = /^(-?\d{4,})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?)?(?:Z|[+-]\d{2}:\d{2})?$/.exec(text.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms) || new Date(ms).getUTCDate() !== day) return null;
  const seconds = Number(match[4] ?? 0) * 3600 + Number(match[5] ?? 0) * 60 + Number(match[6] ?? 0);
  return msToSerial(ms) + seconds / 86_400;
}
/** A serial day number as office:date-value: the date alone when it has no time of day. */
export function serialIsoDate(serial: number): string {
  const whole = Math.floor(serial);
  const day = new Date(serialToMs(whole));
  const date = `${String(day.getUTCFullYear()).padStart(4, '0')}-${String(day.getUTCMonth() + 1).padStart(2, '0')}-${String(day.getUTCDate()).padStart(2, '0')}`;
  const ms = Math.round((serial - whole) * 86_400_000);
  if (!ms) return date;
  const clock = durationParts(ms);
  return `${date}T${String(clock.hours).padStart(2, '0')}:${String(clock.minutes).padStart(2, '0')}:${clock.seconds}`;
}
function durationParts(ms: number) {
  const hours = Math.floor(ms / 3_600_000), minutes = Math.floor((ms % 3_600_000) / 60_000), rest = ms % 60_000;
  const seconds = rest % 1000 ? (rest / 1000).toFixed(3).replace(/0+$/, '').padStart(6, '0') : String(rest / 1000).padStart(2, '0');
  return { hours, minutes, seconds };
}
/** office:time-value ("PT14H30M00S", "-PT1H", "P1DT2H") as a fraction of days; null when it is not a duration. */
export function durationDays(text: string): number | null {
  const match = /^\s*(-)?P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?\s*$/.exec(text);
  if (!match || !/\d/.test(text)) return null;
  const days = Number(match[2] ?? 0) + (Number(match[3] ?? 0) * 3600 + Number(match[4] ?? 0) * 60 + Number(match[5] ?? 0)) / 86_400;
  return match[1] ? -days : days;
}
/** A fraction of days as office:time-value, to the millisecond. */
export function daysDuration(days: number): string {
  const ms = Math.round(Math.abs(days) * 86_400_000);
  const { hours, minutes, seconds } = durationParts(ms);
  return `${days < 0 ? '-' : ''}PT${String(hours).padStart(2, '0')}H${String(minutes).padStart(2, '0')}M${seconds}S`;
}

// ---------- paragraph text ----------
/** Text as text:p paragraphs. ODF collapses runs of spaces and drops leading ones, so spaces that would be lost are
 * written as text:s; tabs as text:tab; each line is one paragraph. */
export function paragraphsXml(text: string, link?: string): string {
  const spaces = (count: number) => (count === 1 ? '<text:s/>' : `<text:s text:c="${count}"/>`);
  return text.replace(/\r\n?/g, '\n').split('\n').map(line => {
    let body = '', last = 0;
    for (const match of line.matchAll(/\t| +/g)) {
      const at = match.index ?? 0, run = match[0];
      body += xmlEscapeText(line.slice(last, at));
      if (run === '\t') body += '<text:tab/>';
      else {
        // A space is kept as written only between other characters; at an edge or after a tab it is written as text:s.
        const edge = at === 0 || at + run.length === line.length || line[at - 1] === '\t';
        body += edge ? spaces(run.length) : ` ${run.length > 1 ? spaces(run.length - 1) : ''}`;
      }
      last = at + run.length;
    }
    body += xmlEscapeText(line.slice(last));
    return `<text:p>${link ? `<text:a xlink:href="${xmlEscapeAttr(link)}" xlink:type="simple">${body}</text:a>` : body}</text:p>`;
  }).join('');
}

/** Gathers the text of one paragraph as ODF reads it: runs of white space in the markup count as one space, a leading
 * one is dropped; text:s, text:tab and text:line-break add their characters exactly. */
export class ParagraphText {
  private out = '';
  /** The last character came from the markup's own white space (so more white space adds nothing). */
  private spaced = true;
  markup(text: string) {
    for (const char of text) {
      if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
        if (!this.spaced) { this.out += ' '; this.spaced = true; }
      } else { this.out += char; this.spaced = false; }
    }
  }
  exact(text: string) { this.out += text; this.spaced = false; }
  get text() { return this.out; }
}
