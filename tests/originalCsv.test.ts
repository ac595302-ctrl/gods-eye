import assert from 'node:assert/strict';

// Saving a sheet back into its own CSV file (21 Dec 2026): what nobody changed stays as it was written.
const { patchCsv } = await import('../src/platform/sheets/shared/files/csvPatch');
const { readCsv } = await import('../src/platform/sheets/shared/files/csv');
const ops = await import('../src/platform/sheets/shared/sheetOps');
const { shiftCells } = await import('../src/platform/sheets/shared/sheetStructure');
type Doc = ReturnType<typeof readCsv>;
const utf8 = (text: string) => new TextEncoder().encode(text), read = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
const save = (source: Uint8Array, name: string, edit: (doc: Doc) => void) => { const doc = readCsv(source, { id: 'd', name, ...(name.endsWith('.tsv') ? { delimiter: '\t' as const } : {}) }); edit(doc); return patchCsv(source, name, doc); };

const plain = '"Name";Code;Depth\n"North, quay";0012;1,50\n\n\'=x;"a ""b""";7;\n';
assert.equal(read(save(utf8(plain), 'a.csv', () => undefined).bytes), plain, 'nothing changed: the same bytes');
assert.equal(read(save(utf8(plain), 'a.csv', doc => { ops.enterText(doc, 's1', [{ row: 1, column: 1, raw: 'new; code' }]); }).bytes), plain.replace('0012', '"new; code"'));
assert.equal(read(save(utf8(plain), 'a.csv', doc => { shiftCells(doc, { sheet: 's1', axis: 'rows', at: 2, count: 1 }); ops.enterText(doc, 's1', [{ row: 2, column: 0, raw: 'South' }]); }).bytes), plain.replace('1,50\n', '1,50\nSouth\n'));
assert.equal(read(save(utf8(plain), 'a.csv', doc => { shiftCells(doc, { sheet: 's1', axis: 'columns', at: 1, count: -1 }); }).bytes).split('\n')[1], '"North, quay";1,50');
{ // The mark, the line ends, quotes everywhere, no line end at the end.
  const source = '\ufeff"a","b"\r\n"1","2"'; assert.equal(read(save(utf8(source), 'b.csv', doc => { ops.enterText(doc, 's1', [{ row: 1, column: 1, raw: '3' }]); }).bytes), source.replace('"2"', '"3"'));
  assert.equal(read(save(utf8(source), 'b.csv', doc => { ops.enterText(doc, 's1', [{ row: 2, column: 0, raw: '4' }]); }).bytes), `${source}\r\n"4"`);
}
{ // Tabs, an old letter code, UTF-16.
  const old = new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x09, 0x31, 0x0a]); assert.deepEqual([...save(old, 'c.tsv', doc => { ops.enterText(doc, 's1', [{ row: 0, column: 1, raw: '€2x' }]); }).bytes], [0x63, 0x61, 0x66, 0xe9, 0x09, 0x80, 0x32, 0x78, 0x0a]);
  const wide = save(old, 'c.tsv', doc => { ops.enterText(doc, 's1', [{ row: 0, column: 1, raw: 'Łódź' }]); }); assert.equal(read(wide.bytes), '\ufeffcafé\tŁódź\n'); assert.deepEqual(wide.losses.map(item => item.what), ['Letters']);
  const utf16 = new Uint8Array(new Uint16Array([...'\ufeffa\tb\n'].map(char => char.charCodeAt(0))).buffer); assert.deepEqual([...save(utf16, 'd.tsv', () => undefined).bytes], [...utf16]);
}
{ const { losses, bytes } = save(utf8('a,1\n'), 'e.csv', doc => { ops.enterText(doc, 's1', [{ row: 0, column: 2, raw: '=B1*2' }]); ops.addSheet(doc, 'more'); }); assert.equal(read(bytes), 'a,1,2\n'); assert.deepEqual(losses.map(item => item.what), ['Other sheets', 'Formulas']); }
console.log('A sheet is saved into its own CSV file: delimiter, letter code, line ends and untouched fields stay as written.');
