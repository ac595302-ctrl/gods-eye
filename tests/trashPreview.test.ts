// What the Recycle Bin shows of an item before it is deleted (21 Dec 2026). Synthetic data only; no model runs.
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { boundedText, isPictureAddress, readableFields, textPreview, valuePreview, PREVIEW_LIMITS } from '../src/shared/itemPreview';
import { previewOriginalBytes, textOf } from '../src/platform/workspace/server/originalPreview';
import { mediaType } from '../src/platform/workspace/server/originalStore';
import { saveDocxFile } from '../src/platform/documents/server/docFiles';
import { emptyStudioDocument } from '../src/platform/documents/shared/docModel';
import { openSheetFile, saveXlsxFile } from '../src/platform/sheets/server/sheetFiles';
import { createZipStream } from '../src/platform/export/server/zipStream';
import { chatPreview } from '../src/features/ask-ai/server/research/chatStorageRoutes';

const original = (name: string, mimeType = 'application/octet-stream', bytes = 1) => ({ id: 'file-1', name, mimeType, bytes, sha256: 'x', createdAt: '2026-12-21T00:00:00.000Z' });
const preview = (name: string, bytes: Buffer, mimeType?: string, whole = true) => previewOriginalBytes(original(name, mimeType, bytes.length), bytes, whole);

// Pictures, sound, video and PDF come from the file itself; the picture's kind is read from its bytes.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
assert.deepEqual(await preview('note.bin', png), { show: 'picture', file: { id: 'file-1', name: 'note.bin', mimeType: 'image/png', bytes: png.length } });
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
assert.equal((await preview('photo.webp', webp)).file?.mimeType, 'image/webp');
assert.equal(mediaType(webp, 'image/webp'), 'image/webp', 'a WebP picture is kept as a picture');
const avif = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypavif'), Buffer.alloc(8)]);
assert.equal(mediaType(avif, 'image/avif'), 'image/avif', 'an AVIF picture is not a sound file');
assert.equal((await preview('talk.m4a', Buffer.alloc(40, 1), 'audio/mp4')).show, 'audio');
assert.equal((await preview('clip.mp4', Buffer.alloc(40, 1), 'video/mp4')).show, 'video');
assert.deepEqual([(await preview('paper', Buffer.from('%PDF-1.7\n...'))).show, (await preview('paper', Buffer.from('%PDF-1.7\n...'))).file?.mimeType], ['pdf', 'application/pdf']);

// Text and code.
assert.deepEqual(await preview('a.txt', Buffer.from('Harbor cranes stopped.\nTwo ships wait.')), { show: 'text', text: 'Harbor cranes stopped.\nTwo ships wait.' });
assert.deepEqual(await preview('a.ts', Buffer.from('const a = 1;\n')), { show: 'text', text: 'const a = 1;\n', code: true });
assert.equal((await preview('a.json', Buffer.from('{"a":[1,2]}'))).text, '{\n  "a": [\n    1,\n    2\n  ]\n}');
assert.equal((await preview('a.txt.gz', gzipSync(Buffer.from('Packed words')))).text, 'Packed words');
const accents = Buffer.from('é'.repeat(200_000));
const long = await preview('long.txt', accents);
assert.equal(long.text!.length, PREVIEW_LIMITS.text); assert.ok(!long.text!.includes('�'), 'the cut never breaks a letter'); assert.match(long.note!, /This is the start/);
assert.match((await preview('start.log', Buffer.from('first line\n'), undefined, false)).note!, /This is the start/, 'the start of a large file says so');
assert.equal(textOf(Buffer.from([0xff, 0xfe, 0x41, 0x00])), 'A'); assert.equal(textOf(Buffer.from([0x63, 0x61, 0x66, 0xe9])), 'café');
assert.match((await preview('thing.bin', Buffer.from([1, 0, 2, 3]))).note!, /no preview/);
assert.equal((await preview('empty.txt', Buffer.alloc(0))).note, 'This item is empty.');
const svg = await preview('mark.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>'));
assert.equal(svg.show, 'picture'); assert.match(svg.image!, /^data:image\/svg\+xml;base64,/, 'a drawing is only ever an image source, so its scripts never run');

// Documents, sheets and archives show their words, rows and names.
const doc = emptyStudioDocument('d', 'Port note');
doc.blocks = [{ id: 'h', kind: 'heading', level: 1, runs: [{ text: 'Port note' }] }, { id: 'p', kind: 'paragraph', runs: [{ text: 'Cranes stopped at noon.' }] }];
const docx = await preview('note.docx', (await saveDocxFile(doc)).bytes);
assert.equal(docx.show, 'text'); assert.match(docx.text!, /Port note\n\nCranes stopped at noon\./);
const csv = await preview('ships.csv', Buffer.from('Ship,Waiting\nAurora,4\nBoreas,12\n'));
assert.deepEqual(csv, { show: 'table', rows: [['Ship', 'Waiting'], ['Aurora', '4'], ['Boreas', '12']] });
const book = await saveXlsxFile(openSheetFile(Buffer.from('Ship,Waiting\n' + Array.from({ length: 90 }, (_, index) => `Ship ${index},${index}`).join('\n')), 'ships.csv', 's'));
const xlsx = await preview('ships.xlsx', book.bytes);
assert.equal(xlsx.rows!.length, PREVIEW_LIMITS.rows); assert.equal(xlsx.note, 'This shows the first 60 of 91 rows.');
const parts: Buffer[] = [], zip = createZipStream({ async write(chunk) { parts.push(chunk); } });
await zip.add('docs/a.txt', ['a']); await zip.add('b.txt', ['b']); await zip.finish();
assert.deepEqual(await preview('pack.zip', Buffer.concat(parts)), { show: 'names', names: ['docs/a.txt', 'b.txt'], note: 'This archive holds 2 files.' });
assert.match((await preview('broken.docx', Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(40)]))).note!, /could not be read/);

// Saved work without a reader of its own: words first, then its fields, never ids or hashes.
assert.ok(isPictureAddress('data:image/png;base64,AAAA')); assert.ok(!isPictureAddress('data:text/html;base64,AAAA')); assert.ok(!isPictureAddress('https://example.test/a.png'));
const fields = readableFields({ id: 'x', sourceId: 'y', contentHash: 'z', title: 'Watch', createdAt: 1_790_000_000_000, active: true, ratio: .25, filters: { minPrice: 5 }, results: [{ symbol: 'AAPL' }, { symbol: 'MSFT' }], body: 'A long enough note about the harbor and its cranes.' });
assert.deepEqual(fields.fields.map(field => field.name), ['Title', 'Created at', 'Active', 'Ratio', 'Filters: min price', 'Results']);
assert.equal(fields.fields.at(-1)!.value, 'AAPL, MSFT'); assert.equal(fields.text, 'A long enough note about the harbor and its cranes.');
assert.equal(valuePreview('data:image/png;base64,AAAA').show, 'picture');
assert.equal(valuePreview('{"summary":"Short"}').fields![0].value, 'Short');
assert.equal(valuePreview({}).show, 'none'); assert.equal(textPreview('  ').show, 'none');
assert.deepEqual(boundedText('one two three', 9), { text: 'one two', cut: true });

// A chat: its last exchanges in full, and why an answer is missing.
const turn = (index: number, answer = `Answer ${index}`, state = 'completed') => ({ id: String(index), engine: 'codex', model: 'm', question: `Question ${index}`, answer, state, citations: [], traces: [] });
const chat = (turns: unknown[]) => chatPreview({ id: 'c', projectId: 'p', title: 't', summary: '', updatedAt: '', turns } as never);
const many = chat([...Array.from({ length: 50 }, (_, index) => turn(index)), turn(50, '', 'cancelled')]);
assert.equal(many.turns!.length, PREVIEW_LIMITS.turns); assert.deepEqual(many.turns!.at(-1), { question: 'Question 50', answer: 'This run was stopped.' }); assert.equal(many.note, 'These are the last 40 of 51 questions.');
assert.equal(chat([]).show, 'none');
console.log('Trash previews: pictures, media, text, code, documents, sheets, archives, saved fields and chats pass.');
