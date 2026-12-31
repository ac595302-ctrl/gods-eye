import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Editing together, both ways (22 Dec 2026): three people, each with their own app. Through a shared folder each has their
// own copy of it, which an invented cloud program keeps in step late, in any order and only while the person is online.
// On the network the lines run over this computer's own loopback address and are cut at any moment. They write, close,
// open again and are away for a while. In the end everyone has the same document, and every change is there once.
const { TogetherService } = await import('../src/platform/studio/together/server/togetherService');
const { TogetherStore } = await import('../src/platform/studio/together/server/togetherStore');
const { SharedCopy } = await import('../src/platform/studio/together/client/sharedCopy');
const { outlineAdapter, outlineChanges, outlineOf, outlineState } = await import('../src/platform/studio/together/shared/outlineShared');
const { documentOutline, outlineDocument } = await import('../src/platform/studio/together/shared/outlineDocuments');
const { emptyStudioDocument } = await import('../src/platform/documents/shared/docModel');
type Doc = ReturnType<typeof emptyStudioDocument>;
let seed = Number(process.env.SEED ?? 5);
const pick = (count: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % count; };
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
let root = '';
const text = (doc: Doc) => doc.blocks.map(block => ('runs' in block ? block.runs.map(run => run.text).join('') : block.kind)).join('\n');
const every = 20;

class Person {
  left: any = null; folder: string; service!: InstanceType<typeof TogetherService>; copy: any = null; doc!: Doc; docId: string; online = true; names = 0; stop?: () => void; ended = ''; line = randomUUID();
  constructor(readonly name: string) { this.folder = path.join(root, name, 'Shared'); fs.mkdirSync(this.folder, { recursive: true }); this.docId = `doc-${name}`; this.start(); }
  start() { this.service = new TogetherService(new TogetherStore(path.join(root, name(this), 'data')), { vault: { seal: text => text, open: text => String(text) }, address: () => '127.0.0.1', retry: [30, 60], every, pauseAfter: 200, large: { steps: 60, bytes: 1e9 } }); }
  shown() { return outlineDocument(outlineOf(this.copy.log.state), this.doc); }
  async open() {
    this.line = randomUUID();
    this.stop = this.service.connect(this.line, event => { if (event.type === 'view') this.ended = event.view.reason && event.view.line === 'ended' ? event.view.reason : ''; else this.copy?.event(JSON.parse(JSON.stringify(event))); });
    const calls = {
      content: async (docId: string, me: string, was?: string) => { const got = await this.service.content(docId, this.line, me, was); return JSON.parse(JSON.stringify({ ...got, saved: JSON.parse(got.saved.toString('utf8')) })); },
      sync: async (docId: string, me: string, sent: any) => { if (!pick(40)) throw new Error('No answer.'); return JSON.parse(JSON.stringify(await this.service.sync(docId, this.line, me, JSON.parse(JSON.stringify(sent))))); },
      start: (docId: string, mark: any, saved: unknown) => this.service.start(docId, this.line, mark, Buffer.from(JSON.stringify(saved))),
    };
    const copy = new SharedCopy(calls, 'document', this.docId, outlineAdapter, { changed: () => { this.doc = this.shown(); }, left: { read: () => this.left, write: left => { this.left = left && JSON.parse(JSON.stringify(left)); } } });
    await copy.open(); this.copy = copy; this.doc ??= emptyStudioDocument(this.docId, ''); this.doc = this.shown();
  }
  edit(change: (doc: Doc) => void) {
    const next = structuredClone(this.doc); change(next);
    this.copy.change(outlineChanges(this.copy.log.state, documentOutline(next, this.copy.log.state, () => `${this.name}${randomUUID().slice(0, 8)}${this.names++}`), this.copy.log.next), { what: 'Edit' });
    this.doc = this.shown();
  }
  /** The line to the others breaks. */
  cut() { void (this.service as any).sessions.get(this.docId)?.then((session: any) => { session?.wire.line?.end('closed'); for (const line of session?.wire.lines?.values() ?? []) if (pick(2)) line.end('closed'); }); }
  async close() { const copy = this.copy; this.copy = null; await copy.close(); await this.service.close(this.docId, this.line); this.stop?.(); }
  /** The app ends and starts again. */
  async restart() { if (this.copy) await this.close(); await this.service.stop(); this.start(); }
}
function name(person: Person) { return person.name; }

/** The invented cloud program: every file goes from the one who wrote it to the others who are online. */
class Cloud {
  readonly seen = new Map<string, string>(); readonly there = new Set<string>(); on = true; readonly gone = new Set<string>();
  constructor(readonly people: Person[]) {}
  round(all: boolean) {
    const online = this.people.filter(person => person.online), list = (person: Person) => (fs.existsSync(person.folder) ? fs.readdirSync(person.folder, { recursive: true, withFileTypes: true }).filter(item => item.isFile() && !item.name.endsWith('.part')).map(item => path.relative(person.folder, path.join(item.parentPath, item.name))) : []);
    for (const person of online) {
      const files = new Set(list(person));
      for (const key of [...this.there]) if (key.startsWith(`${person.name}:`) && !files.has(key.slice(person.name.length + 1))) { this.gone.add(key.slice(person.name.length + 1)); this.there.delete(key); }
      for (const file of files) if (this.gone.has(file)) { fs.rmSync(path.join(person.folder, file), { force: true }); this.there.delete(`${person.name}:${file}`); } else this.there.add(`${person.name}:${file}`);
    }
    for (const from of online) for (const file of list(from)) for (const to of online) {
      if (to === from || (!all && pick(3))) continue;
      const source = fs.readFileSync(path.join(from.folder, file)), target = path.join(to.folder, file), key = `${to.name}:${file}`;
      // Each file has one writer, so the longer one, or the one of its writer, is the newer one.
      const writer = this.people.find(person => person.writes(file)); if (writer && writer !== from) { if (writer.online || (fs.existsSync(target) && fs.statSync(target).size >= source.length)) continue; }
      if (writer === to || (fs.existsSync(target) && fs.readFileSync(target).equals(source))) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(`${target}.part`, source); fs.renameSync(`${target}.part`, target); this.there.add(key);
    }
  }
}
interface Person { self?: string; writes(file: string): boolean }
Person.prototype.writes = function writes(this: Person, file: string) { const link = fs.existsSync(path.join(root, this.name, 'data')) ? fs.readdirSync(path.join(root, this.name, 'data')).map(folder => { try { return JSON.parse(fs.readFileSync(path.join(root, this.name, 'data', folder, 'link.json'), 'utf8')).self as string; } catch { return ''; } }) : []; return link.some(self => self && file.includes(self)); };

async function together(way: 'folder' | 'network') {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'together-')));
  const people = ['ann', 'ben', 'cleo'].map(item => new Person(item)), [ann, ben] = people, cloud = new Cloud(people), markers = new Set<string>(), undone = new Set<string>(), inside = new Map<string, string>(), dropped = new Set<string>();
let count = 0, closes = 0, aways = 0, restarts = 0;
try {
  const first = emptyStudioDocument('doc-ann', 'Harbour report'); first.blocks = [{ id: 'one', kind: 'paragraph', runs: [{ text: 'The north quay is deep.' }] }]; ann.doc = first;
  const saved = Buffer.from(JSON.stringify(outlineAdapter.save(outlineState(documentOutline(first, null, () => 'none'))))), about = { kind: 'document' as const, title: 'Harbour: report', name: 'Ann', way };
  const view = await ann.service.share('doc-ann', way === 'folder' ? { ...about, folder: ann.folder } : about, saved);
  assert.equal(view.way, way); await ann.open();
  if (way === 'folder') {
    assert.ok(fs.existsSync(path.join(ann.folder, 'Harbour report.together', 'about.json')));
    await assert.rejects(ben.service.join('doc-ben', { name: 'Ben', folder: ben.folder }), /no shared document in this folder/);
    await assert.rejects(ben.service.join('doc-ben', { name: ' ', folder: ben.folder }), /name that the others see/);
    cloud.round(true);
  }
  for (const person of people.slice(1)) { const joined = await person.service.join(person.docId, way === 'folder' ? { name: person.name, folder: person.folder } : { name: person.name, code: (await ann.service.invite('doc-ann')).invite!.code }); assert.equal(joined.title, 'Harbour: report'); await person.open(); }
  assert.equal((await ben.service.join('other', way === 'folder' ? { name: 'Ben', folder: ben.folder } : { name: 'Ben', code: (await ann.service.invite('doc-ann')).invite!.code })).docId, 'doc-ben', 'the same shared document is not opened twice');

  const rounds = Number(process.env.ROUNDS ?? 450);
  for (let n = 0; n < rounds; n++) {
    const person = people[pick(3)];
    if (!pick(60)) { if (person.copy) { await person.close(); closes++; } } else if (!pick(60)) { await person.restart(); restarts++; } else if (!pick(25)) { if (way === 'folder') person.online = !person.online; else person.cut(); aways++; }
    if (!person.copy && !pick(3)) await person.open();
    if (person.copy) {
      // Every change puts in one letter that nobody else ever writes.
      const mark = String.fromCharCode(0xe000 + count++), before = text(person.doc), was = person.doc.blocks.map(block => block.id);
      if (!pick(3)) person.edit(doc => { doc.blocks.splice(pick(doc.blocks.length + 1), 0, { id: `${person.name}-${count}-${randomUUID().slice(0, 6)}`, kind: 'paragraph', runs: [{ text: `Quay ${mark}` }] }); markers.add(mark); });
      else if (!pick(12)) { if (person.copy.undo()) { person.doc = person.shown(); const now = text(person.doc), stays = new Set(person.doc.blocks.map(block => block.id)); for (const id of was) if (!stays.has(id)) dropped.add(id); for (const letter of before) if (letter >= '\ue000' && !now.includes(letter)) undone.add(letter); } }
      else person.edit(doc => { const block = doc.blocks[pick(doc.blocks.length)]; if ('runs' in block) { inside.set(mark, block.id); const now = block.runs.map(run => run.text).join(''), at = pick(now.length + 1); block.runs = [{ text: `${now.slice(0, at)}${mark}${'abc defgh'.slice(pick(8))}${now.slice(at)}` }]; markers.add(mark); } });
    }
    if (!pick(2)) cloud.round(false);
    if (!pick(3)) await wait(pick(40));
  }
  for (const person of people) { person.online = true; if (!person.copy) await person.open(); }
  const done = () => people.every(person => !person.copy.unsent && text(person.doc) === text(ann.doc)) && new Set(people.map(person => JSON.stringify(Object.entries(person.copy.log.standing.have).sort()))).size === 1;
  for (let n = 0; n < 400 && !done(); n++) { cloud.round(true); await wait(25); }
  await wait(200); cloud.round(true); await wait(200);
  if (!done()) for (const person of people) console.log(person.name, person.ended, JSON.stringify((await person.service.view(person.docId))?.line), person.copy.unsent, JSON.stringify(person.copy.log.standing).slice(0, 900), text(person.doc).length);
  assert.ok(done(), 'everyone ends with the same document');
  const all = text(ann.doc), times = new Map<string, number>(); for (const letter of all) if (letter >= '\ue000') times.set(letter, (times.get(letter) ?? 0) + 1);
  // What someone typed in a paragraph that another person took back goes with it.
  const missing = [...markers].filter(mark => !times.has(mark) && !undone.has(mark) && !dropped.has(inside.get(mark) ?? '')), twice = [...times].filter(([, found]) => found > 1);
  console.log(`${way}: ${markers.size} changes, ${undone.size} taken back by Undo; ${closes} times closed, ${restarts} apps started again, ${aways} times away or back; ${way === 'folder' ? `${fs.readdirSync(path.join(ann.folder, 'Harbour report.together')).length} files` : 'no folder'}, start at ${ann.copy.log.floor?.t ?? 0}`);
  assert.equal(twice.length, 0, 'nothing is there twice'); assert.equal(missing.length, 0, `${missing.length} changes are lost: ${missing.map(mark => mark.charCodeAt(0) - 0xe000)}`);
} finally { for (const person of people) { if (person.copy) await person.close().catch(() => undefined); await person.service.stop(); } fs.rmSync(root, { recursive: true, force: true }); }
}
await together('folder'); await together('network');
console.log('Everyone who edits together ends with the same document, through a folder and over the network.');
