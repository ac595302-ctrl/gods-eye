import { imapText, type FetchedMessage, type MimePart } from './imapClient';
import { cleanLine, cutUtf8, decodeCharset, decodeTransfer, htmlToPlain, mimeParameter, parseAddress, previewLine, readableAddresses, readableText, type MailHeader } from './mailText';

/** Gmail's REST shape of one MIME part. */
export type GmailPart = {
  partId: string; mimeType: string; filename: string; headers: MailHeader[];
  body: { size: number; data?: string; attachmentId?: string }; parts?: GmailPart[];
};

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_BYTES = 400 * 1024;
/** Text of all parts together. The app's reader refuses an answer above 2 MB, and base64 adds a third. */
const MAX_ALL_TEXT_BYTES = 1_300_000;
/** The app's reader refuses messages nested deeper than 8 or with more than 100 parts. */
const MAX_DEPTH = 8, MAX_PARTS = 90, MAX_INLINE_PARTS = 30, MAX_MEASURED = 20;
const WHOLE_READ_BYTES = 256 * 1024;
const EDGE = 200;

export function partFilename(part: MimePart): string {
  const name = mimeParameter(part.dispositionParams, 'filename') || mimeParameter(part.params, 'name') || (part.type === 'message/rfc822' ? 'message.eml' : '');
  if (name.length <= 180) return name;
  const dot = name.lastIndexOf('.');
  const ending = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
  return `${name.slice(0, 180 - ending.length)}${ending}`;
}

const isInlineText = (part: MimePart) => !part.children.length && part.type.startsWith('text/') && part.disposition !== 'attachment' && !partFilename(part);

function leaves(part: MimePart, found: MimePart[] = [], depth = 0): MimePart[] {
  if (depth > MAX_DEPTH || found.length >= MAX_PARTS) return found;
  if (!part.children.length) { if (!part.type.startsWith('multipart/')) found.push(part); }
  else for (const child of part.children) leaves(child, found, depth + 1);
  return found;
}

/** The text a preview is made from: the first plain part or, when `type` says so, the first HTML part. */
export const textPart = (structure: MimePart, type: 'text/plain' | 'text/html') => leaves(structure).find(part => isInlineText(part) && part.type === type && part.octets > 0);

export const findPart = (structure: MimePart, section: string) => leaves(structure).find(part => part.section === section);

export const attachmentIdOf = (part: MimePart) => `part-${part.section.replace(/\./g, '_')}`;
export const sectionOf = (attachmentId: string) => /^part-(\d{1,4}(?:_\d{1,4}){0,20})$/.exec(attachmentId)?.[1].replace(/_/g, '.') ?? '';

const encodedLimit = (part: MimePart) => part.encoding === 'base64' ? Math.ceil(MAX_TEXT_BYTES * 1.4) : part.encoding === 'quoted-printable' ? MAX_TEXT_BYTES * 2 : MAX_TEXT_BYTES;

/** What to ask the server for, beside the headers: the text parts, and a look at both ends of each file to learn its exact size. */
export function payloadItems(structure: MimePart): string[] {
  const parts = leaves(structure);
  const texts = parts.filter(isInlineText).slice(0, MAX_INLINE_PARTS).map(part => `BODY.PEEK[${part.section}]<0.${encodedLimit(part)}>`);
  const edges = parts.filter(part => !isInlineText(part) && part.octets > 0).slice(0, MAX_MEASURED).flatMap(part => {
    const whole = part.encoding === 'base64' ? part.octets <= EDGE * 2 : part.encoding === 'quoted-printable' && part.octets <= WHOLE_READ_BYTES;
    if (whole) return [`BODY.PEEK[${part.section}]<0.${part.octets + 64}>`];
    return part.encoding === 'base64' ? [`BODY.PEEK[${part.section}]<0.${EDGE}>`, `BODY.PEEK[${part.section}]<${part.octets - EDGE}.${EDGE + 64}>`] : [];
  });
  return [...texts, ...edges];
}

const section = (row: FetchedMessage, part: MimePart, from = 0) => {
  const value = row.get(`BODY[${part.section}]<${from}>`) ?? (from ? undefined : row.get(`BODY[${part.section}]`));
  return Buffer.isBuffer(value) ? value : typeof value === 'string' ? Buffer.from(value, 'latin1') : null;
};

/** The size of a file once decoded. The REST answer must state it to the byte before the file itself is read, and IMAP only
 *  knows the encoded size. Base64 has equal lines, so both ends of it give the exact number; `exact: false` means they did not. */
export function measuredSize(part: MimePart, row: FetchedMessage): { size: number; exact: boolean } {
  if (part.encoding !== 'base64' && part.encoding !== 'quoted-printable') return { size: part.octets, exact: true };
  const estimate = part.encoding === 'base64' ? Math.floor(part.octets * 0.75 * (76 / 78)) : part.octets;
  const head = section(row, part);
  if (!head) return { size: estimate, exact: part.octets === 0 };
  if (head.length <= part.octets && (part.encoding === 'quoted-printable' ? part.octets <= WHOLE_READ_BYTES : part.octets <= EDGE * 2)) {
    return { size: decodeTransfer(head, part.encoding).length, exact: head.length === part.octets };
  }
  const tail = section(row, part, part.octets - EDGE)?.toString('latin1') ?? '';
  const line = /^([A-Za-z0-9+/]+)(\r?\n)/.exec(head.toString('latin1'));
  const trimmed = tail.replace(/\s+$/, '');
  if (!line || tail.length !== EDGE || !/^[A-Za-z0-9+/\r\n]*={0,2}$/.test(trimmed)) return { size: estimate, exact: false };
  const step = line[0].length, length = part.octets - (tail.length - trimmed.length);
  const full = Math.floor(length / step), last = length - full * step;
  const seen = trimmed.split(/\r?\n/);
  const regular = last > 0 && last <= line[1].length && (seen.length < 2 || seen[seen.length - 1].length === last)
    && seen.slice(1, -1).every(entry => entry.length === line[1].length);
  const letters = full * line[1].length + last - (/=*$/.exec(trimmed)?.[0].length ?? 0);
  return { size: Math.floor(letters * 3 / 4), exact: regular };
}

/** Files whose size the two ends did not settle and that are small enough to read once for it. */
export function unmeasuredParts(structure: MimePart, row: FetchedMessage): MimePart[] {
  let left = 4 * 1024 * 1024;
  return leaves(structure).filter(part => !isInlineText(part)).slice(0, MAX_MEASURED)
    .filter(part => part.octets <= 2 * 1024 * 1024 && !measuredSize(part, row).exact && (left -= part.octets) >= 0);
}

/** One header as the REST API gives it: decoded, on one line. Names that pass for an address were read apart before decoding. */
export function readableHeader(header: MailHeader): MailHeader {
  const name = header.name.toLowerCase();
  if (['from', 'to', 'cc', 'bcc', 'reply-to', 'sender'].includes(name)) {
    const value = readableAddresses(header.value);
    return { name: header.name, value: name === 'from' && value.length > 480 ? parseAddress(header.value).address || previewLine(value, 480) : value };
  }
  const value = readableText(header.value);
  // The app's reader refuses a whole page for one subject above 500 characters.
  return { name: header.name, value: name === 'subject' && value.length > 480 ? previewLine(value, 480) : value };
}

const ESSENTIAL = new Set(['from', 'to', 'cc', 'bcc', 'reply-to', 'sender', 'subject', 'date', 'message-id', 'references', 'in-reply-to', 'list-unsubscribe', 'list-unsubscribe-post',
  'list-id', 'mime-version', 'content-type', 'content-transfer-encoding', 'delivered-to', 'return-path']);

/** At most 100 headers (the reader refuses more); the ones the app uses are kept first, in their own order. */
export function boundedHeaders(headers: readonly MailHeader[]): MailHeader[] {
  const kept = new Set<MailHeader>();
  let size = 0;
  for (const pass of [true, false]) for (const header of headers) {
    if (kept.size >= 100 || ESSENTIAL.has(header.name.toLowerCase()) !== pass) continue;
    if (!pass && (size += header.value.length) > 120_000) break;
    kept.add(header);
  }
  return headers.filter(header => kept.has(header)).map(readableHeader).map(header => ({ name: header.name, value: header.value.slice(0, 8_000) }));
}

function partHeaders(part: MimePart, filename: string): MailHeader[] {
  const charset = part.params.charset ? `; charset="${cleanLine(part.params.charset).replace(/"/g, '')}"` : '';
  const named = filename ? `="${filename.replace(/["\\]/g, '_')}"` : '';
  return [
    { name: 'Content-Type', value: `${part.type}${charset}${named && `; name${named}`}` },
    ...(part.encoding ? [{ name: 'Content-Transfer-Encoding', value: part.encoding }] : []),
    ...(part.disposition ? [{ name: 'Content-Disposition', value: `${part.disposition}${named && `; filename${named}`}` }] : []),
    // Text with a Content-ID is still text; the reader takes every part with this header for an inline picture.
    ...(part.id && !isInlineText(part) ? [{ name: 'Content-ID', value: cleanLine(part.id) }] : []),
  ];
}

/** The whole payload tree from the outline and the fetched bytes. `sizes` holds file sizes known to the byte from a real read. */
export function buildPayload(structure: MimePart, headers: readonly MailHeader[], row: FetchedMessage, sizes: (part: MimePart) => number | undefined): { payload: GmailPart; snippet: string } {
  let textLeft = MAX_ALL_TEXT_BYTES, count = 0, plain = '', html = '';
  const build = (part: MimePart, partId: string, depth: number): GmailPart => {
    count += 1;
    const filename = part.children.length ? '' : partFilename(part);
    const made: GmailPart = { partId, mimeType: part.type, filename, headers: depth ? partHeaders(part, filename) : boundedHeaders(headers), body: { size: 0 } };
    if (part.type.startsWith('multipart/')) {
      if (depth < MAX_DEPTH) {
        made.parts = [];
        for (let index = 0; index < part.children.length && count < MAX_PARTS; index += 1) made.parts.push(build(part.children[index], partId ? `${partId}.${index}` : `${index}`, depth + 1));
      }
      return made;
    }
    const bytes = isInlineText(part) ? section(row, part) : null;
    if (bytes) {
      const text = decodeCharset(decodeTransfer(bytes, part.encoding), part.params.charset, part.octets > bytes.length);
      const data = cutUtf8(Buffer.from(text, 'utf8'), MAX_TEXT_BYTES);
      if (data.length <= textLeft) {
        textLeft -= data.length;
        if (part.type === 'text/plain') plain ||= text.slice(0, 4_000); else if (part.type === 'text/html') html ||= text.slice(0, 40_000);
        made.body = { size: data.length, ...(data.length ? { data: data.toString('base64url') } : {}) };
        return made;
      }
    }
    made.body = { size: sizes(part) ?? measuredSize(part, row).size, attachmentId: attachmentIdOf(part) };
    return made;
  };
  const payload = build(structure, '', 0);
  return { payload, snippet: previewLine(plain) || previewLine(htmlToPlain(html)) };
}

/** The decoded bytes of one part, as fetched whole. */
export function decodedPart(part: MimePart, row: FetchedMessage): Buffer | null {
  const bytes = section(row, part);
  return bytes && decodeTransfer(bytes, part.encoding);
}

/** The preview line from the first bytes of a text part. */
export function previewFrom(part: MimePart, row: FetchedMessage): string {
  const bytes = section(row, part);
  if (!bytes) return '';
  const text = decodeCharset(decodeTransfer(bytes, part.encoding), part.params.charset, true);
  return previewLine(part.type === 'text/html' ? htmlToPlain(text) : text);
}

export const headerBytes = (row: FetchedMessage): Buffer => {
  for (const [key, value] of row) if (key.startsWith('BODY[HEADER')) return Buffer.isBuffer(value) ? value : Buffer.from(imapText(value), 'latin1');
  return Buffer.alloc(0);
};
