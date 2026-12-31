import type { Duplex } from 'node:stream';
import { connect as connectTls } from 'node:tls';
import { envelopeAddresses, headerValue, parseHeaders } from './mailText';

export type SmtpProblem = 'rejected' | 'unavailable' | 'refused';

/** `certainlyNotSent` is the fact that matters: true means a retry cannot send the mail twice, false means nobody knows. */
export class SmtpError extends Error {
  constructor(readonly certainlyNotSent: boolean, readonly problem: SmtpProblem, message: string, readonly reply = '') {
    super(message);
    this.name = 'SmtpError';
  }
}

export type SmtpMessage = { email: string; password: string; raw: Buffer; signal?: AbortSignal; connect?: () => Duplex; stepMs?: number; finalMs?: number };
export type PreparedMail = { recipients: string[]; bytes: Buffer };

const STEP_MS = 15_000;
const FINAL_MS = 60_000;
const MAX_REPLY_BYTES = 64 * 1024;
/** Google accepts 25 MB of mail; this is that in base64, with room for the headers. */
export const MAX_SMTP_BYTES = 36 * 1024 * 1024;

export function connectGmailSmtp(): Duplex {
  return connectTls({ host: 'smtp.gmail.com', port: 465, servername: 'smtp.gmail.com', minVersion: 'TLSv1.2' });
}

const refuse = (message: string) => new SmtpError(true, 'refused', message);

/** The people on the envelope, and the bytes that travel: no Bcc line, CRLF line ends, no line that ends the mail early. */
export function prepareMail(raw: Buffer): PreparedMail {
  if (raw.length > MAX_SMTP_BYTES) throw refuse('This email is larger than Gmail accepts.');
  const text = raw.toString('latin1').replace(/\r\n|\r|\n/g, '\r\n');
  const split = text.indexOf('\r\n\r\n');
  const head = split < 0 ? text.replace(/(?:\r\n)+$/, '') : text.slice(0, split);
  const headers = parseHeaders(Buffer.from(head, 'latin1'));
  const recipients: string[] = [];
  for (const name of ['To', 'Cc', 'Bcc']) {
    for (const { value } of headers.filter(header => header.name.toLowerCase() === name.toLowerCase())) {
      const addresses = envelopeAddresses(value);
      if (!addresses) throw refuse(`The ${name} line has an address that is not valid.`);
      recipients.push(...addresses);
    }
  }
  if (!recipients.length) throw refuse('This email has no recipient.');
  if (!headerValue(headers, 'From')) throw refuse('This email has no sender line.');
  // A header ends where the next line does not start with a blank; folded Bcc lines go with their header.
  const sent = head.replace(/(^|\r\n)bcc[ \t]*:[^\r\n]*(?:\r\n[ \t][^\r\n]*)*/gi, '').replace(/^\r\n/, '');
  const body = (split < 0 ? '' : text.slice(split + 4)).replace(/(?:\r\n)+$/, '');
  return { recipients: [...new Set(recipients)], bytes: Buffer.from(`${sent}\r\n\r\n${body}\r\n`.replace(/^\./gm, '..'), 'latin1') };
}

const EXPLAINED: Record<string, string> = {
  '5.2.3': 'This email is larger than Gmail accepts.',
  '5.4.5': 'The account sent as much mail as Gmail allows for one day.',
  '5.1.1': 'One of the addresses does not exist.',
  '5.7.0': 'Gmail refused the content of this email.',
  '5.7.1': 'Gmail refused this email.',
};

/** Sends one message. Resolves only after the server took it; every other end is an SmtpError. */
export async function sendSmtpMessage(message: SmtpMessage): Promise<{ recipients: string[] }> {
  const { recipients, bytes } = prepareMail(message.raw);
  if (!/^[^\s@<>"]+@[^\s@<>"]+$/.test(message.email)) throw refuse('The sender address is not valid.');
  if (message.signal?.aborted) throw new SmtpError(true, 'unavailable', 'The email was stopped before it was sent.');
  const stepMs = message.stepMs ?? STEP_MS;
  const stream = (message.connect ?? connectGmailSmtp)();

  /** Set just before the closing dot goes out. Before that the server cannot have taken the mail. */
  let ended = false;
  let failure: SmtpError | null = null;
  let buffered = '';
  let lines: string[] = [];
  const replies: Array<{ code: number; lines: string[] }> = [];
  let waiting: (() => void) | null = null;
  const fail = (problem: SmtpProblem, why: string) => {
    failure ??= new SmtpError(!ended, problem, ended ? 'The line to Gmail was lost before it confirmed the email. It may have been sent.' : why);
    waiting?.();
  };
  stream.on('data', (chunk: Buffer) => {
    buffered += chunk.toString('latin1');
    if (buffered.length > MAX_REPLY_BYTES || lines.length > 200) { fail('unavailable', 'Gmail sent an answer that could not be read.'); stream.destroy(); return; }
    for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
      const line = buffered.slice(0, end).replace(/\r$/, '');
      buffered = buffered.slice(end + 1);
      const match = /^(\d{3})([ -]?)(.*)$/.exec(line);
      if (!match) { fail('unavailable', 'Gmail sent an answer that could not be read.'); return; }
      lines.push(match[3]);
      if (match[2] !== '-') { replies.push({ code: Number(match[1]), lines }); lines = []; waiting?.(); }
    }
  });
  stream.on('error', () => fail('unavailable', 'Gmail could not be reached to send this email.'));
  stream.on('end', () => fail('unavailable', 'Gmail closed the line before the email was sent.'));
  stream.on('close', () => fail('unavailable', 'Gmail closed the line before the email was sent.'));
  const onAbort = () => { fail('unavailable', 'The email was stopped before it was sent.'); stream.destroy(); };
  message.signal?.addEventListener('abort', onAbort, { once: true });

  const next = async (ms: number): Promise<{ code: number; lines: string[] }> => {
    const timer = setTimeout(() => { fail('unavailable', 'Gmail did not answer in time, so the email was not sent.'); stream.destroy(); }, ms);
    try {
      while (!replies.length) {
        if (failure) throw failure;
        await new Promise<void>(resolve => { waiting = resolve; });
        waiting = null;
      }
      return replies.shift()!;
    } finally { clearTimeout(timer); }
  };
  const write = (data: string | Buffer) => { if (!failure && !stream.destroyed) stream.write(data); };
  const expect = async (accepted: number, what: string, ms = stepMs) => {
    const reply = await next(ms);
    if (reply.code === accepted || (accepted === 250 && reply.code === 251)) return reply;
    const detail = /^(\d\.\d{1,3}\.\d{1,3})\b/.exec(reply.lines[0] ?? '')?.[1] ?? '';
    const busy = reply.code >= 400 && reply.code < 500;
    // The server's own words stay out of the message: an answer to a sign-in can repeat what was sent.
    throw new SmtpError(true, busy ? 'unavailable' : 'refused',
      EXPLAINED[detail] ?? `Gmail ${busy ? 'could not take' : 'refused'} ${what} (${reply.code}${detail ? ` ${detail}` : ''}).`, `${reply.code}`);
  };

  try {
    await expect(220, 'the connection');
    write('EHLO [127.0.0.1]\r\n');
    const offers = (await expect(250, 'the greeting')).lines.map(line => line.trim().toUpperCase());
    const offered = (name: string) => offers.some(line => line === name || line.startsWith(`${name} `));
    write(`AUTH PLAIN ${Buffer.from(`\0${message.email}\0${message.password}`, 'utf8').toString('base64')}\r\n`);
    const signedIn = await next(stepMs);
    if (signedIn.code !== 235) {
      const busy = signedIn.code >= 400 && signedIn.code < 500;
      throw new SmtpError(true, busy ? 'unavailable' : 'rejected',
        busy ? 'Gmail is not taking mail from this account now.' : 'Google did not accept the address or the app password.', `${signedIn.code}`);
    }
    const foreign = [message.email, ...recipients].some(address => /[^\x20-\x7e]/.test(address));
    if (foreign && !offered('SMTPUTF8')) throw refuse('Gmail cannot send to one of these addresses.');
    const eightBit = /[\x80-\xff]/.test(bytes.toString('latin1'));
    write(`MAIL FROM:<${message.email}>${offered('SIZE') ? ` SIZE=${bytes.length}` : ''}${eightBit && offered('8BITMIME') ? ' BODY=8BITMIME' : ''}${foreign ? ' SMTPUTF8' : ''}\r\n`);
    await expect(250, 'the sender');
    for (const recipient of recipients) {
      write(`RCPT TO:<${recipient}>\r\n`);
      // One refused address stops the whole email, so it never reaches only some of the people.
      await expect(250, 'one of the addresses');
    }
    write('DATA\r\n');
    await expect(354, 'the email');
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { fail('unavailable', 'The email could not be uploaded in time, so it was not sent.'); stream.destroy(); resolve(); }, message.finalMs ?? FINAL_MS);
      const done = () => { clearTimeout(timer); resolve(); };
      waiting = done;
      if (failure || stream.destroyed) done(); else stream.write(bytes, done);
    });
    waiting = null;
    if (failure) throw failure;
    ended = true;
    write('.\r\n');
    await expect(250, 'this email', message.finalMs ?? FINAL_MS);
    write('QUIT\r\n');
    return { recipients };
  } finally {
    message.signal?.removeEventListener('abort', onAbort);
    // After the answer nothing is left to lose; before it, a destroyed line cannot deliver the rest of the mail.
    failure ??= new SmtpError(true, 'unavailable', 'Closed.');
    stream.end();
    setTimeout(() => stream.destroy(), 500).unref?.();
  }
}
