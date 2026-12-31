import { randomBytes } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import type { OriginalKind } from '../../originals/shared/originalKinds';
import { readCode, writeCode, type Invite } from '../shared/inviteCode';
import { readSteps, type Step } from '../shared/sharedLog';
import type { StartMark } from '../shared/stepStore';
import { cleanWords, isPersonId, readHave } from '../shared/togetherContract';
import { SecureLine, type LineMessage } from './secureLine';
import { failure, readPerson, type Person, type TogetherSession, type Wire } from './togetherSession';
import type { Guest, TogetherLink } from './togetherStore';

/** Editing together on one network, without a server or an account (22 Dec 2026). The host's app listens on one address
 * of this network, on a port of its own, only while the host has the document open and has invited someone. A code from
 * the host lets one person in, once, within ten minutes; five wrong tries end it. After that the two apps know each
 * other by a key made for the two of them, so the guest comes back without a code until one of them leaves. The line
 * carries the changes of this one document, who is here and where, and nothing else. */
export type Vault = { seal(text: string, use: string): unknown; open(sealed: unknown, use: string): string };
export type NetworkOptions = { now(): number; vault: Vault; address(): string | null; retry?: readonly number[] };
export const CODE_FOR = 10 * 60_000;
const TRIES = 5, WAITING = 8, HELLO_FOR = 10_000, GUESTS = 32, RETRY = [1_000, 2_000, 5_000, 10_000, 30_000];
const UNREADABLE = 'The changes cannot be read by this version of the app. This document stays here with everything up to now.';

const isPrivate = (address: string) => /^(?:10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address);
/** Loopback counts only where the app itself is told to use it (its own tests). */
const mayTalk = (address: string, own: string | null) => isPrivate(address) || (address.startsWith('127.') && Boolean(own?.startsWith('127.')));
/** This computer's address on the local network. */
export function localAddress(): string | null {
  const found = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter(item => item.family === 'IPv4' && !item.internal && isPrivate(item.address)).map(item => ({ name, address: item.address })));
  // The first wired or wireless card before the bridges of other programs, and an address without a router last.
  const rank = (item: { name: string; address: string }) => (item.address.startsWith('169.254.') ? 2 : 0) + (/^(?:en|eth|wl|Wi-?Fi|Ethernet)/i.test(item.name) ? 0 : 1);
  return found.sort((a, b) => rank(a) - rank(b))[0]?.address ?? null;
}
const tellMe = (session: TogetherSession): LineMessage => { const { seenAt: _seenAt, ...me } = session.me; return { type: 'person', ...me }; };

export class HostWire implements Wire {
  private server?: net.Server; private port = 0; private address = '';
  private readonly lines = new Map<string, SecureLine>();
  private readonly waiting = new Set<SecureLine>();
  private code?: { secret: Buffer; until: number; tries: number; end: NodeJS.Timeout };
  private on = false; private timer?: NodeJS.Timeout; private telling?: NodeJS.Timeout; private told = '';

  constructor(private readonly session: TogetherSession, private readonly options: NetworkOptions) {}
  private get link(): TogetherLink { return this.session.link; }
  async open() { this.on = true; if (this.link.guests?.length) await this.listen(); else this.session.lineIs('on'); }

  /** Listens while there is someone to listen for; again on another address when this computer moved to one. */
  private async listen(): Promise<void> {
    clearTimeout(this.timer);
    const address = this.options.address();
    if (address && (!this.server || address !== this.address)) {
      await this.shut();
      for (const port of [this.link.port ?? 0, 0]) {
        const server = net.createServer({ allowHalfOpen: false }, socket => this.accept(socket));
        server.maxConnections = GUESTS + WAITING;
        const good = await new Promise<boolean>(done => { server.once('error', () => done(false)); server.listen({ host: address, port }, () => done(true)); });
        if (!good) continue;
        server.on('error', () => undefined); server.unref();
        this.server = server; this.address = address; this.port = (server.address() as net.AddressInfo).port;
        if (this.link.port !== this.port) { this.link.port = this.port; await this.session.save(); }
        break;
      }
    }
    if (!this.on) { await this.shut(); return; }
    if (!address) this.session.lineIs('off', 'This computer is not on a local network now.'); else if (!this.server) this.session.lineIs('off', 'This app cannot listen on the local network. A firewall may stop it.'); else this.session.lineIs('on');
    this.timer = setTimeout(() => { void this.listen(); }, 15_000); this.timer.unref();
  }
  private async shut() { clearTimeout(this.timer); const { server } = this; this.server = undefined; if (server) await new Promise<void>(done => { server.close(() => done()); for (const line of [...this.waiting, ...this.lines.values()]) line.end('closed'); }); }

  private accept(socket: net.Socket) {
    const from = socket.remoteAddress ?? '';
    if (!mayTalk(from, this.address) || this.waiting.size >= WAITING) { socket.on('error', () => undefined); socket.destroy(); return; }
    let guest: Guest | undefined, code = false;
    const line = SecureLine.answer(socket, hello => {
      if (hello.mode === 'code') { code = true; return this.code && this.code.until > this.options.now() ? this.code.secret : null; }
      guest = this.link.guests?.find(item => item.key === hello.key);
      return guest ? Buffer.from(this.options.vault.open(guest.sealed, `together:${guest.key}`), 'hex') : null;
    });
    this.waiting.add(line);
    const late = setTimeout(() => line.end('closed'), HELLO_FOR); late.unref();
    const over = () => { clearTimeout(late); this.waiting.delete(line); };
    line.onClose = reason => { over(); if (reason === 'wrong' && code && !line.known && this.code && ++this.code.tries >= TRIES) this.endInvite(); };
    line.onMessage = async message => {
      if (message.type === 'hello') { line.send({ type: 'session', session: this.link.session, kind: this.link.kind, title: this.link.title, name: this.link.name }); return; }
      if (message.type !== 'me') { line.end('closed'); return; }
      const person = isPersonId(message.id) ? readPerson(message.id, message) : null;
      if (!person || (guest && guest.id !== person.id) || person.id === this.link.self) { line.end('closed'); return; }
      if (!guest) {
        // The code lets one person in, once.
        if (!this.code || (this.link.guests?.length ?? 0) >= GUESTS) { line.end('closed'); return; }
        const key = randomBytes(16).toString('hex'), secret = randomBytes(32).toString('hex');
        guest = { key, sealed: this.options.vault.seal(secret, `together:${key}`), id: person.id, name: person.name };
        this.link.guests = [...(this.link.guests ?? []).filter(item => item.id !== person.id), guest];
        // The accepted guest now owns the listener. Unauthenticated connections
        // must never keep it open after a code expires or is withdrawn.
        this.endInvite();
        await this.session.save();
        line.send({ type: 'back', key, secret });
      }
      over(); this.welcome(line, guest, person, message);
    };
  }
  private welcome(line: SecureLine, guest: Guest, person: Omit<Person, 'seenAt' | 'here'>, message: LineMessage) {
    const { session } = this, { id } = guest;
    this.lines.get(id)?.end('closed'); this.lines.set(id, line);
    line.onClose = () => { if (this.lines.get(id) !== line) return; this.lines.delete(id); session.heardNot(id); this.others(id, { type: 'away', id }); };
    line.onMessage = told => this.heard(guest, line, told);
    const arrived = (value: Omit<Person, 'seenAt' | 'here'>) => { session.person({ ...value, seenAt: this.options.now(), here: true }); this.others(id, { type: 'person', ...value, here: true }); };
    arrived(person);
    void session.startBytes().then(start => {
      const steps = message.fresh ? null : session.steps.missing(person.have);
      if (!steps && start) line.send({ type: 'start' }, start);
      line.send({ type: 'steps', steps: steps ?? session.steps.all() });
      for (const other of session.people.values()) if (other.id !== id && !other.bye) { const { seenAt: _seenAt, ...rest } = other; line.send({ type: 'person', ...rest }); }
      line.send(tellMe(session)); line.send({ type: 'ready', have: session.steps.have });
    }).catch(() => line.end('closed'));
  }
  private async heard(guest: Guest, line: SecureLine, message: LineMessage) {
    const { session } = this, { id } = guest;
    if (message.type === 'steps') { if (session.arrived(readSteps(message.steps), id)) session.heard(id); else { line.send({ type: 'end', reason: UNREADABLE }); await this.forget(id); await line.hangUp(); this.closeIfAlone(); } }
    else if (message.type === 'person') { const value = readPerson(id, message); session.person({ ...value, seenAt: this.options.now(), here: true }); this.others(id, { type: 'person', ...value, here: true }); }
    else if (message.type === 'bye') { const value = session.people.get(id); if (value) session.person({ ...value, here: false, bye: true }); this.others(id, { type: 'gone', id }); await this.forget(id); line.end('closed'); this.closeIfAlone(); }
  }
  async remove(id: string) {
    const line = this.lines.get(id);
    await this.forget(id); this.others(id, { type: 'gone', id });
    if (line) { line.send({ type: 'end', reason: `${this.link.name} took you out of the shared session. This document stays here with everything up to now.` }); await line.hangUp(); }
    this.closeIfAlone();
  }
  /** Nobody is let in and nobody can come back: the address closes. */
  private closeIfAlone() { if (!this.code && !this.link.guests?.length) void this.shut(); }
  private async forget(id: string) { this.link.guests = this.link.guests?.filter(item => item.id !== id); this.lines.delete(id); await this.session.save(); }
  private others(id: string, message: LineMessage) { for (const [to, line] of this.lines) if (to !== id) line.send(message); }

  publish(steps: readonly Step[], from?: string) { for (const [to, line] of this.lines) if (to !== from) line.send({ type: 'steps', steps }); }
  standing() { this.telling ??= setTimeout(() => { this.telling = undefined; const me = tellMe(this.session), text = JSON.stringify(me); if (text === this.told) return; this.told = text; for (const line of this.lines.values()) line.send(me); }, 250); }
  async cut(start: Buffer, _mark: StartMark) { for (const line of this.lines.values()) line.send({ type: 'start' }, start); }

  async invite() {
    this.dropCode();
    await this.listen();
    if (!this.server) throw failure(this.options.address() ? 'This app cannot listen on the local network. A firewall may stop it.' : 'This computer is not on a local network now. Connect both computers to the same network first.', 409);
    if ((this.link.guests?.length ?? 0) >= GUESTS) throw failure(`A shared session has room for ${GUESTS} guests.`, 409);
    const secret = randomBytes(12), until = this.options.now() + CODE_FOR, end = setTimeout(() => this.endInvite(), CODE_FOR); end.unref();
    this.code = { secret, until, tries: 0, end };
    return { code: writeCode({ address: this.address, port: this.port, secret }), until };
  }
  private dropCode() { if (!this.code) return false; clearTimeout(this.code.end); this.code = undefined; return true; }
  endInvite() { if (!this.dropCode()) return; this.session.codeUsed(); this.closeIfAlone(); }
  async close(how: 'pause' | 'leave') {
    this.on = false; clearTimeout(this.timer); clearTimeout(this.telling); this.telling = undefined; this.told = ''; this.endInvite();
    if (how === 'leave') await Promise.all([...this.lines.values()].map(line => { line.send({ type: 'end', reason: `${this.link.name} ended the shared session. This document stays here with everything in it.` }); return line.hangUp(); }));
    await this.shut();
  }
}

const connect = (address: string, port: number) => new Promise<net.Socket>((done, fail) => {
  const socket = net.connect({ host: address, port }), late = setTimeout(() => { socket.destroy(); fail(new Error('timeout')); }, HELLO_FOR);
  socket.once('connect', () => { clearTimeout(late); socket.removeAllListeners('error'); done(socket); }); socket.once('error', error => { clearTimeout(late); fail(error); });
});

export class GuestWire implements Wire {
  private line?: SecureLine; private ready = false; private on = false; private failed = 0;
  private timer?: NodeJS.Timeout; private telling?: NodeJS.Timeout; private told = ''; private hostName = '';
  constructor(private readonly session: TogetherSession, private readonly options: NetworkOptions) {}
  async open() { this.on = true; await this.call(); }
  private async call() {
    clearTimeout(this.timer);
    const { session, options } = this, host = session.link.host;
    if (!this.on || !host || this.line) return;
    let line: SecureLine;
    try { line = SecureLine.call(await connect(host.address, host.port), { mode: 'back', key: host.key }, Buffer.from(options.vault.open(host.sealed, `together:${host.key}`), 'hex')); }
    catch { this.away(); return; }
    if (!this.on) { line.end('closed'); return; }
    this.line = line;
    const late = setTimeout(() => { if (!this.ready) line.end('closed'); }, HELLO_FOR * 3); late.unref();
    line.onClose = () => { clearTimeout(late); if (this.line !== line) return; this.line = undefined; this.away(); };
    line.ready = () => line.send({ type: 'hello' });
    line.onMessage = async (message, body) => {
      if (message.type === 'session') { if (message.session !== session.link.session) { line.end('closed'); return; } this.hostName = cleanWords(message.name, 60); const { seenAt: _seenAt, ...me } = session.me; line.send({ ...me, type: 'me' }); }
      else if (message.type === 'start') await session.newStart(Buffer.from(body));
      else if (message.type === 'steps') { if (!session.arrived(readSteps(message.steps), 'hub')) { await session.end(UNREADABLE); } }
      else if (message.type === 'person') { if (isPersonId(message.id)) session.person({ ...readPerson(message.id, message), seenAt: options.now(), here: message.here === true }, true); }
      else if (message.type === 'away' && isPersonId(message.id)) session.heardNot(message.id);
      else if (message.type === 'gone' && isPersonId(message.id)) { const person = session.people.get(message.id); if (person) session.person({ ...person, here: false, bye: true }, true); }
      else if (message.type === 'ready') { this.ready = true; this.failed = 0; this.told = ''; this.catchUp(readHave(message.have)); session.lineIs('on'); this.standing(); }
      else if (message.type === 'end') void session.end(cleanWords(message.reason, 300) || 'The shared session ended.');
    };
  }
  /** What I wrote while the line was away. */
  private catchUp(have: Record<string, number>) { const { session } = this, steps = session.link.names.flatMap(by => session.steps.stepsOf(by, (have[by] ?? 0) + 1)); if (steps.length) this.line?.send({ type: 'steps', steps }); }
  private away() {
    this.ready = false;
    for (const person of this.session.people.values()) this.session.heardNot(person.id);
    if (!this.on) return;
    this.session.lineIs('off', `${this.hostName || 'The host'} cannot be reached now. The document must be open there, on the same network.`);
    const waits = this.options.retry ?? RETRY; this.timer = setTimeout(() => { void this.call(); }, waits[Math.min(this.failed++, waits.length - 1)]); this.timer.unref();
  }
  publish(steps: readonly Step[], from?: string) { if (from === undefined && this.ready) this.line?.send({ type: 'steps', steps }); }
  standing() { this.telling ??= setTimeout(() => { this.telling = undefined; if (!this.ready) return; const me = tellMe(this.session), text = JSON.stringify(me); if (text !== this.told) { this.told = text; this.line?.send(me); } }, 250); }
  /** Only the host makes a new start. */
  async cut() {}
  async close(how: 'pause' | 'leave') {
    this.on = false; clearTimeout(this.timer); clearTimeout(this.telling); this.telling = undefined;
    const { line } = this; this.line = undefined; this.ready = false;
    if (line) { if (how === 'leave') line.send({ type: 'bye' }); await line.hangUp(); }
  }
}

export type Joined = { session: string; kind: OriginalKind; title: string; name: string; back: { key: string; secret: string }; start: Buffer; steps: Step[]; invite: Invite };
/** Enters with a code. `meOf`: who I am in that session, once it is known which one it is. */
export async function joinHost(text: string, options: NetworkOptions, meOf: (session: string, name: string) => Promise<LineMessage>): Promise<Joined> {
  const invite = readCode(text);
  if (!invite) throw failure('This is not a complete code. Look at it again: it has six groups of five letters and numbers.');
  if (!mayTalk(invite.address, options.address())) throw failure('This code leads outside the local network, so the app does not use it.');
  let socket: net.Socket;
  try { socket = await connect(invite.address, invite.port); } catch { throw failure('The other computer does not answer. Both must be on the same network, and the document must be open there.', 504); }
  return new Promise<Joined>((done, fail) => {
    const line = SecureLine.call(socket, { mode: 'code', key: '' }, Buffer.from(invite.secret)), found: Partial<Joined> = { invite, steps: [] };
    const late = setTimeout(() => { fail(failure('The other computer did not send the document in time. Try again.', 504)); line.end('closed'); }, 60_000);
    line.ready = () => line.send({ type: 'hello' });
    line.onClose = () => { clearTimeout(late); fail(failure('The code was not accepted. It works once and for ten minutes: ask for a new one.', 403)); };
    line.onMessage = async (message, body) => {
      if (message.type === 'session') {
        if (!isPersonId(message.session) || !['sheet', 'document', 'deck'].includes(message.kind as string)) { line.end('closed'); return; }
        Object.assign(found, { session: message.session, kind: message.kind, title: cleanWords(message.title, 200) || 'Untitled', name: cleanWords(message.name, 60) });
        try { line.send({ ...await meOf(message.session, found.name!), type: 'me' }); } catch (error) { clearTimeout(late); fail(error); line.end('closed'); }
      } else if (message.type === 'back' && /^[0-9a-f]{32}$/.test(String(message.key)) && /^[0-9a-f]{64}$/.test(String(message.secret))) found.back = { key: message.key as string, secret: message.secret as string };
      else if (message.type === 'start') found.start = Buffer.from(body);
      else if (message.type === 'steps') found.steps!.push(...readSteps(message.steps));
      else if (message.type === 'ready') { clearTimeout(late); if (found.back && found.session) done(found as Joined); else fail(failure('The other app did not send the document completely.', 422)); void line.hangUp(); }
    };
  });
}
