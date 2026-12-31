import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readZip, readTar, safeArchiveName } from '../src/features/ask-ai/server/research/archiveReader';
import { officeText } from '../src/features/ask-ai/server/research/officeReader';
import { ResearchAttachments } from '../src/features/ask-ai/server/research/attachments';
import { zip, tar, wav } from './fixtures/researchFiles';
import { mediaProjection, pageMediaProjection } from '../src/features/ask-ai/server/research/mediaReader';

for (const name of ['/etc/passwd', '../escape', 'nested/../escape', 'C:drive', 'a\\b', 'a\0b']) assert.throws(() => safeArchiveName(name));
assert.equal((await readZip(zip({ 'notes/a.txt': 'Hello' }, true)))[0].data.toString(), 'Hello');
await assert.rejects(readZip(zip({ '../escape': 'bad' })), /unsafe/);
await assert.rejects(readZip(zip({ 'bomb.txt': Buffer.alloc(100000) }, true)), /limits/);
const badCrc = zip({ 'data': 'abc' }); badCrc[34] ^= 1; await assert.rejects(readZip(badCrc));
const encrypted = zip({ 'data': 'abc' }); const central = encrypted.indexOf(Buffer.from('504b0102', 'hex')); encrypted.writeUInt16LE(1, central + 8); await assert.rejects(readZip(encrypted));
const symlink = zip({ 'link': 'target' }); symlink.writeUInt32LE(0xa0000000, symlink.indexOf(Buffer.from('504b0102', 'hex')) + 38); await assert.rejects(readZip(symlink));
assert.equal((await readTar(tar('notes.txt', 'Tar evidence')))[0].data.toString(), 'Tar evidence');
assert.equal((await readTar(gzipSync(tar('notes.txt', 'Gzip evidence')), true))[0].name, 'notes.txt');
await assert.rejects(readTar(tar('../escape', 'bad'))); await assert.rejects(readTar(tar('link', 'target', '2')));
const word = zip({ 'word/document.xml': '<w:document xmlns:w="word"><w:p><w:r><w:t>Word evidence</w:t></w:r></w:p></w:document>' });
assert.match(await officeText('document.docx', word), /Word evidence/);
assert.match(await officeText('slides.pptx', zip({ 'ppt/slides/slide1.xml': '<a:p xmlns:a="draw"><a:r><a:t>Slide evidence</a:t></a:r></a:p>', 'ppt/slides/_rels/slide1.xml.rels': '<Relationships><Relationship Id="r1" Type="http://office/notesSlide" Target="../notesSlides/notesSlide8.xml"/></Relationships>', 'ppt/notesSlides/notesSlide8.xml': '<a:p xmlns:a="draw"><a:r><a:t>Speaker note</a:t></a:r></a:p>' })), /Slide evidence\nSpeaker note/);
const workbook = zip({ 'xl/workbook.xml': '<workbook xmlns:r="rel"><sheets><sheet name="Budget" r:id="r2"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r2" Target="worksheets/sheet1.xml"/></Relationships>', 'xl/sharedStrings.xml': '<sst><si><t>Revenue</t></si></sst>', 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1"><f>2+2</f><v>4</v></c></row></sheetData></worksheet>' });
const sheet = await officeText('budget.xlsx', workbook); assert.match(sheet, /Budget/); assert.match(sheet, /A1: Revenue/); assert.match(sheet, /B1: 4 \[cached formula/);
for (const extension of ['odt', 'ods', 'odp']) assert.equal(await officeText(`file.${extension}`, zip({ 'content.xml': '<doc xmlns:text="text"><text:p>OpenDocument</text:p></doc>' })), 'OpenDocument');
await assert.rejects(officeText('bad.docx', zip({ 'word/document.xml': '<!DOCTYPE doc [<!ENTITY a SYSTEM "file:///etc/passwd">]><w:p/>' })), /entities/);
const store = new ResearchAttachments(); const doc = await store.add('document.docx', word); assert.equal(doc.kind, 'office'); assert.match(store.resolve([doc.id])[0].text!, /Word evidence/);
const archive = await store.add('evidence.zip', zip({ 'a.txt': 'Important', 'payload.exe': Buffer.from([0, 255]) })); const content = store.resolve([archive.id])[0].text!; assert.match(content, /Important/); assert.match(content, /binary member listed/);
await assert.rejects(store.add('legacy.doc', Buffer.from('not a modern document')), /not supported/);
const cancelled = new AbortController(); cancelled.abort(); await assert.rejects(store.add('notes.txt', Buffer.from('no'), cancelled.signal), /cancelled/);
let completePdf!: (text: string) => void;
const clearingStore = new ResearchAttachments(Date.now, () => new Promise(resolve => { completePdf = resolve; }));
const pendingPdf = clearingStore.add('pending.pdf', Buffer.from('%PDF-synthetic'));
clearingStore.clear(); completePdf('Delayed text'); await assert.rejects(pendingPdf, /cancelled/, 'clearing staging invalidates in-flight decoding');
let mediaInstalled = false; try { execFileSync(process.env.GODS_EYE_FFPROBE_PATH || 'ffprobe', ['-version'], { stdio: 'ignore' }); mediaInstalled = true; } catch {}
if (mediaInstalled) {
  // Without the speech model the answer carries the code that shows its setup; nothing is attached half.
  await assert.rejects(store.add('tone.wav', wav()), (error: any) => error.code === 'speech-model-needed' && error.status === 409 && /needs a model/.test(error.message));
  const heard = await mediaProjection(wav(), false, undefined, [], async samples => { assert.equal(samples.length, 16000); return 'Synthetic words.'; });
  assert.equal(heard.spoken, 'Synthetic words.'); assert.ok(heard.audio!.length > 30000); assert.match(heard.text, /1.0 seconds/); assert.match(heard.text, /machine-generated/);
  await assert.rejects(store.add('fake.mp3', Buffer.from('Not audio')), /decoded safely/);
  await assert.rejects(store.add('long.wav', wav(181)), /three minutes/);
  const root = mkdtempSync(path.join(os.tmpdir(), 'research-video-test-'));
  try { const file = path.join(root, 'sample.mp4'); execFileSync(process.env.GODS_EYE_FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=96x64:d=1', '-c:v', 'mpeg4', '-threads', '1', file]); const video = await store.add('sample.mp4', readFileSync(file)); const frames = store.resolve([video.id])[0].frames!; assert.equal(video.kind, 'video'); assert.ok(frames.length > 0 && frames.length <= 6); assert.equal(frames[0].mime, 'image/jpeg'); } finally { rmSync(root, { recursive: true, force: true }); }
} else console.log('SKIP: media conversions require FFmpeg/ffprobe.');
// A computer without FFmpeg: the page opened the recording and sent its sound and pictures along.
const path_ = process.env.PATH, tools = [process.env.GODS_EYE_FFMPEG_PATH, process.env.GODS_EYE_FFPROBE_PATH];
try {
  process.env.GODS_EYE_FFMPEG_PATH = process.env.GODS_EYE_FFPROBE_PATH = '/nowhere/tool';
  await assert.rejects(store.add('tone.wav', wav()), (error: any) => error.code === 'speech-decode' && error.status === 415);
} finally { process.env.PATH = path_; for (const [index, key] of ['GODS_EYE_FFMPEG_PATH', 'GODS_EYE_FFPROBE_PATH'].entries()) if (tools[index] === undefined) delete process.env[key]; else process.env[key] = tools[index]; }
const picture = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), say = async () => 'Words from the page.';
const fromPage = await pageMediaProjection({ sound: wav(), frames: [picture, picture], seconds: 1 }, true, undefined, say);
assert.match(fromPage.text, /Video clip: 1.0 seconds. 2 evenly sampled frames/); assert.match(fromPage.text, /Words from the page/); assert.equal(fromPage.frames![1].label, 'Video sample near 0.5 seconds');
assert.match((await pageMediaProjection({ sound: null, frames: [picture], seconds: 2 }, true, undefined, say)).text, /No audio track/);
await assert.rejects(pageMediaProjection({ sound: Buffer.from('RIFF nothing'), frames: [], seconds: 1 }, false, undefined, say), /expected media stream/);
await assert.rejects(pageMediaProjection({ sound: null, frames: [Uint8Array.from([1, 2, 3, 4])], seconds: 1 }, true, undefined, say), /video frames/);
await assert.rejects(pageMediaProjection({ sound: wav(), frames: [], seconds: 900 }, false, undefined, say), /three minutes/);
await assert.rejects(store.add('tone.wav', wav(), undefined, { sound: wav(), frames: [], seconds: 1 }), (error: any) => error.code === 'speech-model-needed');
store.clear();
console.log('Research Office/archive/media format and hostile-file tests passed.');
