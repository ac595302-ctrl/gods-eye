import assert from 'node:assert/strict';
import net from 'node:net';
import { Duplex } from 'node:stream';
import test, { after } from 'node:test';
import { GmailConnectorHost } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailHost';
import { buildGmailMime } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailMime';
import { GmailProviderExecutor } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailProvider';
import { prepareGmailAction, type GmailActionInput } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailAction';
import { FetchGmailReadTransport, GmailReadConnectorDriver } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailReadDriver';
import { ConnectorNoEffectError, type OperationContext } from '../src/features/external-apps/server/connectors/types';
import { labelIdFromName, labelNameFromId } from '../src/features/external-apps/server/hub/mail/gmailLabels';
import { createGmailMailbox, type GmailMailboxDeps, type MailWatchState, type NewMail } from '../src/features/external-apps/server/hub/mail/gmailMailbox';
import { decodeMailboxName, encodeMailboxName, ImapClient, ImapError, parseBodyStructure, parseImapValues } from '../src/features/external-apps/server/hub/mail/imapClient';
import { decodeCharset, decodeWords, envelopeAddresses, mimeParameter, parseAddress, previewLine, readableAddresses } from '../src/features/external-apps/server/hub/mail/mailText';
import { prepareMail, sendSmtpMessage, SmtpError } from '../src/features/external-apps/server/hub/mail/smtpClient';

/** Invented for this file; no real account or server is ever used. */
const EMAIL = 'owner@example.com', PASSWORD = 'abcdefghijklmnop', SHOWN_PASSWORD = 'abcd efgh ijkl mnop';
const SECRETS = [PASSWORD, SHOWN_PASSWORD, Buffer.from(`\0${EMAIL}\0${PASSWORD}`).toString('base64')];
const noSecret = (text: unknown) => { const shown = typeof text === 'string' ? text : JSON.stringify(text) ?? ''; for (const secret of SECRETS) assert.equal(shown.includes(secret), false, 'a password must never be in a message'); };
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, what: string) { for (let turn = 0; turn < 400; turn += 1) { if (check()) return; await pause(5); } assert.fail(`never happened: ${what}`); }

// ---- A small mail server that reads MIME on its own --------------------------------------------------------------

type Part = { headers: Array<[string, string]>; type: string; params: Array<[string, string]>; body: Buffer; children: Part[] };
function readPart(raw: Buffer): Part {
  const text = raw.toString('latin1'), split = text.indexOf('\r\n\r\n');
  const headers = text.slice(0, split).replace(/\r\n[ \t]+/g, ' ').split('\r\n').map(line => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()] as [string, string]);
  const declared = headers.find(([name]) => name === 'content-type')?.[1] ?? 'text/plain; charset=us-ascii';
  const [type, ...rest] = declared.split(/;\s*/);
  const params = rest.map(entry => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1).replace(/^"|"$/g, '')] as [string, string]);
  const body = raw.subarray(split + 4), boundary = params.find(([name]) => name.toLowerCase() === 'boundary')?.[1];
  const children = type.toLowerCase().startsWith('multipart/') && boundary
    ? body.toString('latin1').split(`--${boundary}`).slice(1, -1).map(piece => readPart(Buffer.from(piece.replace(/^\r\n/, '').replace(/\r\n$/, ''), 'latin1'))) : [];
  return { headers, type: type.toLowerCase(), params, body, children };
}
const quote = (text: string | undefined) => text === undefined ? 'NIL' : `"${text.replace(/["\\]/g, '\\$&')}"`;
const pairs = (params: Array<[string, string]>) => params.length ? `(${params.map(([name, value]) => `${quote(name.toUpperCase())} ${quote(value)}`).join(' ')})` : 'NIL';
const header = (part: Part, name: string) => part.headers.find(([key]) => key === name)?.[1];
function outline(part: Part): string {
  const told = header(part, 'content-disposition')?.split(/;\s*/) ?? [];
  const disposition = told.length ? `(${quote(told[0].toUpperCase())} ${pairs(told.slice(1).map(entry => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1).replace(/^"|"$/g, '')]))})` : 'NIL';
  const [main, sub] = part.type.split('/');
  if (part.children.length) return `(${part.children.map(outline).join('')} ${quote(sub.toUpperCase())} ${pairs(part.params)} ${disposition} NIL)`;
  const size = part.body.length, lines = main === 'text' ? ` ${part.body.toString('latin1').split('\n').length}` : '';
  return `(${quote(main.toUpperCase())} ${quote(sub.toUpperCase())} ${pairs(part.params)} ${quote(header(part, 'content-id'))} NIL ${quote((header(part, 'content-transfer-encoding') ?? '7bit').toUpperCase())} ${size}${lines} NIL ${disposition} NIL)`;
}
const partAt = (root: Part, section: string): Part | undefined => section.split('.').reduce<Part | undefined>((part, step) => part && (part.children.length ? part.children[Number(step) - 1] : step === '1' ? part : undefined), root);

type Mail = { msgid: bigint; thrid: bigint; raw: Buffer; labels: string[]; flags: Set<string>; date: string; categories: string[] };
type Box = { name: string; flags: string; uidValidity: number; uidNext: number; rows: Array<{ uid: number; mail: Mail }> };
type ImapLine = { say(text: string | Buffer): void; box: Box | null; idleTag: string; socket: net.Socket };

class FakeGmail {
  readonly boxes: Box[] = [
    ['INBOX', '\\HasNoChildren'], ['[Gmail]', '\\HasChildren \\Noselect'], ['[Gmail]/Alle Nachrichten', '\\All \\HasNoChildren'], ['[Gmail]/Gesendet', '\\HasNoChildren \\Sent'],
    ['[Gmail]/Entw&APw-rfe', '\\Drafts \\HasNoChildren'], ['[Gmail]/Papierkorb', '\\HasNoChildren \\Trash'], ['[Gmail]/Spam', '\\HasNoChildren \\Junk'], ['[Gmail]/Markiert', '\\Flagged \\HasNoChildren'],
    ['Projects', '\\HasChildren'], ['Projects/Caf&AOk- &- Bar', '\\HasNoChildren'], ['L'.repeat(140), '\\HasNoChildren'],
  ].map(([name, flags], index) => ({ name, flags, uidValidity: 100 + index, uidNext: 10 * (index + 1), rows: [] }));
  readonly commands: string[] = [];
  readonly searches: string[] = [];
  logins = 0; loginAnswer = ''; bodiesRead = 0; expunged: number[] = []; dropAfterAppend = false; appendAnswer = '';
  private ids = 0x18c2f0a1b2c3d400n;
  private readonly lines = new Set<ImapLine>();
  private readonly server = net.createServer(socket => this.serve(socket));
  port = 0;

  async start() { await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve)); this.port = (this.server.address() as net.AddressInfo).port; return this; }
  stop() { for (const line of this.lines) line.socket.destroy(); this.server.close(); }
  dropLines() { for (const line of [...this.lines]) line.socket.destroy(); }
  connect = (): Duplex => net.connect(this.port, '127.0.0.1');
  get open() { return this.lines.size; }
  box(role: string) { return this.boxes.find(box => box.name === role || box.flags.includes(`\\${role}`))!; }

  add(raw: string | Buffer, options: { in?: string[]; labels?: string[]; seen?: boolean; flags?: string[]; date?: string; categories?: string[]; thrid?: bigint } = {}): Mail {
    const msgid = this.ids += 0x11n;
    const mail: Mail = { msgid, thrid: options.thrid ?? msgid, raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8'), labels: options.labels ?? [], flags: new Set([...(options.seen ? ['\\Seen'] : []), ...(options.flags ?? [])]),
      date: options.date ?? '20-Dec-2026 10:00:00 +0000', categories: options.categories ?? [] };
    for (const role of options.in ?? ['INBOX', 'All']) this.place(mail, role);
    return mail;
  }
  place(mail: Mail, role: string): number {
    const box = this.box(role), uid = box.uidNext++;
    box.rows.push({ uid, mail });
    for (const line of this.lines) if (line.box === box) line.say(`* ${box.rows.length} EXISTS\r\n`);
    return uid;
  }

  private serve(socket: net.Socket) {
    const line: ImapLine = { socket, box: null, idleTag: '', say: text => { if (!socket.destroyed) socket.write(text); } };
    this.lines.add(line);
    socket.on('close', () => this.lines.delete(line));
    socket.on('error', () => undefined);
    let held = Buffer.alloc(0), text = '', literals: Buffer[] = [], need = -1;
    line.say('* OK Gimap ready for requests from 127.0.0.1\r\n');
    socket.on('data', chunk => {
      held = Buffer.concat([held, chunk]);
      for (;;) {
        if (need >= 0) {
          if (held.length < need) return;
          literals.push(held.subarray(0, need)); held = held.subarray(need); need = -1; text += `\u0001${literals.length - 1}\u0001`;
          continue;
        }
        const end = held.indexOf('\r\n');
        if (end < 0) return;
        text += held.subarray(0, end).toString('latin1'); held = held.subarray(end + 2);
        const literal = /\{(\d+)\}$/.exec(text);
        if (literal) { need = Number(literal[1]); text = text.slice(0, -literal[0].length); line.say('+ go ahead\r\n'); continue; }
        const whole = text, given = literals;
        text = ''; literals = [];
        this.answer(line, whole, given);
      }
    });
  }

  private answer(line: ImapLine, text: string, literals: Buffer[]) {
    if (text === 'DONE') { line.say(`${line.idleTag} OK IDLE terminated (Success)\r\n`); line.idleTag = ''; return; }
    const [, tag, command] = /^(\S+) ((?:UID )?\S+)/.exec(text)!, rest = text.slice(tag.length + command.length + 2);
    if (command !== 'LOGIN') this.commands.push(`${command} ${rest}`.trim());
    const ok = (code = '') => line.say(`${tag} OK ${code}${command} completed (Success)\r\n`);
    const box = line.box;
    switch (command) {
      case 'LOGIN': {
        this.logins += 1;
        if (this.loginAnswer) return line.say(`${tag} ${this.loginAnswer}\r\n`);
        if (rest !== `"${EMAIL}" "${PASSWORD}"`) return line.say(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials ${rest} (Failure)\r\n`);
        line.say('* CAPABILITY IMAP4rev1 UNSELECT IDLE NAMESPACE QUOTA ID XLIST CHILDREN X-GM-EXT-1 UIDPLUS ENABLE MOVE CONDSTORE ESEARCH SPECIAL-USE\r\n');
        return line.say(`${tag} OK ${EMAIL} authenticated (Success)\r\n`);
      }
      case 'LIST':
        for (const entry of this.boxes) line.say(`* LIST (${entry.flags}) "/" "${entry.name}"\r\n`);
        return ok();
      case 'SELECT': case 'EXAMINE': {
        const found = this.boxes.find(entry => quote(entry.name) === rest);
        if (!found || found.flags.includes('Noselect')) return line.say(`${tag} NO [NONEXISTENT] Unknown Mailbox (Failure)\r\n`);
        line.box = found;
        line.say(`* FLAGS (\\Answered \\Flagged \\Draft \\Deleted \\Seen)\r\n* OK [UIDVALIDITY ${found.uidValidity}] UIDs valid.\r\n* ${found.rows.length} EXISTS\r\n* 0 RECENT\r\n* OK [UIDNEXT ${found.uidNext}] Predicted next UID.\r\n`);
        return ok(command === 'SELECT' ? '[READ-WRITE] ' : '[READ-ONLY] ');
      }
      case 'NOOP': return ok();
      case 'IDLE': line.idleTag = tag; return line.say('+ idling\r\n');
      case 'LOGOUT': line.say('* BYE LOGOUT Requested\r\n'); ok(); return line.socket.end();
      case 'UID SEARCH': {
        const uids = box!.rows.filter(row => this.matches(box!, row, rest, literals)).map(row => row.uid);
        line.say(`* SEARCH${uids.map(uid => ` ${uid}`).join('')}\r\n`);
        return ok();
      }
      case 'FETCH': case 'UID FETCH': {
        const [, set, items] = /^(\S+) \((.*)\)$/.exec(rest)!;
        box!.rows.forEach((row, index) => { if (inSet(set, command === 'FETCH' ? index + 1 : row.uid, box!)) this.sendRow(line, row, index + 1, items); });
        return ok();
      }
      case 'UID STORE': {
        const [, uid, flag] = /^(\d+) \+FLAGS\.SILENT \((\S+)\)$/.exec(rest)!;
        box!.rows.find(row => row.uid === Number(uid))?.mail.flags.add(flag);
        return ok();
      }
      case 'UID MOVE': {
        const [, uid, target] = /^(\d+) (".*")$/.exec(rest)!, index = box!.rows.findIndex(row => row.uid === Number(uid));
        const [row] = box!.rows.splice(index, 1);
        for (const other of this.boxes) other.rows = other.rows.filter(entry => entry.mail !== row.mail);
        this.boxes.find(entry => quote(entry.name) === target)!.rows.push({ uid: 900, mail: row.mail });
        line.say(`* ${index + 1} EXPUNGE\r\n`);
        return ok();
      }
      case 'APPEND': {
        if (this.appendAnswer) return line.say(`${tag} ${this.appendAnswer}\r\n`);
        const target = this.boxes.find(entry => rest.startsWith(`${quote(entry.name)} (`))!;
        const mail = this.add(literals[0], { in: ['All'], seen: true, labels: ['\\Draft'], flags: ['\\Draft'] });
        const uid = this.place(mail, target.name);
        if (this.dropAfterAppend) return line.socket.destroy();
        return ok(`[APPENDUID ${target.uidValidity} ${uid}] `);
      }
      default: return line.say(`${tag} BAD Unknown command\r\n`);
    }
  }

  private matches(box: Box, row: { uid: number; mail: Mail }, rest: string, literals: Buffer[]): boolean {
    let query = rest.replace(/^CHARSET UTF-8 /, '');
    const raw = /X-GM-RAW (?:"((?:[^"\\]|\\.)*)"|\u0001(\d+)\u0001)/.exec(query);
    const { mail } = row;
    if (raw) {
      const asked = raw[2] === undefined ? raw[1].replace(/\\(.)/g, '$1') : literals[Number(raw[2])].toString('utf8');
      if (row === box.rows[0]) this.searches.push(asked);
      query = query.replace(raw[0], '').trim();
      const subject = decodeWords(header(readPart(mail.raw), 'subject') ?? '').toLowerCase();
      for (const term of asked.split(/\s+/)) {
        const [, key, value] = /^(-?[a-z0-9_]+):(.*)$/.exec(term) ?? [];
        if (key === 'in' && value === 'inbox' && !this.box('INBOX').rows.some(entry => entry.mail === mail)) return false;
        if (key === 'rfc822msgid' && header(readPart(mail.raw), 'message-id') !== `<${value}>`) return false;
        if (key === 'category' && !mail.categories.includes(value)) return false;
        if (!key && !subject.includes(term.toLowerCase())) return false;
      }
    }
    const label = /X-GM-LABELS "((?:[^"\\]|\\.)*)"/.exec(query);
    if (label) { if (!mail.labels.includes(label[1].replace(/\\(.)/g, '$1'))) return false; query = query.replace(label[0], '').trim(); }
    for (const [whole, key, value] of query.matchAll(/(UID|X-GM-MSGID|X-GM-THRID) (\S+)|\S+/g)) {
      if (key === 'UID' ? !inSet(value, row.uid, box) : key === 'X-GM-MSGID' ? `${mail.msgid}` !== value : key === 'X-GM-THRID' ? `${mail.thrid}` !== value
        : whole === 'UNSEEN' ? mail.flags.has('\\Seen') : whole === 'FLAGGED' ? !mail.flags.has('\\Flagged') : whole !== 'ALL') return false;
    }
    return true;
  }

  private sendRow(line: ImapLine, { uid, mail }: { uid: number; mail: Mail }, position: number, items: string) {
    const root = readPart(mail.raw), out: Buffer[] = [Buffer.from(`* ${position} FETCH (UID ${uid}`)];
    const text = (value: string) => out.push(Buffer.from(value, 'latin1'));
    const literal = (key: string, bytes: Buffer) => { out.push(Buffer.from(` ${key} {${bytes.length}}\r\n`), bytes); };
    const own = line.box!.name === 'INBOX' ? '\\Inbox' : line.box!.flags.includes('\\Drafts') ? '\\Draft' : '';
    const labels = [...mail.labels, ...(this.box('INBOX').rows.some(row => row.mail === mail) ? ['\\Inbox'] : [])].filter(label => label !== own);
    for (const [item, , section, from, count] of items.matchAll(/BODY\.PEEK(\[([^\]]*)\])(?:<(\d+)\.(\d+)>)?|\S+/g)) {
      if (item === 'X-GM-MSGID') text(` X-GM-MSGID ${mail.msgid}`);
      else if (item === 'X-GM-THRID') text(` X-GM-THRID ${mail.thrid}`);
      else if (item === 'X-GM-LABELS') text(` X-GM-LABELS (${labels.map(label => /[ \\"]/.test(label) ? quote(label) : label).join(' ')})`);
      else if (item === 'FLAGS') text(` FLAGS (${[...mail.flags].join(' ')})`);
      else if (item === 'INTERNALDATE') text(` INTERNALDATE "${mail.date}"`);
      else if (item === 'RFC822.SIZE') text(` RFC822.SIZE ${mail.raw.length}`);
      else if (item === 'BODYSTRUCTURE') text(` BODYSTRUCTURE ${outline(root)}`);
      else if (section !== undefined) {
        const head = mail.raw.subarray(0, mail.raw.indexOf('\r\n\r\n') + 4);
        const fields = /^HEADER\.FIELDS \((.*)\)$/.exec(section)?.[1].split(' ');
        if (fields) literal(`BODY[${section}]`, Buffer.from(`${head.toString('latin1').split(/\r\n(?![ \t])/).filter(entry => fields.includes(entry.split(':')[0].toUpperCase())).join('\r\n')}\r\n\r\n`, 'latin1'));
        else if (section === 'HEADER') literal('BODY[HEADER]', head);
        else {
          const body = partAt(root, section)?.body ?? Buffer.alloc(0);
          const sent = from === undefined ? body : body.subarray(Number(from), Number(from) + Number(count));
          this.bodiesRead += sent.length;
          literal(`BODY[${section}]${from === undefined ? '' : `<${from}>`}`, sent);
        }
      }
    }
    text(')\r\n');
    line.say(Buffer.concat(out));
  }
}
const inSet = (set: string, value: number, box: Box) => set.split(',').some(range => {
  const last = box.rows.at(-1)?.uid ?? 0, [from, to = from] = range.split(':').map(end => end === '*' ? last : Number(end));
  return value >= Math.min(from, to) && value <= Math.max(from, to);
});

type SmtpMode = 'ok' | 'auth' | 'recipient' | 'content' | 'lost' | 'lost-early' | 'silent-copy';
class FakeSmtp {
  mode: SmtpMode = 'ok';
  readonly taken: Array<{ from: string; to: string[]; bytes: string }> = [];
  onTaken: (bytes: string) => void = () => undefined;
  port = 0;
  private readonly server = net.createServer(socket => {
    let held = '', data = false, from = '', to: string[] = [];
    const say = (text: string) => { if (!socket.destroyed) socket.write(`${text}\r\n`); };
    socket.on('error', () => undefined);
    say('220 smtp.example.test ESMTP');
    socket.on('data', chunk => {
      held += chunk.toString('latin1');
      for (;;) {
        if (data) {
          if (this.mode === 'lost-early') return void socket.destroy();
          const end = held.indexOf('\r\n.\r\n');
          if (end < 0) return;
          const bytes = held.slice(0, end + 2).replace(/^\.\./gm, '.');
          held = held.slice(end + 5); data = false;
          if (this.mode === 'lost') return void socket.destroy();
          if (this.mode === 'content') { say('552-5.2.3 Your message exceeded'); say('552 5.2.3 size limits'); continue; }
          this.taken.push({ from, to, bytes });
          this.onTaken(bytes);
          say('250 2.0.0 OK 1790000000 fixture - gsmtp');
          continue;
        }
        const end = held.indexOf('\r\n');
        if (end < 0) return;
        const line = held.slice(0, end); held = held.slice(end + 2);
        if (line.startsWith('EHLO')) { say('250-smtp.example.test at your service'); say('250-SIZE 35882577'); say('250-8BITMIME'); say('250-AUTH LOGIN PLAIN XOAUTH2'); say('250 SMTPUTF8'); }
        else if (line.startsWith('AUTH PLAIN ')) {
          const right = line === `AUTH PLAIN ${SECRETS[2]}`;
          // A careless server that repeats what it was sent: none of this may reach a message.
          say(right && this.mode !== 'auth' ? '235 2.7.0 Accepted' : `535 5.7.8 Username and Password not accepted: ${line}`);
        } else if (line.startsWith('MAIL FROM:')) { from = line; say('250 2.1.0 OK'); }
        else if (line.startsWith('RCPT TO:')) { if (this.mode === 'recipient' && to.length) say('550 5.1.1 No such user'); else { to.push(line.slice(9, -1)); say('250 2.1.5 OK'); } }
        else if (line === 'DATA') { data = true; say('354 Go ahead'); }
        else if (line === 'QUIT') { say('221 2.0.0 closing'); socket.end(); } else say('502 5.5.1 Unrecognized command');
      }
    });
  });
  async start() { await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve)); this.port = (this.server.address() as net.AddressInfo).port; return this; }
  stop() { this.server.close(); }
  connect = (): Duplex => net.connect(this.port, '127.0.0.1');
}

/** Hands the server's bytes on in pieces of one to `most` bytes, so every literal and line is cut somewhere. */
class Chopped extends Duplex {
  private size = 0;
  constructor(private readonly inner: Duplex, most: number) {
    super();
    inner.on('data', (chunk: Buffer) => { for (let at = 0; at < chunk.length;) { this.size = this.size % most + 1; this.push(chunk.subarray(at, at + this.size)); at += this.size; } });
    inner.on('error', error => this.destroy(error));
    inner.on('close', () => this.destroy());
  }
  _read() { /* pushed as it comes */ }
  _write(chunk: Buffer, _encoding: string, done: () => void) { this.inner.write(chunk, () => done()); }
  _destroy(error: Error | null, done: (error: Error | null) => void) { this.inner.destroy(); done(error); }
}

const cleanups: Array<() => void> = [];
after(() => { for (const clean of cleanups.reverse()) clean(); });

async function rig(deps: Partial<GmailMailboxDeps> = {}) {
  const imap = await new FakeGmail().start(), smtp = await new FakeSmtp().start();
  const mailbox = createGmailMailbox({
    account: () => ({ email: EMAIL, password: SHOWN_PASSWORD }), connectImap: imap.connect,
    sendSmtp: message => sendSmtpMessage({ ...message, connect: smtp.connect }),
    timing: { commandMs: 2_000, retryFirstMs: 30, retryMostMs: 200, sentCopyWaitsMs: [0, 10, 20], sentCopyMostMs: 1_000 }, ...deps,
  });
  cleanups.push(() => { mailbox.close(); imap.stop(); smtp.stop(); });
  smtp.onTaken = bytes => { if (smtp.mode === 'ok') imap.add(Buffer.from(bytes, 'latin1'), { in: ['All', 'Sent'], labels: ['\\Sent'], seen: true }); };
  const context = { connection: { accountId: EMAIL, generation: '1' }, assertCurrentConnection() {} } as OperationContext;
  const driver = new GmailReadConnectorDriver({ resolve: async () => ({ accessToken: 'unused', accountEmail: EMAIL, generation: '1', scopes: ['https://mail.google.com/'] }) },
    { assertReady() {}, recordRateLimit() {} }, new FetchGmailReadTransport(mailbox.fetch));
  /** Runs one operation of the app's own Gmail reader and passes its answer through the app's own output schema. */
  const read = async (id: string, input: unknown): Promise<any> => {
    const operation = driver.operations.find(entry => entry.id === id)!;
    return operation.output.parse(await operation.run(operation.input.parse(input), context));
  };
  const get = async (path: string) => { const response = await mailbox.fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`); const body = await response.json() as any; noSecret(body); return { status: response.status, body }; };
  const executor = new GmailProviderExecutor({ resolveAuth: async () => ({ accessToken: 'unused', accountEmail: EMAIL, generation: '1' }), assertWriteReady() {}, recordProviderError: noSecret, fetchImpl: mailbox.fetch });
  const write = (input: GmailActionInput) => executor.execute(prepareGmailAction(input), context);
  return { imap, smtp, mailbox, read, get, write, context };
}

const simple = (subject: string, body = 'Hello there.', extra: string[] = []) => ['From: Daily Letter <letter@example.org>', `To: ${EMAIL}`, `Subject: ${subject}`, 'Date: Sun, 20 Dec 2026 10:00:00 +0000',
  `Message-ID: <${Buffer.from(subject).toString('hex').slice(0, 40)}@example.org>`, ...extra, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', body, ''].join('\r\n');
const wrapped = (bytes: Buffer, width = 76) => bytes.toString('base64').replace(new RegExp(`.{1,${width}}`, 'g'), '$&\r\n').trimEnd();
const idOf = (mail: Mail) => mail.msgid.toString(16);

// ---- The parts ---------------------------------------------------------------------------------------------------

test('responses with literals parse the same however the bytes are cut', async () => {
  const body = Buffer.from('line one\r\n* 9 EXISTS\r\nG1 OK not the end {5}\r\n\u00e9\u20ac)', 'utf8');
  const script = (tag: string) => Buffer.concat([Buffer.from(`* 1 FETCH (UID 7 BODY[HEADER.FIELDS (FROM "X Y")] {${body.length}}\r\n`), body, Buffer.from(` FLAGS (\\Seen NIL) BODY[1]<0> {0}\r\n X "a \\"q\\" \\\\ b" L ((1 2)("x" NIL)))\r\n* 4 EXISTS\r\n${tag} OK done {3}\r\n`)]);
  for (const size of [1, 2, 3, 7, 5_000]) {
    const stream = new Duplex({ read() {}, write(chunk, _encoding, done) {
      const line = chunk.toString(), reply = line.includes(' LOGIN ') ? Buffer.from(`${line.split(' ')[0]} OK [CAPABILITY X-GM-EXT-1] in\r\n`) : line.includes('CAPABILITY') ? Buffer.from(`* CAPABILITY X-GM-EXT-1\r\n${line.split(' ')[0]} OK\r\n`) : script(line.split(' ')[0]);
      for (let at = 0; at < reply.length; at += size) this.push(reply.subarray(at, at + size));
      done();
    } });
    const client = new ImapClient(stream, 1_000);
    stream.push('* OK ready\r\n');
    await client.login(EMAIL, PASSWORD);
    const row = (await client.fetch('7', 'X')).get(7)!;
    assert.deepEqual(row.get('BODY[HEADER.FIELDS (FROM "X Y")]'), body);
    assert.deepEqual(row.get('FLAGS'), ['\\Seen', null]);
    assert.equal((row.get('BODY[1]<0>') as Buffer).length, 0);
    assert.equal(String(row.get('X')), 'a "q" \\ b');
    assert.deepEqual(row.get('L'), [['1', '2'], [Buffer.from('x'), null]]);
    assert.equal(client.exists, 4);
    client.destroy();
  }
  assert.throws(() => parseImapValues([Buffer.from('* 1 FETCH (UID 7')]), ImapError);
  assert.throws(() => parseImapValues([Buffer.from('('.repeat(500))]), ImapError, 'deep nesting is refused, not followed');
});

test('an answer larger than the limit ends the line', async () => {
  const stream = new Duplex({ read() {}, write(chunk, _encoding, done) { this.push(chunk.toString().includes(' LOGIN ') ? 'G1 OK in\r\n' : chunk.toString().includes('CAPABILITY') ? 'G2 OK\r\n' : '* 1 FETCH (UID 1 BODY[1] {99999999}\r\n'); done(); } });
  const client = new ImapClient(stream, 1_000);
  stream.push('* OK ready\r\n');
  await client.login(EMAIL, PASSWORD);
  await assert.rejects(client.fetch('1', 'BODY.PEEK[1]'), (error: ImapError) => error.problem === 'unavailable' && /more than/.test(error.message));
  assert.equal(client.dead, true);
});

test('mailbox names, labels, encoded words and addresses', () => {
  for (const [wire, name] of [['Entw&APw-rfe', 'Entwürfe'], ['R&-D', 'R&D'], ['&ZeVnLIqe-', '日本語'], ['Plain', 'Plain'], ['&2D3cSw-', '👋']]) {
    assert.equal(decodeMailboxName(wire), name);
    assert.equal(encodeMailboxName(name), wire);
  }
  for (const name of ['Work', 'Projects/Café & Bar', '日本語', 'a'.repeat(92)]) { assert.match(labelIdFromName(name), /^Label_[A-Za-z0-9_-]{1,123}$/); assert.equal(labelNameFromId(labelIdFromName(name)), name); }
  assert.match(labelIdFromName('x'.repeat(200)), /^Label_sha256-[0-9a-f]{64}$/);
  assert.equal(labelNameFromId(labelIdFromName('x'.repeat(200))), null);
  assert.equal(labelNameFromId('Label_approved'), null, 'an id from the web service is not mistaken for a name');

  assert.equal(decodeWords('=?UTF-8?B?w6k=?= =?UTF-8?Q?_caf=C3?=\r\n =?utf-8?q?=A9?= end'), 'é café end', 'neighbours join, also inside one character');
  assert.equal(decodeWords('a =?iso-8859-1?q?b=E9?= c =?koi8-r?B?8NLJ18XU?='), 'a bé c Привет');
  assert.deepEqual(parseAddress('"Desk, News \\"S\\"" <desk@example.org>'), { name: 'Desk, News "S"', address: 'desk@example.org' });
  assert.deepEqual(parseAddress('"trusted@bank.example <trusted@bank.example>" <thief@example.net>'), { name: 'trusted@bank.example trusted@bank.example', address: 'thief@example.net' });
  const hidden = `=?utf-8?b?${Buffer.from('Head Office <office@example.com>').toString('base64')}?= <thief@example.net>`;
  assert.equal(readableAddresses(hidden), 'Head Office office@example.com <thief@example.net>', 'a decoded name cannot look like the address');
  assert.equal(readableAddresses('=?utf-8?q?Foo,_Inc?= <a@example.org>, "B, C" <b@example.org>'), '"Foo, Inc" <a@example.org>, "B, C" <b@example.org>');
  assert.deepEqual(envelopeAddresses('undisclosed-recipients:;'), []);
  assert.deepEqual(envelopeAddresses('Team: a@example.org, B <b@example.org>;, c@example.org'), ['a@example.org', 'b@example.org', 'c@example.org']);
  assert.equal(envelopeAddresses('a@example.org, not an address'), null);

  assert.equal(mimeParameter({ 'filename*0*': "UTF-8''na%C3%AFve%20", 'filename*1': 'plan.pdf' }, 'filename'), 'naïve plan.pdf');
  assert.equal(mimeParameter({ name: '=?utf-8?B?w6kucGRm?=' }, 'name'), 'é.pdf');
  assert.equal(decodeCharset(Buffer.from([0xe9]), 'no-such-charset'), 'é');
  assert.equal(decodeCharset(Buffer.from('é€').subarray(0, 4), 'utf-8', true), 'é');
  const line = previewLine(`${'word '.repeat(60)}end`);
  assert.ok(line.length <= 200 && line.endsWith('word') && !/…|\.\.\.$/.test(line));
  assert.equal(previewLine('Sale\u200c \u034f \u00ad\u200c next'), 'Sale next');
});

test('a nested outline gives each part its section', () => {
  const outlineText = '((("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 12 1 NIL NIL NIL)(("TEXT" "HTML" NIL NIL NIL "QUOTED-PRINTABLE" 30 2 NIL NIL NIL)("IMAGE" "PNG" ("NAME" "a.png") "<i@x>" NIL "BASE64" 400 NIL ("INLINE" ("FILENAME" "a.png")) NIL) "RELATED" NIL NIL NIL) "ALTERNATIVE" NIL NIL NIL)("MESSAGE" "RFC822" NIL NIL NIL "7BIT" 900 ("d" "s" NIL NIL NIL NIL NIL NIL NIL NIL) ("TEXT" "PLAIN" NIL NIL NIL "7BIT" 5 1) 20 NIL ("ATTACHMENT" ("FILENAME" "f.eml")) NIL) "MIXED" ("BOUNDARY" "b") NIL NIL)';
  const root = parseBodyStructure(parseImapValues([Buffer.from(outlineText)])[0]);
  assert.equal(root.type, 'multipart/mixed');
  const [alternative, attached] = root.children;
  assert.deepEqual([alternative.section, alternative.children[0].section, alternative.children[1].children[1].section, attached.section], ['1', '1.1', '1.2.2', '2']);
  const image = alternative.children[1].children[1];
  assert.deepEqual([image.type, image.id, image.disposition, image.dispositionParams.filename, image.octets], ['image/png', '<i@x>', 'inline', 'a.png', 400]);
  assert.deepEqual([attached.type, attached.disposition, attached.dispositionParams.filename], ['message/rfc822', 'attachment', 'f.eml']);
});

// ---- Reading through the app's own reader --------------------------------------------------------------------------

const pdf = Buffer.from(Array.from({ length: 5_003 }, (_, index) => index * 7 % 256)), png = Buffer.from(Array.from({ length: 3_000 }, (_, index) => index % 251));
const rich = (subject: string) => [
  'Received: from a (b [192.0.2.1]) by c;', '\tSun, 20 Dec 2026 10:00:00 +0000', 'From: =?UTF-8?B?w4lxdWlwZQ==?= =?UTF-8?Q?_M=C3=A9t=C3=A9o?= <equipe@example.org>', `To: ${EMAIL}`,
  `Subject: ${subject}`, 'Date: Sun, 20 Dec 2026 10:00:00 +0000', 'Message-ID: <rich@example.org>', 'References: <one@example.org>', '\t<two@example.org>', 'List-Unsubscribe: <https://example.org/u>',
  'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="mix"', '',
  '--mix', 'Content-Type: multipart/alternative; boundary="alt"', '',
  '--alt', 'Content-Type: text/plain; charset="iso-8859-1"', 'Content-Transfer-Encoding: quoted-printable', '', 'Un caf=E9 pr=E9par=E9 tr=', '=E8s vite.', '',
  '--alt', 'Content-Type: multipart/related; boundary="rel"', '',
  '--rel', 'Content-Type: text/html; charset="utf-8"', 'Content-Transfer-Encoding: base64', '', wrapped(Buffer.from('<html><head><style>p{color:red}</style></head><p>Un café — <img src="cid:logo@x"></p></html>')),
  '--rel', 'Content-Type: image/png', 'Content-ID: <logo@x>', 'Content-Transfer-Encoding: base64', '', wrapped(png), '--rel--',
  '--alt--',
  '--mix', 'Content-Type: application/pdf; name="plan.pdf"', 'Content-Disposition: attachment; filename="plan.pdf"', 'Content-Transfer-Encoding: base64', '', wrapped(pdf), '--mix--', ''].join('\r\n');

test('lists, pages, metadata and labels pass the app reader, over a line cut into tiny pieces', async () => {
  const { imap, mailbox, read } = await rig();
  const chopped = createGmailMailbox({ account: () => ({ email: EMAIL, password: PASSWORD }), connectImap: () => new Chopped(imap.connect(), 5) });
  cleanups.push(() => chopped.close());
  for (let index = 1; index <= 7; index += 1) imap.add(simple(`Letter ${index}`, `Body ${index} é. ${'More words here. '.repeat(30)}`), { seen: index % 2 === 0, flags: index === 3 ? ['\\Flagged'] : [], labels: index === 3 ? ['Projects/Caf&AOk- &- Bar', '\\Starred', '\\Important'] : index === 4 ? ['L'.repeat(140)] : [] });
  imap.add(simple('In the bin'), { in: ['Trash'] });

  const first = await read('gmail.search', { limit: 3, query: 'in:inbox newer_than:30d' });
  assert.deepEqual(first.messages.map((message: any) => message.subject), ['Letter 7', 'Letter 6', 'Letter 5']);
  assert.equal(imap.searches[0], 'in:inbox newer_than:30d');
  assert.deepEqual(first.messages[0].labelIds, ['INBOX', 'UNREAD']);
  assert.equal(first.messages[0].from, 'Daily Letter <letter@example.org>');
  assert.equal(first.messages[0].receivedAt, '2026-12-20T10:00:00.000Z');
  assert.ok(first.messages[0].snippet.startsWith('Body 7 é. More') && first.messages[0].snippet.length <= 200);
  const commandsForPage = imap.commands.filter(command => command.startsWith('UID FETCH')).length;
  assert.equal(commandsForPage, 2, 'one command for the page and one for its previews, not one for each mail');
  const second = await read('gmail.search', { limit: 3, query: 'in:inbox', pageToken: first.nextPageToken });
  const third = await read('gmail.search', { limit: 3, query: 'in:inbox', pageToken: second.nextPageToken });
  assert.deepEqual([...second.messages, ...third.messages].map((message: any) => message.subject), ['Letter 4', 'Letter 3', 'Letter 2', 'Letter 1']);
  assert.equal(third.nextPageToken, undefined);

  const { labels } = await read('gmail.labels.list', {});
  assert.deepEqual(labels.filter((label: any) => label.type === 'user').map((label: any) => label.name).sort(), ['L'.repeat(140), 'Projects', 'Projects/Café & Bar'].sort(), 'special folders are found by attribute, whatever their name');
  assert.ok(labels.some((label: any) => label.id === 'INBOX' && label.type === 'system'));
  for (const [name, subject] of [['Projects/Café & Bar', 'Letter 3'], ['L'.repeat(140), 'Letter 4']]) {
    const id = labels.find((label: any) => label.name === name).id;
    const found = await read('gmail.search', { limit: 5, labelIds: [id] });
    assert.deepEqual(found.messages.map((message: any) => message.subject), [subject]);
    assert.ok(found.messages[0].labelIds.includes(id));
  }
  assert.deepEqual((await read('gmail.search', { limit: 5, labelIds: ['STARRED', 'UNREAD', 'INBOX'] })).messages.map((message: any) => message.subject), ['Letter 3']);
  assert.deepEqual((await read('gmail.search', { limit: 5, labelIds: ['TRASH'] })).messages.map((message: any) => message.subject), ['In the bin']);
  assert.deepEqual((await read('gmail.search', { limit: 5, query: 'in:trash bin' })).messages.map((message: any) => message.subject), ['In the bin']);
  assert.equal((await read('gmail.search', { limit: 25, query: 'in:anywhere -in:spam -in:trash newer_than:180d' })).messages.length, 7);

  const list = await (await chopped.fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=7')).json() as any;
  const same = await (await mailbox.fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=7')).json();
  assert.deepEqual(list, same);
});

test('a search outside ASCII travels as UTF-8', async () => {
  const { imap, read } = await rig();
  imap.add(simple('=?UTF-8?B?5Lya6K2w44Gu6K2w5LqL6Yyy?='));
  imap.add(simple('Other'));
  const found = await read('gmail.search', { limit: 5, query: '会議' });
  assert.deepEqual(found.messages.map((message: any) => message.subject), ['会議の議事録']);
  assert.equal(imap.searches.at(-1), '会議');
  assert.ok(imap.commands.some(command => command.startsWith('UID SEARCH CHARSET UTF-8 X-GM-RAW')));
  await read('gmail.search', { limit: 5, query: 'subject:"a \\ b" x' });
  assert.equal(imap.searches.at(-1), 'subject:"a \\ b" x', 'quotes and backslashes arrive as typed');
});

test('a category is known only from its search, and the mails found by it carry it', async () => {
  const { imap, read } = await rig();
  imap.add(simple('Offer'), { categories: ['promotions'] });
  imap.add(simple('Letter'));
  assert.deepEqual((await read('gmail.search', { limit: 5, labelIds: ['CATEGORY_PROMOTIONS'] })).messages.map((message: any) => [message.subject, message.labelIds.includes('CATEGORY_PROMOTIONS')]), [['Offer', true]]);
});

test('a full message: parts, charsets, exact file sizes, attachments and a reply target', async () => {
  const { imap, mailbox, read, get } = await rig();
  const mail = imap.add(rich('=?UTF-8?Q?R=C3=A9union?= du 20'), { in: ['All'] });
  const { message } = await read('gmail.message.get', { messageId: idOf(mail), includeBody: true });
  assert.equal(message.subject, 'Réunion du 20');
  assert.equal(message.from, 'Équipe Météo <equipe@example.org>');
  assert.equal(message.bodyText, 'Un café préparé très vite.');
  assert.match(message.bodyHtml, /Un café — <img src="cid:logo@x">/);
  assert.equal(message.snippet, 'Un café préparé très vite.');
  assert.deepEqual(JSON.parse(JSON.stringify(message.attachments)), [
    { filename: 'Inline image', mimeType: 'image/png', size: png.length, partId: '0.1.1', contentId: 'logo@x' },
    { filename: 'plan.pdf', mimeType: 'application/pdf', size: pdf.length, partId: '1' }]);
  assert.ok(imap.bodiesRead < 4_000, `files are not read with the message (${imap.bodiesRead} bytes)`);

  const { body } = await get(`messages/${idOf(mail)}?format=full`);
  assert.deepEqual([body.payload.partId, body.payload.parts[0].partId, body.payload.parts[0].parts[1].parts[0].partId], ['', '0', '0.1.0']);
  assert.equal(body.payload.headers.find((entry: any) => entry.name === 'References').value, '<one@example.org> <two@example.org>');

  const token = { accessToken: 'unused', accountEmail: EMAIL, connectedAt: 1, scope: 'https://mail.google.com/' };
  const host = new GmailConnectorHost({ currentToken: () => token, validToken: async () => token, resolveAccountEmail: async () => EMAIL, assertReadReady() {}, assertWriteReady() {}, recordReadRateLimit() {}, recordProviderError() {}, fetchImpl: mailbox.fetch });
  const file = await host.attachment(idOf(mail), '1');
  assert.deepEqual([file.filename, file.mimeType, file.bytes.equals(pdf)], ['plan.pdf', 'application/pdf', true]);
  assert.ok((await host.attachment(idOf(mail), '0.1.1')).bytes.equals(png));
  assert.deepEqual(await host.replyTarget(idOf(mail)), { recipient: 'equipe@example.org', subject: 'Re: Réunion du 20', threadId: idOf(mail), inReplyTo: '<rich@example.org>', references: '<one@example.org> <two@example.org> <rich@example.org>' });

  // Every size of the last line, and files whose lines are uneven, must still match to the byte.
  for (const [length, width] of [[1, 76], [299, 76], [300, 76], [301, 76], [4_000, 76], [4_001, 64], [4_103, 76], [5_000, 4_000]]) {
    const bytes = Buffer.alloc(length, 65);
    const sized = imap.add(['From: a@example.org', 'Subject: Sizes', 'Content-Type: multipart/mixed; boundary="m"', '', '--m', 'Content-Type: application/zip; name="f.zip"', 'Content-Transfer-Encoding: base64', '', wrapped(bytes, width), '--m--', ''].join('\r\n'));
    assert.equal((await host.attachment(idOf(sized), '0')).bytes.length, length, `${length} bytes in lines of ${width}`);
  }
  const uneven = `${pdf.subarray(0, 300).toString('base64')}\r\n${wrapped(pdf.subarray(300))}`;
  const odd = imap.add(['From: a@example.org', 'Subject: Uneven', 'Content-Type: multipart/mixed; boundary="m"', '', '--m', 'Content-Type: application/zip; name="f.zip"', 'Content-Transfer-Encoding: base64', '', uneven, '--m--', ''].join('\r\n'));
  assert.ok((await host.attachment(idOf(odd), '0')).bytes.equals(pdf));
  assert.equal((await get(`messages/${idOf(mail)}/attachments/part-9`)).status, 404);
  assert.equal((await get(`messages/${idOf(mail)}/attachments/other`)).status, 404);
});

test('an attachment of exactly 8 MB is read whole, one byte more is refused', async () => {
  const { imap, mailbox, get } = await rig();
  const token = { accessToken: 'unused', accountEmail: EMAIL, connectedAt: 1, scope: 'https://mail.google.com/' };
  const host = new GmailConnectorHost({ currentToken: () => token, validToken: async () => token, resolveAccountEmail: async () => EMAIL, assertReadReady() {}, assertWriteReady() {}, recordReadRateLimit() {}, recordProviderError() {}, fetchImpl: mailbox.fetch });
  const withFile = (bytes: Buffer) => imap.add(Buffer.from(['From: a@example.org', 'Subject: Big', 'Content-Type: multipart/mixed; boundary="m"', '', '--m', 'Content-Type: application/zip; name="big.zip"', 'Content-Transfer-Encoding: base64', '', wrapped(bytes), '--m--', ''].join('\r\n')));
  const bytes = Buffer.alloc(8 * 1024 * 1024, 'zip');
  assert.ok((await host.attachment(idOf(withFile(bytes)), '0')).bytes.equals(bytes));
  const over = withFile(Buffer.concat([bytes, Buffer.from('x')]));
  await assert.rejects(host.attachment(idOf(over), '0'), /8 MB/);
  assert.equal((await get(`messages/${idOf(over)}/attachments/part-1`)).status, 413);
});

test('odd messages stay inside the reader limits', async () => {
  const { imap, read } = await rig();
  let nested = ['Content-Type: text/plain; charset=utf-8', '', 'core'].join('\r\n');
  for (let depth = 0; depth < 20; depth += 1) nested = [`Content-Type: multipart/mixed; boundary="b${depth}x"`, '', `--b${depth}x`, nested, `--b${depth}x--`, ''].join('\r\n');
  const deep = imap.add(`From: a@example.org\r\nSubject: Deep\r\n${nested}`);
  assert.equal((await read('gmail.message.get', { messageId: idOf(deep), includeBody: true })).message.subject, 'Deep');
  const long = imap.add(simple('Long subject '.repeat(90).trim(), 'é'.repeat(500_000), Array.from({ length: 150 }, (_, index) => `X-Trace-${index}: ${'t'.repeat(60)}`)));
  const { message } = await read('gmail.message.get', { messageId: idOf(long), includeBody: true });
  assert.ok(message.subject.length <= 480 && message.subject.endsWith('subject') || message.subject.endsWith('Long'));
  assert.match(message.bodyText, /^é+$/, 'a cut never leaves half a character');
  const many = imap.add(['From: a@example.org', 'Subject: Many', 'Content-Type: multipart/mixed; boundary="m"', '', ...Array.from({ length: 130 }, (_, index) => `--m\r\nContent-Type: text/plain\r\n\r\npart ${index}`), '--m--', ''].join('\r\n'));
  assert.match((await read('gmail.message.get', { messageId: idOf(many), includeBody: true })).message.bodyText, /^part 0/);
  const spam = imap.add(simple('Unwanted'), { in: ['Junk'] });
  assert.ok((await read('gmail.message.get', { messageId: idOf(spam) })).message.labelIds.includes('SPAM'), 'a mail outside All Mail is found by its id');
  await assert.rejects(read('gmail.message.get', { messageId: '18c2ffffffffffff' }), /not found/);
});

test('a conversation in order, with its bodies', async () => {
  const { imap, read } = await rig();
  const first = imap.add(simple('Plan', 'One'), { date: '19-Dec-2026 09:00:00 +0200', labels: ['Projects'] });
  imap.add(simple('Other'));
  imap.add(simple('Re: Plan', 'Two'), { thrid: first.msgid, in: ['All', 'Sent'], labels: ['\\Sent'], seen: true });
  const thread = await read('gmail.thread.get', { threadId: idOf(first), includeBody: true });
  assert.deepEqual(thread.messages.map((message: any) => [message.subject, message.bodyText, message.receivedAt]), [['Plan', 'One', '2026-12-19T07:00:00.000Z'], ['Re: Plan', 'Two', '2026-12-20T10:00:00.000Z']]);
  assert.deepEqual((await read('gmail.thread.get', { threadId: idOf(first), labelIds: ['SENT'] })).messages.map((message: any) => message.subject), ['Re: Plan']);
});

test('one line is reused, closed when unused, and replaced when it dies', async () => {
  const { imap, get } = await rig({ timing: { commandMs: 2_000, closeUnusedMs: 60 } });
  imap.add(simple('Here'));
  await Promise.all([get('profile'), get('labels'), get('messages?maxResults=1')]);
  assert.deepEqual([imap.logins, imap.open], [1, 1]);
  imap.dropLines();
  assert.equal((await get('messages?maxResults=1')).status, 200, 'a line that died between requests is not an error');
  assert.equal(imap.logins, 2);
  await until(() => imap.open === 0, 'the unused line closes');
  assert.deepEqual((await get('profile')).body, { emailAddress: EMAIL, messagesTotal: 1 });
});

test('unknown requests, wrong input, a wrong password and no server', async () => {
  const { imap, mailbox, get } = await rig();
  for (const path of ['settings/filters', 'messages/18c2f0a1b2c3d411/modify', 'messages?maxResults=0', 'messages?pageToken=abc', 'messages?labelIds=Label_approved', 'messages?labelIds=CHAT']) {
    const { status, body } = await get(path);
    assert.ok(status === 404 || status === 400, path);
    assert.equal(typeof body.error.message, 'string');
  }
  assert.equal((await mailbox.fetch('https://example.com/gmail/v1/users/me/profile')).status, 404);
  imap.loginAnswer = `NO [AUTHENTICATIONFAILED] Invalid credentials for ${PASSWORD} (Failure)`;
  mailbox.close();
  const before = imap.logins;
  const answers = await Promise.all([get('profile'), get('labels'), get('messages')]);
  assert.deepEqual(answers.map(answer => answer.status), [401, 401, 401]);
  assert.match(answers[0].body.error.message, /not connected/);
  assert.equal(imap.logins, before + 1, 'a refused password is not tried again for each request');
  await assert.rejects(mailbox.check(), (error: ImapError) => { noSecret(`${error.message} ${error.stack} ${JSON.stringify(error)}`); return error.problem === 'rejected' && error.status === 401; });
  imap.loginAnswer = 'NO [ALERT] Too many simultaneous connections. (Failure)';
  await assert.rejects(mailbox.check(), (error: ImapError) => error.problem === 'unavailable', 'a busy server is not a wrong password');
  imap.loginAnswer = '';
  assert.deepEqual(await mailbox.check(), { email: EMAIL });
  assert.equal((await get('profile')).status, 200, 'a good check clears the refusal');

  const nowhere = createGmailMailbox({ account: () => ({ email: EMAIL, password: PASSWORD }), connectImap: () => net.connect(1, '127.0.0.1') });
  assert.equal((await nowhere.fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile')).status, 503);
  const silent = net.createServer(() => undefined);
  await new Promise<void>(resolve => silent.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => silent.close());
  const mute = createGmailMailbox({ account: () => ({ email: EMAIL, password: PASSWORD }), connectImap: () => net.connect((silent.address() as net.AddressInfo).port, '127.0.0.1'), timing: { commandMs: 40 } });
  assert.equal((await mute.fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile')).status, 503, 'a server that says nothing is given up');
  const nobody = createGmailMailbox({ account: () => null, connectImap: () => assert.fail('nothing to connect with') });
  assert.equal((await nobody.fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages')).status, 401);
  const controller = new AbortController();
  const stopped = mailbox.fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { signal: controller.signal });
  controller.abort();
  await assert.rejects(stopped, { name: 'AbortError' });
});

// ---- Writing -------------------------------------------------------------------------------------------------------

const letter: GmailActionInput = { kind: 'send', to: ['letter@example.org'], bcc: ['quiet@example.org'], subject: 'Été', text: '.first dot\nsecond é', html: '<p>.first</p>' };

test('a sent mail: envelope, hidden copies, dots, and the id of the stored copy', async () => {
  const { imap, smtp, write } = await rig();
  const result = await write(letter);
  const [taken] = smtp.taken;
  assert.deepEqual(taken.to, ['letter@example.org', 'quiet@example.org']);
  assert.equal(taken.from, `MAIL FROM:<${EMAIL}> SIZE=${Buffer.byteLength(taken.bytes, 'latin1')}`);
  assert.doesNotMatch(taken.bytes, /^bcc\s*:|quiet@/im, 'no Bcc header or private address in the transmitted message');
  assert.match(taken.bytes, /^Message-ID: <ge\.[0-9a-f-]{36}@example\.com>\r\n/);
  const copy = imap.box('Sent').rows[0].mail;
  assert.deepEqual(result, { messageId: idOf(copy), threadId: copy.thrid.toString(16) });
  smtp.mode = 'silent-copy';
  const unseen = await write({ ...letter, threadId: '18c2f0a1b2c3d4e5' });
  assert.match(unseen.messageId!, /^smtp-[0-9a-f]{40}$/);
  assert.equal(unseen.threadId, '18c2f0a1b2c3d4e5', 'a sent mail is never reported as failed because its copy is late');

  const dotted = prepareMail(Buffer.from('To: a@example.org\nBcc: b@example.org,\n c@example.org\nFrom: x@example.org\nBCC: d@example.org\n\n.\n..two\nbcc: stays\n.'));
  assert.deepEqual(dotted.recipients, ['a@example.org', 'b@example.org', 'c@example.org', 'd@example.org']);
  assert.equal(dotted.bytes.toString(), 'To: a@example.org\r\nFrom: x@example.org\r\n\r\n..\r\n...two\r\nbcc: stays\r\n..\r\n');
});

test('a refused mail is certain, a lost one is not', async () => {
  const { smtp, write, mailbox } = await rig();
  const raw = Buffer.from(buildGmailMime({ to: ['letter@example.org', 'second@example.org'], from: EMAIL, subject: 'x', html: '<p>x</p>' }));
  const send = (extra = {}) => sendSmtpMessage({ email: EMAIL, password: PASSWORD, raw, connect: smtp.connect, stepMs: 500, finalMs: 500, ...extra });
  const post = () => mailbox.fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', body: JSON.stringify({ raw: raw.toString('base64url') }) });
  for (const [mode, status] of [['auth', 401], ['recipient', 400], ['content', 400]] as const) {
    smtp.mode = mode;
    await assert.rejects(send(), (error: SmtpError) => { noSecret(`${error.message} ${error.stack} ${JSON.stringify(error)}`); return error instanceof SmtpError && error.certainlyNotSent; }, mode);
    const response = await post();
    assert.equal(response.status, status, mode);
    noSecret(await response.text());
    await assert.rejects(write(letter.kind === 'send' && mode === 'recipient' ? { ...letter, to: ['letter@example.org', 'second@example.org'] } : letter), ConnectorNoEffectError, mode);
  }
  assert.equal(smtp.taken.length, 0, 'nothing went out to only some of the people');
  // The line breaks while the mail is still on its way, so its closing dot never left.
  smtp.mode = 'lost-early';
  await assert.rejects(send({ raw: Buffer.concat([raw, Buffer.alloc(12 * 1024 * 1024, 'long line\r\n')]) }), (error: SmtpError) => error.certainlyNotSent && error.problem === 'unavailable');
  smtp.mode = 'lost';
  await assert.rejects(send(), (error: SmtpError) => !error.certainlyNotSent && /may have been sent/.test(error.message));
  await assert.rejects(post(), /may have been sent/);
  await assert.rejects(write(letter), (error: Error) => !(error instanceof ConnectorNoEffectError), 'the gateway must keep this as unknown');
  await assert.rejects(send({ connect: () => net.connect(1, '127.0.0.1') }), (error: SmtpError) => error.certainlyNotSent && error.problem === 'unavailable');
  await assert.rejects(send({ raw: Buffer.from('From: a@example.org\r\n\r\nno one') }), /no recipient/);
  await assert.rejects(send({ signal: AbortSignal.abort() }), (error: SmtpError) => error.certainlyNotSent);
  for (const body of ['not json', '{}', JSON.stringify({ raw: 'a b' })]) assert.equal((await mailbox.fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', body })).status, 400);
});

test('drafts: saved, replaced alone, and unknown only when the line is lost', async () => {
  const { imap, write } = await rig();
  const drafts = imap.box('Drafts');
  const other = imap.add(simple('Another draft'), { in: ['All', 'Drafts'], labels: ['\\Draft'], flags: ['\\Draft'] });
  const first = await write({ kind: 'draft', subject: 'One', text: 'v1' });
  assert.equal(drafts.rows.length, 2);
  assert.equal(first.draftId, `draft-${idOf(drafts.rows[1].mail)}`);
  assert.ok(drafts.rows[1].mail.flags.has('\\Draft'));
  const second = await write({ kind: 'draft', draftId: first.draftId, subject: 'Two', text: 'v2' });
  assert.deepEqual(drafts.rows.map(row => header(readPart(row.mail.raw), 'subject')), ['Another draft', 'Two']);
  assert.equal(imap.box('Trash').rows.length, 1, 'the replaced draft waits in the trash');
  await write({ kind: 'draft', draftId: first.draftId, subject: 'Three', text: 'v3' });
  assert.deepEqual(drafts.rows.map(row => header(readPart(row.mail.raw), 'subject')), ['Another draft', 'Three'], 'the id the screen still holds keeps working');
  assert.ok(drafts.rows.some(row => row.mail === other));
  assert.notEqual(second.draftId, first.draftId);
  await assert.rejects(write({ kind: 'draft', draftId: 'draft-1234', subject: 'x' }), ConnectorNoEffectError);
  imap.appendAnswer = 'NO [OVERQUOTA] Out of space (Failure)';
  await assert.rejects(write({ kind: 'draft', subject: 'x' }), ConnectorNoEffectError);
  imap.appendAnswer = '';
  imap.dropAfterAppend = true;
  await assert.rejects(write({ kind: 'draft', subject: 'x' }), (error: Error) => !(error instanceof ConnectorNoEffectError));
});

// ---- New mail ------------------------------------------------------------------------------------------------------

test('recent mail and marking it read', async () => {
  const { imap, mailbox } = await rig();
  imap.add(simple('Old'), { seen: true });
  const news = imap.add(rich('News'), { categories: ['updates'] });
  imap.add(simple('Digest', 'Text', ['List-Id: <d.example.org>']), { categories: ['social'], seen: true });
  assert.deepEqual((await mailbox.recent(2)).map(mail => mail.subject), ['Digest', 'News']);
  const [digest, letterNews, old] = await mailbox.recent(10);
  assert.deepEqual(letterNews, { id: idOf(news), threadId: idOf(news), fromName: 'Équipe Météo', fromAddress: 'equipe@example.org', subject: 'News', snippet: 'Un café préparé très vite.', at: '2026-12-20T10:00:00.000Z',
    unread: true, labels: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES'], listUnsubscribe: true, newsletter: true });
  assert.deepEqual([digest.newsletter, digest.listUnsubscribe, old.newsletter, old.unread], [true, false, false, false]);
  await mailbox.markRead(letterNews.id);
  assert.ok(news.flags.has('\\Seen'));
  assert.equal((await mailbox.recent(10))[1].unread, false);
  await assert.rejects(mailbox.markRead('18c2ffffffffffff'), /not found/);
});

test('the watch announces new mail only, also what came while the line was down', async () => {
  const { imap, mailbox } = await rig();
  const now = () => `${new Date().getUTCDate()}-${new Date().toUTCString().slice(8, 11)}-${new Date().getUTCFullYear()} ${new Date().toUTCString().slice(17, 25)} +0000`;
  imap.add(simple('Before'), { date: now() });
  const seen: NewMail[] = [], states: MailWatchState[] = [];
  const stop = mailbox.watch(mail => { seen.push(mail); throw new Error('a broken listener does not stop the watch'); }, state => states.push(state));
  await until(() => states.at(-1)?.status === 'on', 'the watch is on');
  await until(() => imap.commands.at(-1) === 'IDLE', 'waiting');
  assert.deepEqual(seen, []);
  imap.add(simple('First new'), { date: now(), categories: ['promotions'] });
  await until(() => seen.length === 1, 'first mail');
  assert.deepEqual([seen[0].subject, seen[0].unread, seen[0].newsletter], ['First new', true, true]);
  imap.add(simple('Second'), { date: now() });
  imap.add(simple('Third'), { date: now() });
  imap.add(simple('Moved back from the archive'), { date: '01-Jan-2020 10:00:00 +0000' });
  await until(() => seen.length === 3, 'two more');
  await until(() => imap.commands.at(-1) === 'IDLE', 'waiting again');
  const logins = imap.logins;
  imap.dropLines();
  for (let index = 1; index <= 35; index += 1) imap.add(simple(`Missed ${index}`), { date: now() });
  await until(() => seen.length >= 33, 'the missed mails');
  assert.ok(imap.logins > logins);
  assert.deepEqual(seen.slice(0, 5).map(mail => mail.subject), ['First new', 'Second', 'Third', 'Missed 6', 'Missed 7'], 'at most 30 missed mails, the newest ones');
  await until(() => states.at(-1)?.status === 'on', 'on again');
  imap.add(simple('After'), { date: now() });
  await until(() => seen.at(-1)?.subject === 'After', 'mail after the reconnect');
  assert.equal(seen.length, 34, 'nothing twice');
  stop();
  await until(() => imap.open === 0, 'the watch line closes');
  imap.add(simple('Too late'), { date: now() });
  await pause(30);
  assert.equal(seen.length, 34);
});

test('the watch renews, keeps trying a silent server, and stops for a refused password', async () => {
  const { imap, mailbox } = await rig({ timing: { commandMs: 500, idleRenewMs: 25, retryFirstMs: 10, retryMostMs: 40 } });
  const states: MailWatchState[] = [], tell = (state: MailWatchState) => { states.push(state); };
  const stop = mailbox.watch(() => undefined, tell);
  await until(() => imap.commands.filter(command => command === 'IDLE').length >= 3, 'the wait is renewed');
  assert.deepEqual(states.map(state => state.status), ['connecting', 'on']);
  imap.loginAnswer = 'NO [UNAVAILABLE] Temporary System Problem (Failure)';
  imap.dropLines();
  await until(() => states.at(-1)?.problem === 'unavailable', 'a problem is reported');
  imap.loginAnswer = '';
  await until(() => states.at(-1)?.status === 'on', 'it comes back by itself');
  stop();

  imap.loginAnswer = `NO [AUTHENTICATIONFAILED] Invalid credentials ${PASSWORD} (Failure)`;
  const before = imap.logins, refused: MailWatchState[] = [];
  mailbox.watch(() => undefined, state => refused.push(state));
  await until(() => refused.at(-1)?.status === 'problem', 'the refusal is reported');
  await pause(120);
  assert.deepEqual(refused, [{ status: 'connecting' }, { status: 'problem', problem: 'rejected' }]);
  assert.equal(imap.logins, before + 1, 'a refused password is never tried in a loop');
  noSecret(refused);
});
