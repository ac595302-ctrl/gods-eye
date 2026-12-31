/** RFC 4180 CSV reader that accepts text in chunks (a quoted field may span chunks and lines). Rows come back as
 * string arrays; the first row is usually the header (`csvObjects`). Blank lines are skipped. Publisher text is
 * untrusted: a row with more than `maxFields` fields or a field over `maxFieldChars` is refused rather than grown
 * without bound. A character after a closing quote is kept as text (common in publisher files), not refused. */
const enum State { Start, Plain, Quoted, QuoteSeen }

export class CsvRows {
  private state = State.Start;
  private field = '';
  private row: string[] = [];
  private skipLf = false;
  private readonly maxFields: number;
  private readonly maxChars: number;
  constructor(limits: { maxFields?: number; maxFieldChars?: number } = {}) {
    this.maxFields = limits.maxFields ?? 512;
    this.maxChars = limits.maxFieldChars ?? 1_000_000;
  }

  private emitField() {
    if (this.field.length > this.maxChars) throw new Error('A CSV field is longer than the limit.');
    this.row.push(this.field);
    if (this.row.length > this.maxFields) throw new Error('A CSV row has more fields than the limit.');
    this.field = '';
  }

  push(text: string): string[][] {
    const out: string[][] = [];
    let segment = 0;
    const endRow = (code: number) => { out.push(this.row); this.row = []; this.state = State.Start; this.skipLf = code === 13; };
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (this.skipLf) { this.skipLf = false; if (code === 10) { segment = index + 1; continue; } }
      const newline = code === 10 || code === 13;
      switch (this.state) {
        case State.Start:
          if (code === 34) { this.state = State.Quoted; segment = index + 1; }
          else if (code === 44) { this.emitField(); segment = index + 1; }
          else if (newline) {
            if (this.row.length) { this.emitField(); endRow(code); } else { this.skipLf = code === 13; }
            segment = index + 1;
          } else { this.state = State.Plain; segment = index; }
          break;
        case State.Plain:
          if (code === 44) { this.field += text.slice(segment, index); this.emitField(); this.state = State.Start; segment = index + 1; }
          else if (newline) { this.field += text.slice(segment, index); this.emitField(); endRow(code); segment = index + 1; }
          break;
        case State.Quoted:
          if (code === 34) { this.field += text.slice(segment, index); this.state = State.QuoteSeen; segment = index + 1; }
          break;
        case State.QuoteSeen:
          if (code === 34) { this.field += '"'; this.state = State.Quoted; segment = index + 1; }
          else if (code === 44) { this.emitField(); this.state = State.Start; segment = index + 1; }
          else if (newline) { this.emitField(); endRow(code); segment = index + 1; }
          else { this.state = State.Plain; segment = index; }
          break;
      }
    }
    if (this.state === State.Plain || this.state === State.Quoted) this.field += text.slice(segment);
    if (this.field.length > this.maxChars) throw new Error('A CSV field is longer than the limit.');
    return out;
  }

  end(): string[][] {
    if (this.state === State.Quoted) throw new Error('The CSV text ends inside a quoted field.');
    if (this.state !== State.Start || this.row.length) { this.emitField(); const last = this.row; this.row = []; this.state = State.Start; return [last]; }
    return [];
  }
}

export function csvRows(text: string, limits?: { maxFields?: number; maxFieldChars?: number }) {
  const reader = new CsvRows(limits);
  return [...reader.push(text), ...reader.end()];
}

/** Rows as objects keyed by the header row. Rows with a different field count are counted, not guessed. */
export function csvObjects(text: string) {
  const [header, ...rows] = csvRows(text.replace(/^﻿/, ''));
  if (!header) return { header: [] as string[], records: [] as Record<string, string>[], malformed: 0 };
  let malformed = 0;
  const records: Record<string, string>[] = [];
  for (const row of rows) {
    if (row.length !== header.length) { malformed += 1; continue; }
    const record: Record<string, string> = {};
    header.forEach((name, index) => { record[name] = row[index]; });
    records.push(record);
  }
  return { header, records, malformed };
}
