/** CSV with the five provenance fields on every row (adaptation plan §3.2 and §4 #18, 24 Nov 2026): source, licence,
 * delay, event time (when the value was observed or published) and known time (when this app read it). A row whose
 * licence does not allow redistribution is refused, never written, and the refusal says which source and why. */
export type ExportLicence = { label: string; exportable: boolean };

export type ProvenanceRow = { values: Array<string | number | undefined>; source: string; licence: ExportLicence; delay: string; eventTime: string; knownTime: string };
export type ProvenanceCsv = { csv: string; written: number; refused: Array<{ source: string; licence: string; rows: number }> };

/** Text a spreadsheet would run as a formula gets a leading apostrophe; numbers stay numbers; quotes are doubled. */
export function csvField(value: string | number | undefined) {
  if (value === undefined || value === '') return '';
  const raw = typeof value === 'number' ? String(value) : /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
  return /[",\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

export function provenanceCsv(columns: string[], rows: ProvenanceRow[]): ProvenanceCsv {
  const refused = new Map<string, { source: string; licence: string; rows: number }>();
  const lines = [[...columns, 'source', 'licence', 'delay', 'event_time', 'known_time'].join(',')];
  for (const row of rows) {
    if (row.values.length !== columns.length) throw Error(`A row has ${row.values.length} values for ${columns.length} columns.`);
    if (!row.licence.exportable) {
      const key = `${row.source}\u0000${row.licence.label}`;
      const entry = refused.get(key) || { source: row.source, licence: row.licence.label, rows: 0 };
      entry.rows += 1; refused.set(key, entry);
      continue;
    }
    lines.push([...row.values, row.source, row.licence.label, row.delay, row.eventTime, row.knownTime].map(csvField).join(','));
  }
  return { csv: lines.join('\r\n') + '\r\n', written: lines.length - 1, refused: [...refused.values()] };
}

/** "Not exported: 12 rows from Nasdaq Last Sale (Personal use only; not for redistribution)." */
export const refusalNotice = (refused: ProvenanceCsv['refused']) => refused.length
  ? `Not exported: ${refused.map((entry) => `${entry.rows} ${entry.rows === 1 ? 'row' : 'rows'} from ${entry.source} (${entry.licence})`).join('; ')}.` : '';
