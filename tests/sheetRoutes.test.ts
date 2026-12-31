import assert from 'node:assert/strict';
import express from 'express';

// Sheet file routes (F-407 C1c): a workbook opened in the worker thread comes back as our document with its checksum; a
// document saved as xlsx, ods and csv opens again with the same values and formulas; an agent key, a missing name, an
// unknown format and an unreadable file are refused with a reason. SYNTHETIC workbook made here.
const { registerSheetRoutes, downloadName } = await import('../src/platform/sheets/server/sheetRoutes');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { saveXlsxFile } = await import('../src/platform/sheets/server/sheetFiles');
const { createHash } = await import('node:crypto');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};

const app = express();
app.use(express.json({ limit: '1mb' }));
const allow: express.RequestHandler = (_req, _res, next) => next();
registerSheetRoutes(app, { mutate: allow });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const post = (url: string, body: Uint8Array | string, headers: Record<string, string> = {}) =>
  fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...headers }, body });

try {
  const doc = emptySheetDocument('route-test', 'Port calls: Q4 / draft');
  doc.sheets[0].cells = { A1: { v: 'Port' }, B1: { v: 'Calls' }, A2: { v: 'DEHAM' }, B2: { v: 12 }, A3: { v: 'NLRTM' }, B3: { v: 30 }, B4: { f: 'SUM(B2:B3)', v: 42 } };
  const file = (await saveXlsxFile(doc)).bytes;

  let response = await post('/api/sheets/open?name=calls.xlsx&id=opened-1', file);
  same(response.status, 200, 'an xlsx file opens');
  const opened = (await response.json() as { doc: typeof doc }).doc;
  same([opened.id, opened.source?.format, opened.source?.sha256], ['opened-1', 'xlsx', createHash('sha256').update(file).digest('hex')], 'the document keeps its id, format and the file checksum');
  same([opened.sheets[0].cells.B2?.v, opened.sheets[0].cells.B4?.f, opened.sheets[0].cells.B4?.v], [12, 'SUM(B2:B3)', 42], 'values and formulas open');

  for (const format of ['xlsx', 'ods', 'csv'] as const) {
    response = await post(`/api/sheets/save?format=${format}`, JSON.stringify(opened));
    same(response.status, 200, `saved as ${format}`);
    const disposition = response.headers.get('content-disposition') || '';
    same(disposition.includes(`filename*=UTF-8''${encodeURIComponent(`Port calls Q4 draft.${format}`)}`), true, `${format} download name has no path characters`);
    const fidelity = JSON.parse(decodeURIComponent(response.headers.get('x-sheet-fidelity') || '%5B%5D'));
    same(Array.isArray(fidelity), true, `${format} says what it kept`);
    const saved = new Uint8Array(await response.arrayBuffer());
    const again = await post(`/api/sheets/open?name=again.${format}`, saved);
    same(again.status, 200, `the saved ${format} opens again`);
    const back = (await again.json() as { doc: typeof doc }).doc.sheets[0].cells;
    same([back.A2?.v, back.B3?.v, back.B4?.v], ['DEHAM', 30, 42], `${format} keeps the values`);
    if (format !== 'csv') same(back.B4?.f, 'SUM(B2:B3)', `${format} keeps the formula`);
  }

  response = await post('/api/sheets/open?name=calls.xlsx', file, { Authorization: 'Bearer gek_v1.agent' });
  same(response.status, 403, 'an agent key is refused');
  response = await post('/api/sheets/open', file);
  same(response.status, 400, 'a file without a name is refused');
  response = await post('/api/sheets/save?format=pdf', JSON.stringify(opened));
  same(response.status, 400, 'an unknown format is refused');
  response = await post('/api/sheets/open?name=notes.docx', new TextEncoder().encode('not a workbook'));
  same([response.status, /not a workbook this app opens/.test((await response.json() as { error: string }).error)], [422, true], 'a file that is not a workbook says so');
  response = await post('/api/sheets/save?format=xlsx', '{"format":"other"}');
  same(response.status, 400, 'a document that does not check is refused');
  same([downloadName('a/b:c', 'xlsx'), downloadName('  ', 'csv')], ['a b c.xlsx', 'Sheet.csv'], 'download names');
} finally {
  server.close();
}

assert.deepEqual(failures, [], `${failures.length} sheet route checks failed:\n${failures.join('\n')}`);
console.log('sheet routes: open, save as xlsx/ods/csv and open again, refusals and names pass');
