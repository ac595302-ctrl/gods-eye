import type { Duplex } from 'node:stream';
import { connect as connectTls } from 'node:tls';

/** rejected: the address or app password was refused. unavailable: no answer, a lost line or a busy server.
 *  refused: the server answered and said no to one command; the connection itself is fine. */
export type ImapProblem = 'rejected' | 'unavailable' | 'refused';

/** Holds fixed wording only. Server text and command arguments stay out, because either can carry the password. */
export class ImapError extends Error {
  constructor(readonly problem: ImapProblem, message: string, readonly code = '') {
    super(message);
    this.name = 'ImapError';
  }
  /** The same fact as an HTTP status, for callers that answer web requests. */
  get status(): number { return this.problem === 'rejected' ? 401 : this.problem === 'unavailable' ? 503 : 400; }
}

/** Atoms are strings, quoted strings and literals are bytes, NIL is null, parentheses are arrays. */
export type ImapValue = null | string | Buffer | ImapValue[];
export type ImapUntagged = { name: string; number: number; values: ImapValue[]; code: string };
export type ImapReply = { ok: boolean; code: string; untagged: ImapUntagged[] };
export type ImapMailbox = { mailbox: string; writable: boolean; uidValidity: number; uidNext: number };
export type FetchedMessage = Map<string, ImapValue>;

/** Enough for an 8 MB attachment in base64; anything larger is refused before it is stored. */
export const MAX_IMAP_RESPONSE_BYTES = 12 * 1024 * 1024;
const COMMAND_MS = 15_000;
const COMMAND_TOTAL_MS = 60_000;
const MAX_DEPTH = 60;

export function connectGmailImap(): Duplex {
  const socket = connectTls({ host: 'imap.gmail.com', port: 993, servername: 'imap.gmail.com', minVersion: 'TLSv1.2' });
  socket.setNoDelay(true);
  // Tells a line that died while the computer slept from a quiet one.
  socket.setKeepAlive(true, 60_000);
  return socket;
}

// ---- Reading the stream -------------------------------------------------------------------------------------------

/** Cuts the stream into whole responses. A response is text, then, for every `{n}`, n exact bytes and more text. */
class ResponseFramer {
  private parts: Buffer[] = [];
  private held: Buffer[] = [];
  private literalLeft = -1;
  private bytes = 0;

  constructor(private readonly emit: (parts: Buffer[]) => void) {}

  push(chunk: Buffer) {
    let at = 0;
    while (at < chunk.length) {
      const end = this.literalLeft >= 0 ? Math.min(chunk.length, at + this.literalLeft) : chunk.indexOf(10, at) + 1 || chunk.length;
      const piece = chunk.subarray(at, end);
      at = end;
      this.held.push(piece);
      this.bytes += piece.length;
      if (this.bytes > MAX_IMAP_RESPONSE_BYTES) throw new ImapError('unavailable', 'Gmail sent more than this app accepts in one answer.');
      if (this.literalLeft >= 0) {
        this.literalLeft -= piece.length;
        if (this.literalLeft === 0) { this.parts.push(this.release()); this.literalLeft = -1; }
      } else if (piece[piece.length - 1] === 10) this.endOfLine(this.release());
    }
  }

  private release(): Buffer {
    const whole = this.held.length === 1 ? this.held[0] : Buffer.concat(this.held);
    this.held = [];
    return whole;
  }

  private endOfLine(line: Buffer) {
    const tail = line.subarray(Math.max(0, line.length - 24)).toString('latin1');
    const literal = /\{(\d{1,10})\+?\}\r?\n$/.exec(tail);
    // Status lines are free text for people; a "{12}" at their end announces nothing.
    const status = !this.parts.length && /^\S+ (?:OK|NO|BAD|BYE|PREAUTH)\b/i.test(line.subarray(0, 60).toString('latin1'));
    if (literal && !status) {
      const size = Number(literal[1]);
      if (size > MAX_IMAP_RESPONSE_BYTES) throw new ImapError('unavailable', 'Gmail sent more than this app accepts in one answer.');
      this.parts.push(line.subarray(0, line.length - literal[0].length));
      if (size) this.literalLeft = size; else this.parts.push(Buffer.alloc(0));
      return;
    }
    this.parts.push(line.subarray(0, line.length - (/\r\n$/.test(tail) ? 2 : 1)));
    const parts = this.parts;
    this.parts = [];
    this.bytes = 0;
    this.emit(parts);
  }
}

/** Reads the values of one response. `parts` alternates text and literal, as the framer cuts them. */
export function parseImapValues(parts: readonly Buffer[]): ImapValue[] {
  let part = 0, at = 0;
  const broken = () => new ImapError('unavailable', 'Gmail sent an answer that could not be read.');
  const quoted = (text: Buffer): Buffer => {
    const bytes: number[] = [];
    for (at += 1; at < text.length; at += 1) {
      if (text[at] === 34) { at += 1; return Buffer.from(bytes); }
      if (text[at] === 92) at += 1;
      if (at < text.length) bytes.push(text[at]);
    }
    throw broken();
  };
  const atom = (text: Buffer): ImapValue => {
    const from = at;
    while (at < text.length && text[at] !== 32 && text[at] !== 40 && text[at] !== 41) {
      // BODY[HEADER.FIELDS (FROM TO)]<0> is one name, blanks and parentheses included.
      if (text[at] === 91 && /^(?:BODY|BINARY)(?:\.PEEK|\.SIZE)?$/i.test(text.subarray(from, at).toString('latin1'))) {
        const close = text.indexOf(93, at);
        if (close < 0) throw broken();
        at = close;
      }
      at += 1;
    }
    const value = text.subarray(from, at).toString('latin1');
    return /^nil$/i.test(value) ? null : value;
  };
  const list = (depth: number): ImapValue[] => {
    if (depth > MAX_DEPTH) throw broken();
    const values: ImapValue[] = [];
    for (;;) {
      const text = parts[part];
      if (at >= text.length) {
        if (part + 2 < parts.length) { values.push(parts[part + 1]); part += 2; at = 0; continue; }
        if (depth) throw broken();
        return values;
      }
      if (text[at] === 32) at += 1;
      else if (text[at] === 40) { at += 1; values.push(list(depth + 1)); }
      else if (text[at] === 41) { at += 1; if (!depth) throw broken(); return values; }
      else if (text[at] === 34) values.push(quoted(text));
      else values.push(atom(text));
    }
  };
  return list(0);
}

export const imapText = (value: ImapValue | undefined): string =>
  typeof value === 'string' ? value : Buffer.isBuffer(value) ? value.toString('utf8') : '';
export const imapNumber = (value: ImapValue | undefined): number => {
  const text = imapText(value);
  return /^\d{1,15}$/.test(text) ? Number(text) : 0;
};

// ---- Names and arguments ------------------------------------------------------------------------------------------

/** Mailbox names travel in modified UTF-7: "&" starts UTF-16 in base64 with "," for "/", "&-" is "&" itself. */
export function decodeMailboxName(name: string): string {
  return name.replace(/&([^-]*)-/g, (whole, coded: string) => {
    if (!coded) return '&';
    if (!/^[A-Za-z0-9+,]+$/.test(coded)) return whole;
    const bytes = Buffer.from(coded.replace(/,/g, '/'), 'base64');
    return bytes.subarray(0, bytes.length & ~1).swap16().toString('utf16le');
  });
}

export function encodeMailboxName(name: string): string {
  return name.replace(/&|[^\x20-\x7e]+/g, run => run === '&' ? '&-'
    : `&${Buffer.from(run, 'utf16le').swap16().toString('base64').replace(/=+$/, '').replace(/\//g, ',')}-`);
}

/** A quoted string, or the bytes themselves (sent as a literal) when the text does not fit in one. */
export function imapString(text: string): string | Buffer {
  return /^[\x20-\x7e]*$/.test(text) ? `"${text.replace(/["\\]/g, '\\$&')}"` : Buffer.from(text, 'utf8');
}

// ---- BODYSTRUCTURE ------------------------------------------------------------------------------------------------

export type MimePart = {
  /** IMAP section number: '' for a multipart message, '1' for the body of a simple one. */
  section: string; type: string; params: Record<string, string>; id: string; encoding: string; octets: number;
  disposition: string; dispositionParams: Record<string, string>; children: MimePart[];
};

function parameters(value: ImapValue | undefined): Record<string, string> {
  const params: Record<string, string> = Object.create(null);
  if (Array.isArray(value)) for (let at = 0; at + 1 < value.length && at < 200; at += 2) params[imapText(value[at]).toLowerCase()] ??= imapText(value[at + 1]);
  return params;
}

export function parseBodyStructure(value: ImapValue | undefined, section = ''): MimePart {
  if (!Array.isArray(value) || !value.length) throw new ImapError('unavailable', 'Gmail sent a message outline that could not be read.');
  const at = (index: number): ImapValue | undefined => value[index];
  const disposition = (entry: ImapValue | undefined) => Array.isArray(entry)
    ? { disposition: imapText(entry[0]).toLowerCase(), dispositionParams: parameters(entry[1]) } : { disposition: '', dispositionParams: {} };
  if (Array.isArray(value[0])) {
    let count = 0;
    while (Array.isArray(value[count])) count += 1;
    const children = value.slice(0, count).map((child, index) => parseBodyStructure(child, section ? `${section}.${index + 1}` : `${index + 1}`));
    return { section, type: `multipart/${(imapText(at(count)) || 'mixed').toLowerCase()}`, params: parameters(at(count + 1)), id: '', encoding: '',
      octets: 0, ...disposition(at(count + 2)), children };
  }
  const type = `${imapText(at(0)) || 'application'}/${imapText(at(1)) || 'octet-stream'}`.toLowerCase();
  // text has its line count before the optional fields; an attached message has its envelope, outline and line count.
  const optional = type.startsWith('text/') ? 8 : type === 'message/rfc822' && Array.isArray(at(7)) ? 10 : 7;
  return { section: section || '1', type, params: parameters(at(2)), id: imapText(at(3)), encoding: imapText(at(5)).toLowerCase(),
    octets: imapNumber(at(6)), ...disposition(at(optional + 1)), children: [] };
}

// ---- The client ---------------------------------------------------------------------------------------------------

type Running = {
  tag: string; name: string; untagged: ImapUntagged[]; started: number; quietMs: number; finished: boolean; done: Promise<ImapReply>;
  resolve(reply: ImapReply): void; reject(error: ImapError): void; goAhead: (() => void) | null; timer?: NodeJS.Timeout;
};

const BUSY = /^(?:UNAVAILABLE|LIMIT|OVERQUOTA|INUSE|SERVERBUG|THROTTLED|CONTACTADMIN)$/i;

/** One signed-in line to the mail server. Commands run one at a time, in the order they were asked for. */
export class ImapClient {
  readonly capabilities = new Set<string>();
  selected: ImapMailbox | null = null;
  /** Messages in the selected mailbox. */
  exists = 0;
  /** True once the server reports new messages in the selected mailbox; whoever reads them sets it back. */
  changed = false;
  /** Resolves when the line is gone, for whatever reason. */
  readonly closed: Promise<void>;
  private failure: ImapError | null = null;
  private closing = false;
  private running: Running | null = null;
  private turn: Promise<unknown> = Promise.resolve();
  private tags = 0;
  private wakeIdle: (() => void) | null = null;
  private announceClosed!: () => void;
  private readonly greeting: Promise<void>;
  private greeted!: (error?: ImapError) => void;

  constructor(private readonly stream: Duplex, private readonly commandMs = COMMAND_MS) {
    this.closed = new Promise(resolve => { this.announceClosed = resolve; });
    this.greeting = new Promise((resolve, reject) => { this.greeted = error => error ? reject(error) : resolve(); });
    this.greeting.catch(() => undefined);
    const framer = new ResponseFramer(parts => this.receive(parts));
    stream.on('data', (chunk: Buffer) => {
      if (this.failure) return;
      this.arm();
      try { framer.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); }
      catch (error) { this.fail(error instanceof ImapError ? error : new ImapError('unavailable', 'Gmail sent an answer that could not be read.')); }
    });
    const lost = () => this.fail(new ImapError('unavailable', 'The line to Gmail was lost.'));
    stream.on('error', (error: NodeJS.ErrnoException) => this.fail(new ImapError('unavailable', 'Gmail could not be reached.', /^[A-Z_]{3,40}$/.test(error?.code ?? '') ? error.code : '')));
    stream.on('end', lost);
    stream.on('close', lost);
  }

  get dead(): boolean { return this.failure !== null; }

  async login(email: string, password: string): Promise<void> {
    const timer = setTimeout(() => this.fail(new ImapError('unavailable', 'Gmail did not answer in time.')), this.commandMs);
    try { await this.greeting; } finally { clearTimeout(timer); }
    let text = '';
    const reply = await this.run('LOGIN', [imapString(email), imapString(password)], { refusal: said => { text = said; } });
    if (!reply.ok) {
      // A busy or limited server also answers NO to a sign-in; only the rest means a wrong address or password.
      const busy = BUSY.test(reply.code) || /too many|temporar|try again|bandwidth|limit|system error|unavailable/i.test(text);
      const error = busy ? new ImapError('unavailable', 'Gmail is not taking new connections for this account now.', reply.code)
        : new ImapError('rejected', 'Google did not accept the address or the app password.', reply.code);
      this.fail(error);
      throw error;
    }
    if (!reply.untagged.some(entry => entry.name === 'CAPABILITY')) await this.command('CAPABILITY');
  }

  /** Runs one command. Text arguments go out as they are, bytes as a literal. Throws when the server says no. */
  async command(name: string, args: Array<string | Buffer> = [], options: { timeoutMs?: number } = {}): Promise<ImapReply> {
    const reply = await this.run(name, args, options);
    if (reply.ok) return reply;
    if (BUSY.test(reply.code)) throw new ImapError('unavailable', 'Gmail is limiting this account for a short time.', reply.code);
    throw new ImapError('refused', `Gmail refused the ${name} command.`, reply.code);
  }

  /** Opens a mailbox by its name as LIST gave it. An open one is kept; `fresh` then asks for what arrived since. */
  async select(mailbox: string, options: { writable?: boolean; fresh?: boolean } = {}): Promise<ImapMailbox> {
    if (this.selected?.mailbox === mailbox && (this.selected.writable || !options.writable)) {
      if (options.fresh) await this.command('NOOP');
      return this.selected;
    }
    this.selected = null;
    const reply = await this.command(options.writable ? 'SELECT' : 'EXAMINE', [imapString(mailbox)]);
    const code = (name: string) => imapNumber(reply.untagged.find(entry => entry.code.toUpperCase().startsWith(`${name} `))?.code.slice(name.length + 1));
    this.selected = { mailbox, writable: options.writable === true, uidValidity: code('UIDVALIDITY'), uidNext: code('UIDNEXT') };
    return this.selected;
  }

  /** Matching UIDs in the open mailbox, lowest first. */
  async search(args: Array<string | Buffer>): Promise<number[]> {
    const utf8 = args.some(arg => typeof arg !== 'string');
    const reply = await this.command('UID SEARCH', [...(utf8 ? ['CHARSET UTF-8'] : []), ...args]);
    const found = new Set<number>();
    for (const entry of reply.untagged) if (entry.name === 'SEARCH') for (const value of entry.values) if (imapNumber(value)) found.add(imapNumber(value));
    return [...found].sort((a, b) => a - b);
  }

  /** Asked-for items of each message, by UID. `by: 'position'` reads `set` as places in the mailbox. */
  async fetch(set: string, items: string, options: { by?: 'uid' | 'position'; timeoutMs?: number } = {}): Promise<Map<number, FetchedMessage>> {
    const reply = await this.command(options.by === 'position' ? 'FETCH' : 'UID FETCH', [set, `(UID ${items})`], options);
    const found = new Map<number, FetchedMessage>();
    for (const entry of reply.untagged) {
      const values = entry.name === 'FETCH' ? entry.values[0] : null;
      if (!Array.isArray(values)) continue;
      const read: FetchedMessage = new Map();
      for (let at = 0; at + 1 < values.length; at += 2) read.set(imapText(values[at]).toUpperCase(), values[at + 1]);
      const uid = imapNumber(read.get('UID'));
      if (!uid) continue;
      const known = found.get(uid);
      if (known) read.forEach((value, key) => known.set(key, value)); else found.set(uid, read);
    }
    return found;
  }

  async list(): Promise<Array<{ name: string; flags: string[] }>> {
    const reply = await this.command('LIST', ['""', '"*"']);
    return reply.untagged.filter(entry => entry.name === 'LIST' && Array.isArray(entry.values[0]) && entry.values.length >= 3)
      .map(entry => ({ name: imapText(entry.values[2]), flags: (entry.values[0] as ImapValue[]).map(flag => imapText(flag).toLowerCase()) }));
  }

  /** Stores a whole message. Returns its UID when the server says it. */
  async append(mailbox: string, flags: string, message: Buffer): Promise<number> {
    const reply = await this.command('APPEND', [imapString(mailbox), `(${flags})`, message], { timeoutMs: COMMAND_TOTAL_MS });
    return Number(/^APPENDUID \d+ (\d{1,10})$/i.exec(reply.code)?.[1] ?? 0);
  }

  /** Waits on the open mailbox until it changes, `wake` is called or the time passes. */
  idle(renewMs: number): Promise<void> {
    return this.inTurn(async () => {
      if (this.changed || this.closing) return;
      if (this.failure) throw this.failure;
      const running = this.begin('IDLE', this.commandMs);
      this.write(`${running.tag} IDLE\r\n`);
      await this.goAhead(running);
      if (running.finished) throw new ImapError('refused', 'Gmail refused the IDLE command.', (await running.done).code);
      clearTimeout(running.timer);
      running.quietMs = 0;
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, renewMs);
        timer.unref?.();
        this.wakeIdle = () => { clearTimeout(timer); resolve(); };
        if (this.changed || this.failure || this.closing) this.wakeIdle();
      });
      this.wakeIdle = null;
      running.quietMs = this.commandMs;
      running.started = Date.now();
      this.arm();
      if (!this.failure) this.write('DONE\r\n');
      await running.done;
    });
  }

  wake() { this.wakeIdle?.(); }

  /** Signs out and closes; a server that does not answer is left after a short wait. */
  async close(): Promise<void> {
    this.closing = true;
    this.wake();
    if (!this.failure) {
      const late = setTimeout(() => this.destroy(), 3_000);
      late.unref?.();
      await this.run('LOGOUT', [], { timeoutMs: 2_000 }).catch(() => undefined);
      clearTimeout(late);
    }
    this.destroy();
  }

  destroy() { this.fail(new ImapError('unavailable', 'The line to Gmail was closed.')); }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const run = this.turn.then(task);
    this.turn = run.catch(() => undefined);
    return run;
  }

  private run(name: string, args: Array<string | Buffer>, options: { timeoutMs?: number; refusal?: (text: string) => void } = {}): Promise<ImapReply> {
    return this.inTurn(async () => {
      if (this.failure) throw this.failure;
      const running = this.begin(name, options.timeoutMs ?? this.commandMs);
      this.refusalText = options.refusal ?? null;
      let text = `${running.tag} ${name}`;
      for (const arg of args) {
        if (typeof arg === 'string') { text += ` ${arg}`; continue; }
        this.write(`${text} {${arg.length}}\r\n`);
        await this.goAhead(running);
        if (running.finished) return running.done;
        this.write(arg);
        text = '';
      }
      this.write(`${text}\r\n`);
      return running.done;
    });
  }

  private refusalText: ((text: string) => void) | null = null;

  private begin(name: string, quietMs: number): Running {
    let resolve!: Running['resolve'], reject!: Running['reject'];
    const done = new Promise<ImapReply>((ok, no) => { resolve = ok; reject = no; });
    done.catch(() => undefined);
    const running: Running = { tag: `G${++this.tags}`, name, untagged: [], started: Date.now(), quietMs, finished: false, done, resolve, reject, goAhead: null };
    this.running = running;
    this.arm();
    return running;
  }

  /** Each sign of life gives the running command more time, up to a fixed total. */
  private arm() {
    const running = this.running;
    if (!running?.quietMs) return;
    clearTimeout(running.timer);
    const left = Math.max(1, Math.min(running.quietMs, running.started + Math.max(COMMAND_TOTAL_MS, running.quietMs) - Date.now()));
    running.timer = setTimeout(() => this.fail(new ImapError('unavailable', 'Gmail did not answer in time.')), left);
  }

  private goAhead(running: Running): Promise<void> {
    return new Promise(resolve => { if (running.finished) resolve(); else running.goAhead = resolve; });
  }

  private write(data: string | Buffer) {
    if (!this.failure && !this.stream.destroyed) this.stream.write(data);
  }

  private receive(parts: Buffer[]) {
    const head = parts[0].toString('latin1', 0, 2_000);
    if (head.startsWith('+')) { const go = this.running?.goAhead; if (this.running) this.running.goAhead = null; go?.(); return; }
    const status = /^(\S+) (OK|NO|BAD|BYE|PREAUTH)(?: \[([^\]]*)\])?/i.exec(head);
    const running = this.running;
    if (status && status[1] !== '*') {
      if (!running || status[1] !== running.tag) return;
      const ok = status[2].toUpperCase() === 'OK';
      if (!ok) this.refusalText?.(head.slice(status[1].length));
      this.noteCapabilities(status[3]);
      clearTimeout(running.timer);
      running.finished = true;
      this.running = null;
      // The count a mailbox opens with is not news; whatever follows this line, even in the same packet, is.
      if (running.name === 'SELECT' || running.name === 'EXAMINE') this.changed = false;
      running.goAhead?.();
      running.resolve({ ok, code: status[3] ?? '', untagged: running.untagged });
      return;
    }
    if (status) {
      const name = status[2].toUpperCase();
      this.noteCapabilities(status[3]);
      if (name === 'OK' || name === 'PREAUTH') this.greeted();
      else if (name === 'BYE' && !running) { this.greeted(new ImapError('unavailable', 'Gmail is not taking connections now.')); }
      running?.untagged.push({ name, number: 0, values: [], code: status[3] ?? '' });
      return;
    }
    if (!head.startsWith('* ')) return;
    const values = parseImapValues(parts).slice(1);
    const counted = /^\d{1,10}$/.test(imapText(values[0]));
    const number = counted ? Number(imapText(values[0])) : 0;
    const name = imapText(values[counted ? 1 : 0]).toUpperCase();
    if (name === 'CAPABILITY') this.noteCapabilities(values.map(imapText).join(' '));
    if (name === 'EXISTS') { if (number > this.exists) { this.changed = true; this.wake(); } this.exists = number; }
    if (name === 'EXPUNGE') this.exists = Math.max(0, this.exists - 1);
    running?.untagged.push({ name, number, values: values.slice(counted ? 2 : 1), code: '' });
  }

  private noteCapabilities(text: string | undefined) {
    if (!text || !/^CAPABILITY /i.test(text)) return;
    this.capabilities.clear();
    for (const word of text.split(' ').slice(1)) this.capabilities.add(word.toUpperCase());
  }

  private fail(error: ImapError) {
    if (this.failure) return;
    this.failure = error;
    this.selected = null;
    const running = this.running;
    this.running = null;
    this.greeted(error);
    if (running) { clearTimeout(running.timer); running.finished = true; running.goAhead?.(); running.reject(error); }
    this.wake();
    this.stream.destroy();
    this.announceClosed();
  }
}
