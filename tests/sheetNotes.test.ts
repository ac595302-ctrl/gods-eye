import assert from 'node:assert/strict';

// Notes on cells (F-407 C1d-3b). Expected behaviour is taken from both suites' public help on notes: a note stays with
// its cell when the cell is typed in, cleared, sorted, filled or moved; Clear > Notes and Delete note remove it; paste
// special can paste only the notes. The xlsx fixture is written by hand from ECMA-376 Part 1 (the comments part) and
// [MS-XLSX] (comment threads and the persons part); the ODS fixture from OpenDocument 1.3 (office:annotation).
const { emptySheetDocument, checkSheetDocument, scalarToStored, sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
const notesApi = await import('../src/platform/sheets/shared/sheetNotes');
const { applyPatch, clearAreas, copyArea, enterText, pasteClip, typedClip } = await import('../src/platform/sheets/shared/sheetOps');
const { fillArea } = await import('../src/platform/sheets/shared/sheetFill');
const { sortArea } = await import('../src/platform/sheets/shared/sheetData');
const { readXlsx } = await import('../src/platform/sheets/shared/files/xlsxRead');
const { writeXlsx } = await import('../src/platform/sheets/shared/files/xlsxWrite');
const { readOds } = await import('../src/platform/sheets/shared/files/odsRead');
const { writeOds } = await import('../src/platform/sheets/shared/files/odsWrite');
const { writeCsv } = await import('../src/platform/sheets/shared/files/csv');
const { xmlTree, xmlChildren } = await import('../src/platform/sheets/shared/xml');
import type { SheetCell, SheetDocument } from '../src/platform/sheets/shared/sheetDocument';
import type { SheetPatch } from '../src/platform/sheets/shared/sheetOps';

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const throwsWith = (run: () => unknown, pattern: RegExp, message: string) => {
  try { run(); failures.push(`${message}: did not throw`); } catch (problem) { if (!pattern.test((problem as Error).message)) failures.push(`${message}: ${(problem as Error).message}`); }
};
const sid = 's1';
const make = (cells: Record<string, SheetCell>) => { const doc = emptySheetDocument('notes', 'Notes'); doc.sheets[0].cells = structuredClone(cells); return doc; };
const cells = (doc: SheetDocument) => doc.sheets[0].cells;
const apply = (doc: SheetDocument, patch: SheetPatch | null) => { if (patch) applyPatch(doc, patch); return patch; };
const valueAt = (doc: SheetDocument) => {
  const workbook = sheetDocumentWorkbook(doc);
  return (row: number, column: number) => { const value = workbook.get(doc.sheets[0].name, row, column).value; return value === null ? undefined : scalarToStored(value); };
};
const area = (top: number, left: number, bottom: number, right: number) => ({ top, left, bottom, right });

// ---------- writing and deleting a note ----------
{
  const doc = make({ B2: { v: 5 } });
  const added = apply(doc, notesApi.setNote(doc, sid, 1, 1, 'Source: the 2025 survey\r\nCheck row 4.  \n'));
  same([added?.label, cells(doc).B2], ['Add note', { v: 5, note: { text: 'Source: the 2025 survey\nCheck row 4.' } }], 'a note is added with its line breaks and without trailing space');
  same(notesApi.setNote(doc, sid, 1, 1, 'Source: the 2025 survey\nCheck row 4.'), null, 'the same text changes nothing');
  const edited = apply(doc, notesApi.setNote(doc, sid, 1, 1, 'Checked.'));
  same([edited?.label, cells(doc).B2.note], ['Edit note', { text: 'Checked.' }], 'a note is edited');
  applyPatch(doc, edited!, true);
  same(cells(doc).B2.note?.text, 'Source: the 2025 survey\nCheck row 4.', 'undo brings the earlier text back');
  const removed = apply(doc, notesApi.setNote(doc, sid, 1, 1, '   \n '));
  same([removed?.label, cells(doc).B2], ['Delete note', { v: 5 }], 'a note with only spaces is deleted and the cell keeps its value');
  apply(doc, notesApi.setNote(doc, sid, 6, 3, 'On an empty cell'));
  same(cells(doc).D7, { note: { text: 'On an empty cell' } }, 'an empty cell can hold a note');
  throwsWith(() => notesApi.setNote(doc, sid, 0, 0, 'x'.repeat(32_768)), /at most 32,767 characters; this one has 32,768/, 'a note longer than a cell holds is refused');
  same(notesApi.noteProblem('x'.repeat(32_767)), null, 'the longest note is allowed');
}
{
  // A note keeps the name of who wrote it when a file gave one; editing keeps that name.
  const doc = make({ A1: { v: 'x', note: { text: 'From the file', author: 'Ana Ruiz' } } });
  apply(doc, notesApi.setNote(doc, sid, 0, 0, 'Edited here'));
  same(cells(doc).A1.note, { text: 'Edited here', author: 'Ana Ruiz' }, 'editing keeps the author');
}
{
  // A note on a merged area belongs to the area's first cell, wherever the area is clicked.
  const doc = make({ B2: { v: 'Merged' } });
  doc.sheets[0].merges = ['B2:C3'];
  apply(doc, notesApi.setNote(doc, sid, 2, 2, 'On the merge'));
  same([cells(doc).B2.note?.text, cells(doc).C3, notesApi.noteAt(doc.sheets[0], 2, 1)?.text], ['On the merge', undefined, 'On the merge'], 'a merged area keeps its note on its first cell');
}

// ---------- a note stays with its cell ----------
{
  const doc = make({ A1: { v: 'old', note: { text: 'Keep me' } }, A2: { v: 1, s: 0, note: { text: 'Second' } } });
  apply(doc, enterText(doc, sid, [{ row: 0, column: 0, raw: 'new' }, { row: 1, column: 0, raw: '' }]));
  same([cells(doc).A1, cells(doc).A2], [{ v: 'new', note: { text: 'Keep me' } }, { note: { text: 'Second' } }], 'typing in a cell or emptying it keeps its note');
  apply(doc, clearAreas(doc, sid, [area(0, 0, 1, 0)], 'contents'));
  same(cells(doc).A1, { note: { text: 'Keep me' } }, 'Clear contents keeps the note');
  apply(doc, clearAreas(doc, sid, [area(0, 0, 1, 0)], 'all'));
  same([cells(doc).A1, cells(doc).A2], [{ note: { text: 'Keep me' } }, { note: { text: 'Second' } }], 'Clear all keeps notes (Clear > Notes removes them)');
  const removed = notesApi.deleteNotes(doc, sid, [area(0, 0, 5, 5)]);
  apply(doc, removed.patch);
  same([removed.removed, removed.patch?.label, cells(doc).A1, cells(doc).A2], [2, 'Delete notes', undefined, undefined], 'Clear > Notes removes the notes in the selection');
  same(notesApi.deleteNotes(doc, sid, [area(0, 0, 5, 5)]), { patch: null, removed: 0 }, 'no notes, no change');
}
{
  // Sorting moves each note with its row.
  const doc = make({ A1: { v: 'Name' }, B1: { v: 'Score' }, A2: { v: 'Cy', note: { text: 'late entry' } }, B2: { v: 3 }, A3: { v: 'Ana' }, B3: { v: 9 }, A4: { v: 'Ben' }, B4: { v: 5, note: { text: 'checked' } } });
  apply(doc, sortArea(doc, sid, area(0, 0, 3, 1), [{ column: 0 }], true, valueAt(doc)));
  same([2, 3, 4].map(row => [cells(doc)[`A${row}`].v, cells(doc)[`A${row}`].note?.text ?? null, cells(doc)[`B${row}`].note?.text ?? null]),
    [['Ana', null, null], ['Ben', null, 'checked'], ['Cy', 'late entry', null]], 'sorting moves notes with their rows');
}
{
  // Filling copies the first cells' notes, as it copies their look.
  const doc = make({ A1: { v: 1, note: { text: 'start' } }, A2: { v: 2 } });
  apply(doc, fillArea(doc, sid, area(0, 0, 1, 0), area(0, 0, 4, 0)));
  same([0, 1, 2, 3, 4].map(row => [cells(doc)[`A${row + 1}`].v, cells(doc)[`A${row + 1}`].note?.text ?? null]), [[1, 'start'], [2, null], [3, 'start'], [4, null], [5, 'start']], 'a filled series repeats the notes of its pattern');
}

// ---------- copy and paste ----------
{
  const doc = make({ A1: { v: 'a', note: { text: 'copied note' } }, B1: { v: 'b' }, D1: { v: 'there', note: { text: 'old note' } }, E1: { v: 'kept', note: { text: 'E note' } } });
  const clip = copyArea(doc, sid, area(0, 0, 0, 1), valueAt(doc));
  apply(doc, pasteClip(doc, sid, area(0, 3, 0, 3), clip, 'all').patch);
  same([cells(doc).D1, cells(doc).E1], [{ v: 'a', note: { text: 'copied note' } }, { v: 'b', note: { text: 'E note' } }], 'Paste writes the copied note and keeps a note the copy has none for');
  const values = make({ A1: { v: 'a', note: { text: 'copied note' } }, D1: { v: 'there', note: { text: 'old note' } } });
  apply(values, pasteClip(values, sid, area(0, 3, 0, 3), copyArea(values, sid, area(0, 0, 0, 0), valueAt(values)), 'values').patch);
  same(cells(values).D1, { v: 'a', note: { text: 'old note' } }, 'Paste values leaves the notes as they are');
  const only = make({ A1: { v: 'a', note: { text: 'copied note' } }, B1: { v: 'b' }, D1: { v: 'there', s: 1, note: { text: 'old note' } }, E1: { v: 'kept', note: { text: 'E note' } } });
  only.styles.push({ font: { bold: true } });
  const pasted = pasteClip(only, sid, area(0, 3, 0, 3), copyArea(only, sid, area(0, 0, 0, 1), valueAt(only)), 'notes');
  apply(only, pasted.patch);
  same([pasted.patch?.label, cells(only).D1, cells(only).E1], ['Paste notes', { v: 'there', s: 1, note: { text: 'copied note' } }, { v: 'kept', note: { text: 'E note' } }], 'Paste notes writes only notes, over the cells as they are');
  const typed = typedClip([['x']], false);
  same(pasteClip(only, sid, area(0, 3, 0, 3), typed, 'notes').patch, null, 'text from another app has no notes to paste');
  const moved = make({ A1: { v: 'a', note: { text: 'moves' } } });
  const cut = { ...copyArea(moved, sid, area(0, 0, 0, 0), valueAt(moved)), cut: true };
  apply(moved, pasteClip(moved, sid, area(4, 2, 4, 2), cut, 'all').patch);
  same([cells(moved).A1, cells(moved).C5], [undefined, { v: 'a', note: { text: 'moves' } }], 'cutting and pasting moves the note');
}

// ---------- the stored document ----------
{
  const bad = make({ A1: { v: 1 } });
  (bad.sheets[0].cells.A1 as unknown as { note: unknown }).note = { text: 5 };
  throwsWith(() => checkSheetDocument(bad), /A1 on “Sheet1” has a note that is not text/, 'a stored note must be text');
  const good = make({ A1: { note: { text: 'ok', author: 'Ben' } } });
  same(checkSheetDocument(good).sheets[0].cells.A1.note, { text: 'ok', author: 'Ben' }, 'a stored note is read back');
}

// ---------- xlsx: a hand-written file ----------
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const MS_REL = 'http://schemas.microsoft.com/office/2017/10/relationships';
const enc = new TextEncoder();
const pkgOf = (parts: Record<string, string>) => ({ names: Object.keys(parts), read: (name: string) => (parts[name] === undefined ? undefined : enc.encode(parts[name])) });
const rels = (items: Array<[string, string, string]>) => `<Relationships xmlns="${PKG}">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.includes('/') ? type : `${REL}/${type}`}" Target="${target}"/>`).join('')}</Relationships>`;
const xlsxFixture = (sheetRels: Array<[string, string, string]>, extra: Record<string, string>): Record<string, string> => ({
  '_rels/.rels': rels([['rId1', 'officeDocument', 'xl/workbook.xml']]),
  'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Review" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', `${MS_REL}/person`, 'persons/person.xml']]),
  'xl/worksheets/sheet1.xml': `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row><row r="2"><c r="B2"><v>5</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="D4:E5"/></mergeCells><legacyDrawing r:id="rId2"/></worksheet>`,
  'xl/worksheets/_rels/sheet1.xml.rels': rels(sheetRels),
  'xl/drawings/vmlDrawing1.vml': '<xml xmlns:v="urn:schemas-microsoft-com:vml"></xml>',
  ...extra,
});
const commentsPart = `<comments xmlns="${MAIN}"><authors><author>Ana Ruiz</author><author>tc={2B1C7F0A-0000-4000-8000-000000000001}</author><author> </author></authors><commentList>`
  + '<comment ref="A1" authorId="0"><text><r><rPr><b/></rPr><t>Ana Ruiz:</t></r><r><t xml:space="preserve">&#10;Check the source_x000D_&#10;before use.</t></r></text></comment>'
  + '<comment ref="D4" authorId="2"><text><t>Plain note on a merge</t></text></comment>'
  + '<comment ref="B2" authorId="1"><text><t>[Threaded comment] Stand-in text for apps without threads. Comment: Is 5 right?</t></text></comment>'
  + '<comment ref="F1" authorId="0"><text><t xml:space="preserve">   </t></text></comment></commentList></comments>';
const threadPart = '<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">'
  + '<threadedComment ref="B2" dT="2026-12-01T10:00:00.00" personId="{P1}" id="{T1}"><text>Is 5 right?</text></threadedComment>'
  + '<threadedComment ref="B2" dT="2026-12-01T11:00:00.00" personId="{P2}" id="{T2}" parentId="{T1}"><text>Yes, from the survey.</text></threadedComment>'
  + '<threadedComment ref="B2" dT="2026-12-01T12:00:00.00" personId="{P9}" id="{T3}" parentId="{T1}"><text>Thanks.</text></threadedComment></ThreadedComments>';
const personPart = '<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><person displayName="Ben Ito" id="{P1}" userId="ben" providerId="None"/><person displayName="Cy Ode" id="{P2}" userId="cy" providerId="None"/></personList>';
{
  const parts = xlsxFixture([['rId1', 'comments', '../comments1.xml'], ['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml'], ['rId3', `${MS_REL}/threadedComment`, '../threadedComments/threadedComment1.xml']], {
    'xl/comments1.xml': commentsPart, 'xl/threadedComments/threadedComment1.xml': threadPart, 'xl/persons/person.xml': personPart,
  });
  const doc = readXlsx(pkgOf(parts), { id: 'x1' });
  const sheet = doc.sheets[0];
  same(sheet.cells.A1, { v: 'Name', note: { text: 'Ana Ruiz:\nCheck the source\nbefore use.', author: 'Ana Ruiz' } }, 'a note is read with its runs joined, its line breaks and its author');
  same(sheet.cells.D4, { note: { text: 'Plain note on a merge' } }, 'a note with a blank author has no author');
  same(sheet.cells.B2, { v: 5, note: { text: 'Is 5 right?\n\nReply from Cy Ode: Yes, from the survey.\n\nReply: Thanks.', author: 'Ben Ito' } }, 'a comment thread is read as a note with its replies, over its stand-in note');
  same(sheet.cells.F1, undefined, 'an empty note is left out');
  const fidelity = Object.fromEntries((doc.fidelity ?? []).map(note => [note.part, note]));
  same([fidelity.Notes?.status, fidelity.Notes?.count, fidelity['Comment threads']?.status, fidelity['Comment threads']?.count, fidelity['Charts, pictures and shapes']], ['kept', 2, 'not-kept', 1, undefined], 'the fidelity table counts notes and threads, and the notes drawing is not a lost shape');
  checkSheetDocument(doc);
}
{
  // Without the thread part, the stand-in note is kept as it is, with no thread id shown as its author.
  const parts = xlsxFixture([['rId1', 'comments', '../comments1.xml'], ['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml']], { 'xl/comments1.xml': commentsPart });
  const doc = readXlsx(pkgOf(parts), { id: 'x2' });
  same(doc.sheets[0].cells.B2.note, { text: '[Threaded comment] Stand-in text for apps without threads. Comment: Is 5 right?' }, 'a stand-in note without its thread is kept without an id for a name');
  const lone = readXlsx(pkgOf(xlsxFixture([['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml']], {})), { id: 'x3' });
  same(Object.fromEntries((lone.fidelity ?? []).map(note => [note.part, note.count]))['Charts, pictures and shapes'], 1, 'a legacy drawing that holds no notes is counted as a shape not kept');
}

// ---------- xlsx: written and read back ----------
const noted = () => {
  const doc = make({
    A1: { v: 'Region', note: { text: 'From the 2025 survey.\nSee tab 2.', author: 'Ana Ruiz' } },
    C3: { v: 7, note: { text: 'Tags <b> & "quotes" stay text.' } },
    B2: { note: { text: 'Only a note' } },
  });
  doc.sheets.push({ ...emptySheetDocument('n2', 'x').sheets[0], id: 's2', name: 'Second', cells: { AA10: { v: 1, note: { text: 'On sheet two', author: 'Ben Ito' } } } });
  return doc;
};
{
  const doc = noted();
  const written = writeXlsx(doc);
  const files = Object.fromEntries(written.parts);
  const comments1 = xmlTree(files['xl/comments1.xml']);
  same(xmlChildren(xmlChildren(comments1, 'authors')[0], 'author').map(item => item.text), ['Ana Ruiz', ''], 'the first comments part lists each author once (no name is the empty author)');
  same(xmlChildren(xmlChildren(comments1, 'commentList')[0], 'comment').map(item => item.attrs.ref), ['A1', 'B2', 'C3'], 'notes are written in row order');
  same(['xl/comments2.xml', 'xl/drawings/vmlDrawing1.vml', 'xl/drawings/vmlDrawing2.vml'].map(name => name in files), [true, true, true], 'each sheet with notes gets its comments part and drawing');
  same([files['[Content_Types].xml'].includes('Extension="vml"'), files['[Content_Types].xml'].includes('/xl/comments2.xml')], [true, true], 'the package names the new parts');
  same([files['xl/worksheets/sheet1.xml'].includes('<legacyDrawing r:id='), files['xl/worksheets/_rels/sheet1.xml.rels'].includes('../comments1.xml')], [true, true], 'the sheet points at its notes');
  same(files['xl/drawings/vmlDrawing2.vml'].includes('<o:idmap v:ext="edit" data="2"/>') && files['xl/drawings/vmlDrawing2.vml'].includes('_x0000_s2049') && files['xl/drawings/vmlDrawing2.vml'].includes('<x:Row>9</x:Row><x:Column>26</x:Column>'), true, 'each sheet\'s note boxes use their own block of shape ids and name their cell');
  same(written.fidelity.find(note => note.part === 'Notes')?.count, 4, 'the save counts the notes it wrote');
  const back = readXlsx(pkgOf(files), { id: 'x4' });
  same([back.sheets[0].cells.A1.note, back.sheets[0].cells.C3.note, back.sheets[0].cells.B2, back.sheets[1].cells.AA10.note],
    [{ text: 'From the 2025 survey.\nSee tab 2.', author: 'Ana Ruiz' }, { text: 'Tags <b> & "quotes" stay text.' }, { note: { text: 'Only a note' } }, { text: 'On sheet two', author: 'Ben Ito' }], 'notes come back from our own xlsx');
  const plain = Object.fromEntries(writeXlsx(make({ A1: { v: 1 } })).parts);
  same([Object.keys(plain).some(name => name.includes('comments') || name.endsWith('.vml')), plain['[Content_Types].xml'].includes('vml')], [false, false], 'a sheet without notes writes no notes parts');
}

// ---------- ODS: written and read back, and a hand-written cell ----------
{
  const doc = noted();
  const written = writeOds(doc);
  const content = Object.fromEntries(written.parts)['content.xml'];
  same(content.includes('<office:annotation><dc:creator>Ana Ruiz</dc:creator><text:p>From the 2025 survey.</text:p><text:p>See tab 2.</text:p></office:annotation>'), true, 'a note is written as the cell\'s annotation with its author and paragraphs');
  same(written.fidelity.find(note => note.part === 'Notes')?.status, 'kept', 'the ODS save says notes are kept');
  const back = readOds(pkgOf(Object.fromEntries(written.parts)), { id: 'o1' });
  same([back.sheets[0].cells.A1, back.sheets[0].cells.C3, back.sheets[0].cells.B2?.note, back.sheets[1].cells.AA10.note],
    [{ v: 'Region', note: { text: 'From the 2025 survey.\nSee tab 2.', author: 'Ana Ruiz' } }, { v: 7, note: { text: 'Tags <b> & "quotes" stay text.' } }, { text: 'Only a note' }, { text: 'On sheet two', author: 'Ben Ito' }], 'notes come back from our own ODS');
}

// ---------- CSV ----------
{
  const result = writeCsv(noted());
  same(result.fidelity.find(note => note.part === 'Notes'), { part: 'Notes', status: 'not-kept', detail: 'Notes on cells are not part of a CSV file.', count: 3 }, 'a CSV save says its notes are not kept');
  same(result.text.includes('survey'), false, 'a note is not written into the CSV text');
}

if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('sheet notes: all checks passed');
