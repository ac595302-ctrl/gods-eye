import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// The line of a shared session on the local network (22 Dec 2026): who gets in and who does not, what a listener on the
// network can read, what a changed or repeated frame does, and how a session ends. Only loopback, only invented text.
const { TogetherService } = await import('../src/platform/studio/together/server/togetherService');
const { TogetherStore } = await import('../src/platform/studio/together/server/togetherStore');
const { SecureLine } = await import('../src/platform/studio/together/server/secureLine');
const { readCode, writeCode } = await import('../src/platform/studio/together/shared/inviteCode');
const { outlineAdapter, outlineState } = await import('../src/platform/studio/together/shared/outlineShared');
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const until = async (test: () => boolean | Promise<boolean>, what: string) => { for (let n = 0; n < 750; n++) { if (await test()) return; await wait(20); } assert.fail(what); };

// ---------- the code ----------
for (let n = 0; n < 2_000; n++) {
  const invite = { address: `192.168.${n % 256}.${(n * 7) % 256}`, port: 1 + (n * 31) % 65_535, secret: Uint8Array.from({ length: 12 }, () => Math.floor(Math.random() * 256)) }, code = writeCode(invite), back = readCode(` ${code.toLowerCase().replaceAll('-', ' ')} `)!;
  assert.deepEqual([back.address, back.port, [...back.secret]], [invite.address, invite.port, [...invite.secret]]);
  assert.match(code, /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){5}$/);
}
assert.equal(readCode('not a code'), null);
{ let accepted = 0; const code = writeCode({ address: '192.168.1.20', port: 50_123, secret: new Uint8Array(12).fill(9) }); for (let at = 0; at < code.length; at++) for (const letter of '0123456789ABCDEFGHJKMNPQRSTVWXYZ') if (code[at] !== '-' && code[at] !== letter && readCode(code.slice(0, at) + letter + code.slice(at + 1))) accepted++; assert.ok(accepted <= 30, `${accepted} of 930 codes with one wrong letter are taken for a code`); }

// ---------- the encrypted line ----------
/** A wire between two ends that a third one on the network can read, change and repeat. */
async function wire(change: (bytes: Buffer, from: 'guest' | 'host', at: number) => Buffer[]) {
  const seen: Buffer[] = [], secret = Buffer.alloc(32, 4), got: string[] = [], reasons: string[] = [];
  let host!: ReturnType<typeof SecureLine.answer>, counts = { guest: 0, host: 0 };
  const hosts = net.createServer(socket => { host = SecureLine.answer(socket, () => secret); host.onMessage = (message, body) => { got.push(`${message.type}:${body.toString('utf8').slice(0, 20)}`); host.send({ type: 'fine' }); }; host.onClose = reason => { reasons.push(`host ${reason}`); }; });
  await new Promise<void>(done => hosts.listen(0, '127.0.0.1', done));
  const middle = net.createServer(socket => {
    const on = net.connect((hosts.address() as net.AddressInfo).port, '127.0.0.1');
    socket.on('data', bytes => { seen.push(bytes); for (const part of change(bytes, 'guest', counts.guest++)) on.write(part); }); on.on('data', bytes => { seen.push(bytes); for (const part of change(bytes, 'host', counts.host++)) socket.write(part); });
    socket.on('error', () => on.destroy()); on.on('error', () => socket.destroy()); socket.on('close', () => on.destroy()); on.on('close', () => socket.destroy());
  });
  await new Promise<void>(done => middle.listen(0, '127.0.0.1', done));
  const socket = net.connect((middle.address() as net.AddressInfo).port, '127.0.0.1'); await new Promise<void>(done => socket.once('connect', () => done()));
  const guest = SecureLine.call(socket, { mode: 'code', key: '' }, secret), answers: string[] = [];
  guest.onMessage = message => { answers.push(message.type); }; guest.onClose = reason => { reasons.push(`guest ${reason}`); };
  await Promise.race([new Promise<void>(done => { guest.ready = done; }), wait(500)]);
  return { seen, got, answers, reasons, guest, host: () => host, end: () => { guest.end('closed'); host?.end('closed'); hosts.close(); middle.close(); } };
}
{
  const line = await wire(bytes => [bytes]);
  line.guest.send({ type: 'steps', words: 'the harbour is deep' }, Buffer.from('north quay')); await until(() => line.answers.length === 1, 'the answer comes');
  assert.deepEqual(line.got, ['steps:north quay']);
  const large = Buffer.alloc(3 * 1024 * 1024, 'quay'); line.guest.send({ type: 'start' }, large); await until(() => line.got.length === 2, 'a message of many frames comes whole');
  const heard = Buffer.concat(line.seen).toString('latin1'); for (const word of ['harbour', 'quay', 'steps', 'fine']) assert.ok(!heard.includes(word), `${word} can be read on the network`);
  assert.deepEqual(line.reasons, []); line.end();
}
for (const [what, change] of [
  ['changed', (bytes: Buffer, from: string, at: number) => { if (from === 'guest' && at === 1) { bytes = Buffer.from(bytes); bytes[bytes.length - 20] ^= 1; } return [bytes]; }],
  ['repeated', (bytes: Buffer, from: string, at: number) => (from === 'guest' && at >= 1 ? [bytes, bytes] : [bytes])],
  ['taken out', (bytes: Buffer, from: string, at: number) => (from === 'guest' && at === 1 ? [] : [bytes])],
] as const) {
  const line = await wire(change as any); const before = line.seen.length; line.guest.send({ type: 'one' }); await until(() => line.seen.length > before, 'the first one is on its way alone'); await wait(60); line.guest.send({ type: 'two' }); await until(() => line.reasons.some(reason => reason.startsWith('host')), `a frame that was ${what} ends the line`);
  assert.ok(line.got.length <= 1 && !line.got.includes('two:'), `what came after a frame that was ${what} is not used`); assert.ok(line.reasons.includes('host wrong')); line.end();
}
{ // Someone who changes the keys on the way does not get a line.
  const line = await wire((bytes, from, at) => { if (from === 'host' && at === 0) { bytes = Buffer.from(bytes); bytes[3] ^= 4; } return [bytes]; });
  line.guest.send({ type: 'hello' }); await until(() => line.reasons.includes('host wrong'), 'other keys end the line'); assert.deepEqual(line.got, []); line.end();
}

// ---------- sessions ----------
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'together-net-')));
let clock = Date.now();
const services: InstanceType<typeof TogetherService>[] = [];
const app = (name: string) => { const events: any[] = [], line = randomUUID(), service = new TogetherService(new TogetherStore(path.join(root, name)), { vault: { seal: text => Buffer.from(text).toString('base64'), open: text => Buffer.from(String(text), 'base64').toString() }, address: () => '127.0.0.1', retry: [40], pauseAfter: 60, now: () => clock }); services.push(service); service.connect(line, event => events.push(event)); return { service, line, events, seen: () => events.filter(event => event.type === 'steps').flatMap(event => event.steps) }; };
const step = (by: string, n: number, t: number) => ({ by, n, t, at: Date.now(), ops: [['set', '', 'title', `${by} ${n}`]] as unknown[] });
const saved = Buffer.from(JSON.stringify(outlineAdapter.save(outlineState({ lists: new Map(), parts: new Map() })))), share = { kind: 'document' as const, title: 'Harbour', name: 'Ann', way: 'network' as const };
const none = { steps: [], have: {}, t: 0 };
try {
  const ann = app('ann'), ben = app('ben'), eve = app('eve');
  await ann.service.share('doc', share, saved);
  await assert.rejects(ann.service.invite('doc'), /Open the document first/);
  await ann.service.content('doc', ann.line, 'annwindow1');
  const port = () => JSON.parse(fs.readFileSync(path.join(root, 'ann', fs.readdirSync(path.join(root, 'ann'))[0], 'link.json'), 'utf8')).port as number;
  const listens = (at: number) => new Promise<boolean>(done => { const socket = net.connect(at, '127.0.0.1'); socket.once('connect', () => { socket.destroy(); done(true); }); socket.once('error', () => done(false)); });
  assert.equal(port(), undefined, 'nothing listens before someone is invited');

  // A code that is taken back, one that is too old, and one with a wrong secret.
  let code = (await ann.service.invite('doc')).invite!.code; assert.ok(await listens(port()));
  // A connected socket that has not identified a guest cannot prolong an invitation.
  const pending = net.connect(port(), '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => { pending.once('connect', resolve); pending.once('error', reject); });
    await ann.service.endInvite('doc');
    assert.equal(await listens(port()), false, 'without a guest or a code nothing listens');
    await until(() => pending.destroyed, 'withdrawing the last invitation disconnects pending visitors');
  } finally { pending.destroy(); }
  await assert.rejects(eve.service.join('d', { name: 'Eve', code }), /does not answer/);
  code = (await ann.service.invite('doc')).invite!.code; clock += 11 * 60_000;
  await assert.rejects(eve.service.join('d', { name: 'Eve', code }), /not accepted/); assert.equal((await ann.service.view('doc'))!.invite, undefined);
  code = (await ann.service.invite('doc')).invite!.code;
  const wrong = writeCode({ ...readCode(code)!, secret: new Uint8Array(12) });
  for (let n = 0; n < 4; n++) await assert.rejects(eve.service.join('d', { name: 'Eve', code: wrong }), /not accepted/);
  assert.ok((await ann.service.view('doc'))!.invite, 'four wrong tries leave the code');
  await assert.rejects(eve.service.join('d', { name: 'Eve', code: wrong }), /not accepted/);
  await until(async () => !(await ann.service.view('doc'))!.invite, 'the fifth wrong try ends the code');
  await assert.rejects(eve.service.join('d', { name: 'Eve', code }), /not accepted|does not answer/);
  await assert.rejects(eve.service.join('d', { name: 'Eve', code: writeCode({ address: '93.184.216.34', port: 80, secret: new Uint8Array(12) }) }), /outside the local network/);
  await assert.rejects(eve.service.join('d', { name: 'Eve', code: 'HELLO' }), /not a complete code/);
  await assert.rejects(ann.service.join('d', { name: 'Ann', code: (await ann.service.invite('doc')).invite!.code }), /the document is yours/);

  // One person per code.
  code = (await ann.service.invite('doc')).invite!.code;
  assert.equal((await ben.service.join('bens', { name: 'Ben', code })).title, 'Harbour');
  await until(async () => !(await ann.service.view('doc'))!.invite, 'the code is used up');
  await assert.rejects(eve.service.join('d', { name: 'Eve', code }), /not accepted/);
  assert.equal(await eve.service.view('d'), null, 'nothing is left of a try');
  await ben.service.content('bens', ben.line, 'benwindow1');
  await until(async () => (await ann.service.view('doc'))!.people.some(person => person.name === 'Ben' && person.here), 'the host sees the guest');
  await until(async () => (await ben.service.view('bens'))!.line === 'on' && (await ben.service.view('bens'))!.people.some(person => person.name === 'Ann' && person.here), 'the guest sees the host');
  // Neither secret nor code is kept in the clear.
  for (const file of fs.readdirSync(root, { recursive: true, withFileTypes: true })) if (file.isFile()) assert.ok(!fs.readFileSync(path.join(file.parentPath, file.name), 'utf8').includes(code));

  // Changes go both ways, and under a foreign name nowhere.
  await ann.service.sync('doc', ann.line, 'annwindow1', { ...none, steps: [step('annwindow1', 1, 1)] }); await until(() => ben.seen().length === 1, 'a change of the host arrives');
  await ben.service.sync('bens', ben.line, 'benwindow1', { ...none, steps: [step('benwindow1', 1, 2)], place: { text: 'Paragraph 2', at: 'two' } }); await until(() => ann.seen().length === 1, 'a change of the guest arrives');
  await until(async () => (await ann.service.view('doc'))!.people[0].place?.text === 'Paragraph 2', 'the place arrives');
  await assert.rejects(ben.service.sync('bens', ben.line, 'benwindow1', { ...none, steps: [step('annwindow1', 2, 3)] }), /another name/);
  const wires = async (service: any, id: string) => (await service.sessions.get(id)).wire;
  (await wires(ben.service, 'bens')).line.send({ type: 'steps', steps: [step('annwindow1', 2, 9)] });
  await wait(80); assert.equal(((await ann.service.content('doc', ann.line, 'annwindow9')).steps as any[]).filter(item => item.by === 'annwindow1').length, 1, 'a change under the name of another is not taken');
  (await wires(ben.service, 'bens')).line.send({ type: 'steps', steps: [{ ...step('benwindow1', 2, 9), ops: [['text', 'one', 'words', [], [[null, [{ text: 'x', href: 'javascript:alert(1)' }], 0]], []]] }] });
  await until(async () => (await ben.service.view('bens'))!.line === 'ended', 'whoever sends what this app does not take is shown out');
  assert.ok(!ann.seen().some(item => item.by === 'benwindow1' && item.n === 2));

  // The guest comes back without a code after both apps were away; the host's leaving ends it for the guest.
  code = (await ann.service.invite('doc')).invite!.code; await ben.service.join('bens', { name: 'Ben', code }); await until(async () => (await ben.service.view('bens'))!.line === 'on', 'a new code brings the guest back into the same document');
  await ann.service.close('doc', ann.line); await until(async () => (await ben.service.view('bens'))!.line === 'off', 'the guest is told that the host is away');
  assert.match((await ben.service.view('bens'))!.reason!, /Ann cannot be reached now/); assert.equal(await listens(port()), false, 'nothing listens while the document is closed');
  await ben.service.sync('bens', ben.line, 'benwindow1', { ...none, steps: [step('benwindow1', 2, 5)] });
  await ann.service.content('doc', ann.line, 'annwindow2'); await until(async () => (await ben.service.view('bens'))!.line === 'on', 'the guest is back');
  await until(() => ann.seen().some(item => item.by === 'benwindow1' && item.n === 2), 'what the guest wrote meanwhile arrives');

  // Closed on both sides: nothing of it stays in the server's memory, and it is all there at the next opening.
  await ann.service.close('doc', ann.line); await ben.service.close('bens', ben.line);
  await until(() => ann.service.held === 0 && ben.service.held === 0, 'a closed document is not held in memory');
  assert.equal(await listens(port()), false); assert.equal((await ann.service.view('doc'))!.people[0].name, 'Ben'); assert.equal((await ann.service.view('doc'))!.line, 'off');
  assert.equal(ann.service.held, 0, 'asking what a document is shared as does not load it');
  assert.ok((await ann.service.content('doc', ann.line, 'annwindow5')).steps.length >= 2); await ben.service.content('bens', ben.line, 'benwindow5');
  await until(async () => (await ben.service.view('bens'))!.line === 'on', 'both are back');

  // The owner takes the guest out: the address closes, and the guest's own key opens nothing any more.
  const guest = (await ann.service.view('doc'))!.people[0], old = (await (ben.service as any).sessions.get('bens')).link.host;
  await assert.rejects(ben.service.take('bens', (await ben.service.view('bens'))!.people[0].id), /Only the person who shared/);
  assert.equal((await ann.service.take('doc', guest.id)).people.length, 0);
  await until(async () => (await ben.service.view('bens'))!.line === 'ended', 'the guest is told'); assert.match((await ben.service.view('bens'))!.reason!, /^Ann took you out/);
  await until(async () => !await listens(port()), 'with nobody left who may come in, nothing listens');
  code = (await ann.service.invite('doc')).invite!.code;
  const back = net.connect(port(), '127.0.0.1'), secret = Buffer.from(Buffer.from(String(old.sealed), 'base64').toString(), 'hex'), closed: string[] = [];
  await new Promise<void>(done => back.once('connect', () => done())); const tried = SecureLine.call(back, { mode: 'back', key: old.key }, secret); tried.onClose = reason => { closed.push(reason); };
  await until(() => closed.length === 1, 'the old key is not answered');
  await ben.service.join('bens', { name: 'Ben', code }); await until(async () => (await ben.service.view('bens'))!.line === 'on', 'a new code lets the guest in again');
  await ann.service.leave('doc'); await until(async () => (await ben.service.view('bens'))!.line === 'ended', 'the guest is told');
  assert.match((await ben.service.view('bens'))!.reason!, /^Ann ended the shared session\. This document stays here/); assert.equal(await ann.service.view('doc'), null); assert.deepEqual(fs.readdirSync(path.join(root, 'ann')), []);
  await ben.service.leave('bens'); assert.deepEqual(fs.readdirSync(path.join(root, 'ben')), []);

  // A stranger on the network: noise, silence and too many lines at once.
  await ann.service.share('doc', share, saved); await ann.service.content('doc', ann.line, 'annwindow3'); code = (await ann.service.invite('doc')).invite!.code;
  const noise = Array.from({ length: 30 }, () => { const socket = net.connect(port(), '127.0.0.1'); socket.on('error', () => undefined); socket.write(Buffer.alloc(200, 65)); return socket; });
  await until(() => noise.every(socket => socket.destroyed || socket.readyState === 'closed' || socket.readableEnded), 'noise is hung up on');
  const quiet = Array.from({ length: 12 }, () => { const socket = net.connect(port(), '127.0.0.1'); socket.on('error', () => undefined); return socket; }); await wait(150);
  assert.ok(quiet.filter(socket => !socket.readableEnded && !socket.destroyed).length <= 8, 'at most eight strangers are waited for'); for (const socket of quiet) socket.destroy(); await wait(50);
  assert.equal((await ben.service.join('again', { name: 'Ben', code })).title, 'Harbour', 'the invited person still gets in');
} finally { await Promise.all(services.map(service => service.stop())); fs.rmSync(root, { recursive: true, force: true }); }
console.log('Only the invited person gets into a shared session, nobody else can read or change it, and it ends when the host ends it.');
