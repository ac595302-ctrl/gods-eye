import { studioReportSchema, type StudioReport } from '../contracts/report';
export const MAX_REPORT_IMPORT_BYTES = 2 * 1024 * 1024;
/** Exported report text is untrusted document content, not a permission grant.
 * A new local identity cannot overwrite another report or resume its chat. */
export function importReportText(text: string, now = Date.now()): StudioReport {
  if (new TextEncoder().encode(text).byteLength > MAX_REPORT_IMPORT_BYTES) throw Error('This report file is too large. Import a report JSON file smaller than 2 MB.');
  let input: unknown;
  try { input = JSON.parse(text); } catch { throw Error('This file is not valid report JSON. Choose a Source data export from Report Studio.'); }
  const parsed = studioReportSchema.safeParse(input);
  if (!parsed.success) throw Error('This file does not match a supported Report Studio export. The library has not been changed.');
  const { conversationId: _conversationId, id, ...report } = parsed.data;
  return { ...report, id: crypto.randomUUID(), importedAt: now, importSourceId: id };
}
