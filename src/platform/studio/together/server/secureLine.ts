import { createCipheriv, createDecipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, type KeyObject } from 'node:crypto';
import type { Socket } from 'node:net';

/** A line between two apps on one network that only the two of them can read or write (22 Dec 2026). Both sides make a
 * fresh X25519 key; the keys of the line come from what the two give together and from a secret that only the two know
 * (the invitation's, or the one the host gave the guest). Whoever does not know the secret cannot make or read one
 * frame, and what was said stays closed even when the secret gets out later. Frames are AES-256-GCM with a counter, so
 * one that is changed, repeated or left out ends the line.
 * Bound: 256 KB a frame, 64 MB a message, 64 KB before the other side has shown that it knows the secret. */
const MAGIC = Buffer.from('GETG1'), HELLO = MAGIC.length + 1 + 16 + 32, FRAME = 256 * 1024, MESSAGE = 64 * 1024 * 1024, BEFORE = 64 * 1024;
export type LineHello = { mode: 'code' | 'back'; key: string };
export type LineMessage = { type: string; [key: string]: unknown };

const publicBytes = (key: KeyObject) => Buffer.from((key.export({ format: 'jwk' }) as { x: string }).x, 'base64url');
function lineKeys(own: KeyObject, theirs: Buffer, hello: Buffer, answer: Buffer, secret: Buffer): [guest: Buffer, host: Buffer] {
  const shared = diffieHellman({ privateKey: own, publicKey: createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: theirs.toString('base64url') }, format: 'jwk' }) });
  const keys = Buffer.from(hkdfSync('sha256', Buffer.concat([shared, secret]), createHash('sha256').update(hello).update(answer).digest(), 'gods-eye together 1', 64));
  return [keys.subarray(0, 32), keys.subarray(32)];
}

export class SecureLine {
  private held: Buffer[] = []; private size = 0;
  private parts: Buffer[] = []; private partSize = 0;
  private sent = 0; private got = 0;
  private sendKey?: Buffer; private getKey?: Buffer;
  private work: Promise<void> = Promise.resolve();
  private beat?: NodeJS.Timeout; private lastSent = Date.now(); private lastGot = Date.now();
  /** The other side has shown that it knows the secret. */
  known = false;
  closed = false;
  onMessage: (message: LineMessage, body: Buffer) => Promise<void> | void = () => {};
  onClose: (reason: 'closed' | 'wrong') => void = () => {};

  private constructor(readonly socket: Socket, private readonly opening: (bytes: Buffer) => { used: number } | null) {
    socket.setNoDelay(true);
    socket.on('data', bytes => { try { this.take(bytes); } catch { this.end('wrong'); } });
    socket.on('error', () => this.end('closed')); socket.on('close', () => this.end('closed'));
  }
  /** The side that was called. `secretOf`: the secret for this hello, or null to hang up. */
  static answer(socket: Socket, secretOf: (hello: LineHello) => Buffer | null): SecureLine {
    const line: SecureLine = new SecureLine(socket, bytes => {
      if (bytes.length < HELLO) return null;
      const hello = Buffer.from(bytes.subarray(0, HELLO)), mode = hello[MAGIC.length];
      if (!hello.subarray(0, MAGIC.length).equals(MAGIC) || (mode !== 1 && mode !== 2)) throw new Error('not this app');
      const secret = secretOf({ mode: mode === 1 ? 'code' : 'back', key: hello.subarray(MAGIC.length + 1, MAGIC.length + 17).toString('hex') });
      if (!secret) throw new Error('unknown');
      const own = generateKeyPairSync('x25519'), answer = publicBytes(own.publicKey);
      [line.getKey, line.sendKey] = lineKeys(own.privateKey, hello.subarray(HELLO - 32), hello, answer, secret);
      socket.write(answer);
      return { used: HELLO };
    });
    return line;
  }
  /** The side that calls. Its first message shows that it knows the secret. */
  static call(socket: Socket, { mode, key }: LineHello, secret: Buffer): SecureLine {
    const own = generateKeyPairSync('x25519'), hello = Buffer.concat([MAGIC, Buffer.from([mode === 'code' ? 1 : 2]), Buffer.from(key.padEnd(32, '0'), 'hex').subarray(0, 16), publicBytes(own.publicKey)]);
    const line: SecureLine = new SecureLine(socket, bytes => {
      if (bytes.length < 32) return null;
      const answer = Buffer.from(bytes.subarray(0, 32));
      [line.sendKey, line.getKey] = lineKeys(own.privateKey, answer, hello, answer, secret);
      queueMicrotask(() => line.ready());
      return { used: 32 };
    });
    socket.write(hello);
    return line;
  }
  /** The keys are there: the caller may speak. */
  ready: () => void = () => {};

  private take(bytes: Buffer) {
    if (this.closed) return;
    this.lastGot = Date.now(); this.held.push(bytes); this.size += bytes.length;
    if (!this.known && this.size > BEFORE) throw new Error('too much');
    for (;;) {
      if (!this.getKey) { const all = this.all(), done = this.opening(all); if (!done) return; this.rest(all, done.used); continue; }
      if (this.size < 4) return;
      const all = this.held[0].length >= 4 ? this.held[0] : this.all(), length = all.readUInt32BE(0);
      if (length < 17 || length > FRAME + 17) throw new Error('not a frame');
      if (this.size < 4 + length) return;
      const whole = this.all(), frame = whole.subarray(4, 4 + length), opened = createDecipheriv('aes-256-gcm', this.getKey, count(this.got++));
      opened.setAuthTag(frame.subarray(length - 16));
      const plain = Buffer.concat([opened.update(frame.subarray(0, length - 16)), opened.final()]);
      this.rest(whole, 4 + length);
      if (!this.known) { this.known = true; this.beat = setInterval(() => this.pulse(), 5_000); this.beat.unref(); }
      this.parts.push(plain.subarray(1)); this.partSize += plain.length - 1;
      if (this.partSize > MESSAGE) throw new Error('too large');
      if (plain[0] === 1) this.message();
    }
  }
  private all() { if (this.held.length > 1) this.held = [Buffer.concat(this.held, this.size)]; return this.held[0] ?? Buffer.alloc(0); }
  private rest(all: Buffer, used: number) { this.size = all.length - used; this.held = this.size ? [all.subarray(used)] : []; }
  private message() {
    const bytes = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts, this.partSize); this.parts = []; this.partSize = 0;
    const length = bytes.readUInt32BE(0), message = JSON.parse(bytes.subarray(4, 4 + length).toString('utf8')) as LineMessage, body = bytes.subarray(4 + length);
    if (typeof message?.type !== 'string') throw new Error('not a message');
    if (message.type === 'ping') return;
    // One after another: a new start is kept before the steps that follow it.
    this.work = this.work.then(async () => { if (!this.closed) await this.onMessage(message, body); }).catch(error => { console.warn('[together] a message could not be used:', (error as Error).message); this.end('closed'); });
  }
  send(message: LineMessage, body: Buffer = Buffer.alloc(0)) {
    if (this.closed || !this.sendKey) return;
    // Someone who takes nothing in any more is as good as gone.
    if (this.socket.writableLength > MESSAGE * 2) { this.end('closed'); return; }
    const head = Buffer.from(JSON.stringify(message)), length = Buffer.alloc(4); length.writeUInt32BE(head.length);
    const bytes = Buffer.concat([length, head, body]);
    if (bytes.length > MESSAGE) throw new Error('This shared document is too large to send.');
    this.lastSent = Date.now(); this.socket.cork();
    for (let at = 0; at < bytes.length; at += FRAME) {
      const part = bytes.subarray(at, at + FRAME), sealed = createCipheriv('aes-256-gcm', this.sendKey, count(this.sent++));
      const out = Buffer.concat([sealed.update(Buffer.from([at + FRAME >= bytes.length ? 1 : 0])), sealed.update(part), sealed.final(), sealed.getAuthTag()]), size = Buffer.alloc(4); size.writeUInt32BE(out.length);
      this.socket.write(size); this.socket.write(out);
    }
    this.socket.uncork();
  }
  private pulse() { const now = Date.now(); if (now - this.lastGot > 45_000) this.end('closed'); else if (now - this.lastSent > 14_000) this.send({ type: 'ping' }); }
  /** Lets go after what was sent has left. */
  async hangUp() { if (!this.closed) await Promise.race([new Promise<void>(done => this.socket.end(() => done())), new Promise(done => setTimeout(done, 1_000).unref())]); this.end('closed'); }
  end(reason: 'closed' | 'wrong') { if (this.closed) return; this.closed = true; clearInterval(this.beat); this.socket.destroy(); this.held = []; this.parts = []; this.onClose(reason); }
}
const count = (n: number) => { const out = Buffer.alloc(12); out.writeUIntBE(n, 6, 6); return out; };
