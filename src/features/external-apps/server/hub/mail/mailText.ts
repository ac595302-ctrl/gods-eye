/** Text rules for mail: charsets, transfer encodings, headers, addresses and the short preview line. No network here. */

export type MailHeader = { name: string; value: string };

const ASCII_OR_UNKNOWN = new Set(['', 'ascii', 'us-ascii', 'unknown-8bit', 'x-unknown', 'default', '8bit', 'binary']);

/** Text in the charset the sender named. A wrong or missing name falls back to UTF-8, then to windows-1252, and never throws.
 *  `cut` is for bytes that stop early: half of a character at the end is dropped instead of shown as a broken sign. */
export function decodeCharset(bytes: Uint8Array, charset = '', cut = false): string {
  const attempt = (label: string, fatal: boolean): string | null => {
    try { return new TextDecoder(label, { fatal }).decode(bytes, { stream: cut }); } catch { return null; }
  };
  const name = charset.trim().toLowerCase().replace(/^"|"$/g, '');
  const named = ASCII_OR_UNKNOWN.has(name) ? null : attempt(name, false);
  return named ?? attempt('utf-8', true) ?? attempt('windows-1252', false) ?? Buffer.from(bytes).toString('latin1');
}

function hexValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

export function decodeQuotedPrintable(bytes: Uint8Array, wordMode = false): Buffer {
  const out = Buffer.allocUnsafe(bytes.length);
  let length = 0;
  for (let at = 0; at < bytes.length; at += 1) {
    const code = bytes[at];
    if (code === 95 && wordMode) { out[length++] = 32; continue; }
    if (code !== 61) { out[length++] = code; continue; }
    const high = at + 1 < bytes.length ? hexValue(bytes[at + 1]) : -1;
    const low = at + 2 < bytes.length ? hexValue(bytes[at + 2]) : -1;
    if (high >= 0 && low >= 0) { out[length++] = high * 16 + low; at += 2; continue; }
    // A soft line break: "=" , optional blanks, end of line. The same test drops a half escape at the end of cut bytes.
    let end = at + 1;
    while (end < bytes.length && (bytes[end] === 32 || bytes[end] === 9)) end += 1;
    if (end >= bytes.length) break;
    if (bytes[end] === 13 && bytes[end + 1] === 10) { at = end + 1; continue; }
    if (bytes[end] === 10 || bytes[end] === 13) { at = end; continue; }
    if (high >= 0 && at + 2 >= bytes.length) break;
    out[length++] = code;
  }
  return out.subarray(0, length);
}

export function decodeTransfer(bytes: Buffer, encoding: string): Buffer {
  const name = encoding.trim().toLowerCase();
  if (name === 'base64') return Buffer.from(bytes.toString('latin1'), 'base64');
  if (name === 'quoted-printable') return decodeQuotedPrintable(bytes);
  return bytes;
}

/** RFC 2047 encoded words. Neighbours in one charset are joined as bytes first: senders split a character across two words. */
export function decodeWords(value: string): string {
  if (!value.includes('=?')) return value;
  const word = /=\?([^?\s]{1,60})\?([bBqQ])\?([^?]*)\?=/g;
  let out = '', last = 0;
  let run: { charset: string; bytes: Buffer[] } | null = null;
  const flush = () => { if (run) out += decodeCharset(Buffer.concat(run.bytes), run.charset); run = null; };
  for (let match = word.exec(value); match; match = word.exec(value)) {
    const between = value.slice(last, match.index);
    if (!run || between.trim()) { flush(); out += between; }
    const charset = match[1].split('*')[0].toLowerCase();
    const bytes = match[2].toLowerCase() === 'b' ? Buffer.from(match[3], 'base64') : decodeQuotedPrintable(Buffer.from(match[3], 'latin1'), true);
    if (run && run.charset !== charset) flush();
    run ??= { charset, bytes: [] };
    run.bytes.push(bytes);
    last = word.lastIndex;
  }
  flush();
  return out + value.slice(last);
}

/** The header lines of a message, unfolded, values still as sent (encoded words are decoded by the reader of each header). */
export function parseHeaders(bytes: Buffer): MailHeader[] {
  const headers: MailHeader[] = [];
  const block = bytes.toString('latin1').split(/\r?\n\r?\n/, 1)[0];
  for (const line of block.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':');
    const name = colon > 0 ? line.slice(0, colon).trim() : '';
    if (!/^[!-9;-~]{1,100}$/.test(name)) continue;
    const raw = line.slice(colon + 1).trim();
    headers.push({ name, value: cleanLine(/[\x80-\xff]/.test(raw) ? decodeCharset(Buffer.from(raw, 'latin1')) : raw) });
  }
  return headers;
}

export const cleanLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

export const readableText = (value: string) => cleanLine(decodeWords(value));

export const headerValue = (headers: readonly MailHeader[], name: string): string =>
  headers.find(header => header.name.toLowerCase() === name.toLowerCase())?.value ?? '';

/** Cuts an address list at commas (and group semicolons) that are outside quotes, comments and angle brackets. */
function splitAddresses(value: string): string[] {
  const pieces: string[] = [];
  let quoted = false, angle = false, comment = 0, from = 0;
  for (let at = 0; at < value.length; at += 1) {
    const char = value[at];
    if (char === '\\') { at += 1; continue; }
    // Senders put commas inside encoded words; the word is one piece.
    const word = char === '=' && !quoted ? /^=\?[^?\s]{1,60}\?[bBqQ]\?[^?]*\?=/.exec(value.slice(at, at + 400)) : null;
    if (word) { at += word[0].length - 1; continue; }
    if (char === '"' && !comment) quoted = !quoted;
    else if (quoted) continue;
    else if (char === '(') comment += 1;
    else if (char === ')' && comment) comment -= 1;
    else if (comment) continue;
    else if (char === '<') angle = true;
    else if (char === '>') angle = false;
    else if (char === ':' && !angle) from = at + 1;
    else if ((char === ',' || char === ';') && !angle) { pieces.push(value.slice(from, at)); from = at + 1; }
  }
  pieces.push(value.slice(from));
  return pieces.map(piece => piece.trim()).filter(Boolean);
}

/** One mailbox out of a header, read before any encoded word is decoded, so a sender's name cannot pass for the address. */
export function parseAddress(value: string): { name: string; address: string } {
  let quoted = false, open = -1, close = -1;
  for (let at = 0; at < value.length; at += 1) {
    if (value[at] === '\\') { at += 1; continue; }
    if (value[at] === '"') quoted = !quoted;
    else if (!quoted && value[at] === '<') { open = at; close = -1; }
    else if (!quoted && value[at] === '>' && open >= 0 && close < 0) close = at;
  }
  const unquote = (text: string) => cleanLine(decodeWords(text.replace(/"((?:[^"\\]|\\.)*)"/g, (_, inner: string) => inner.replace(/\\(.)/g, '$1'))))
    .replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (open >= 0 && close > open) return { name: unquote(value.slice(0, open)), address: value.slice(open + 1, close).replace(/\s+/g, '') };
  const comment = /\(([^()]*)\)/.exec(value)?.[1] ?? '';
  const bare = value.replace(/\([^()]*\)/g, ' ').trim();
  return /^[^\s@<>"]+@[^\s@<>"]+$/.test(bare) ? { name: unquote(comment), address: bare } : { name: unquote(value), address: '' };
}

/** Names decoded, addresses untouched; a name keeps its quotes only when it would otherwise split the list. */
export function readableAddresses(value: string): string {
  return splitAddresses(value).map(piece => {
    const { name, address } = parseAddress(piece);
    if (!address) return name;
    if (!name) return address;
    return `${/[",;\\]/.test(name) ? `"${name.replace(/["\\]/g, '\\$&')}"` : name} <${address}>`;
  }).filter(Boolean).join(', ');
}

/** Every address of a To, Cc or Bcc header. `null` when one of them is not an address, so a person is never dropped silently. */
export function envelopeAddresses(value: string): string[] | null {
  const found: string[] = [];
  for (const piece of splitAddresses(value)) {
    const { address } = parseAddress(piece);
    if (!/^[^\s@<>"]+@[^\s@<>"]+$/.test(address) || address.length > 320) return null;
    found.push(address);
  }
  return found;
}

/** A MIME parameter such as a file name, also in the split and percent-encoded form of RFC 2231. */
export function mimeParameter(params: Readonly<Record<string, string>>, name: string): string {
  if (params[name]) return cleanLine(decodeWords(params[name]));
  let charset = '', out: Buffer[] = [];
  const percent = (text: string) => Buffer.from(text.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
  const extended = (text: string) => { const [set, , ...rest] = text.split("'"); if (rest.length) { charset = set; return percent(rest.join("'")); } return percent(text); };
  if (params[`${name}*`]) out = [extended(params[`${name}*`])];
  else for (let index = 0; index < 50; index += 1) {
    const encoded = params[`${name}*${index}*`], plain = params[`${name}*${index}`];
    if (encoded !== undefined) out.push(index ? percent(encoded) : extended(encoded));
    else if (plain !== undefined) out.push(Buffer.from(plain, 'utf8'));
    else break;
  }
  return out.length ? cleanLine(decodeCharset(Buffer.concat(out), charset)) : '';
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '...', copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', bull: '•', middot: '·' };

export function htmlToPlain(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(head|style|script|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<[^>]*(?:>|$)/g, ' ')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? ' ';
      const code = decimal ? Number(decimal) : parseInt(hex!, 16);
      return code > 31 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ' ';
    });
}

/** The preview line: plain, whole words, at most `max` characters. Newsletters pad it with invisible signs; those go. */
export function previewLine(text: string, max = 200): string {
  const line = text
    .replace(/[\u00ad\u034f\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')
    .replace(/[\u200c\u200d]+(?=\s|$)/g, '')
    .replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  if (line.length <= max) return line;
  const space = line.lastIndexOf(' ', max);
  if (space > 0) return line.slice(0, space).trim();
  // One very long word: cut between characters, never inside one.
  return /[\ud800-\udbff]/.test(line[max - 1]) ? line.slice(0, max - 1) : line.slice(0, max);
}

/** At most `max` bytes of UTF-8, cut between characters. */
export function cutUtf8(bytes: Buffer, max: number): Buffer {
  if (bytes.length <= max) return bytes;
  let end = max;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end);
}
