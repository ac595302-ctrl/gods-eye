import crypto from 'node:crypto';

export interface GmailMimeAttachment {
  filename: string;
  contentType?: string;
  data: string;
}

export interface GmailMimeInput {
  to: string[];
  cc?: string[];
  bcc?: string[];
  from?: string;
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: GmailMimeAttachment[];
  headers?: Record<string, string>;
}

export function sanitizeMimeParam(value: string) {
  return String(value || 'attachment').replace(/[\r\n"]/g, '').trim().slice(0, 180) || 'attachment';
}

export function normalizeAttachmentData(value: string) {
  const raw = String(value || '').trim();
  const commaIndex = raw.indexOf(',');
  const base64 = raw.startsWith('data:') && commaIndex >= 0 ? raw.slice(commaIndex + 1) : raw;
  return base64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
}

function encodeMailSubject(value: string) {
  const subject = String(value || "God's Eye Mission Alert").replace(/\r?\n/g, ' ').trim();
  return /^[\x00-\x7F]*$/.test(subject)
    ? subject
    : `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
}

function htmlToText(value: string) {
  return String(value || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function wrapBase64(value: string) {
  return value.match(/.{1,76}/g)?.join('\r\n') || '';
}

function encodeMailBody(value: string) {
  return wrapBase64(Buffer.from(value, 'utf8').toString('base64'));
}

function sanitizeMailHeaderValue(value: unknown, fallback = '') {
  return String(value || fallback).replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 500);
}

function sanitizeCustomMailHeaders(input: Record<string, unknown> | undefined) {
  const reserved = new Set([
    'from', 'to', 'cc', 'bcc', 'reply-to', 'subject', 'date', 'mime-version',
    'content-type', 'content-transfer-encoding',
  ]);
  return Object.entries(input || {})
    .map(([name, value]) => ({ name: String(name || '').trim(), value: sanitizeMailHeaderValue(value) }))
    .filter(({ name, value }) => /^[A-Za-z0-9-]{2,80}$/.test(name) && Boolean(value) && !reserved.has(name.toLowerCase()))
    .slice(0, 16)
    .map(({ name, value }) => `${name}: ${value}`);
}

function escapeMailHtml(value: unknown) {
  return String(value || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function plainTextToMailHtml(value: string) {
  const paragraphs = String(value || '').replace(/\r\n/g, '\n').split(/\n{2,}/)
    .map((paragraph) => paragraph.trim()).filter(Boolean);
  if (!paragraphs.length) return '<p></p>';
  return paragraphs.map((paragraph) => `<p>${escapeMailHtml(paragraph).replace(/\n/g, '<br>')}</p>`).join('\n');
}

function normalizeMailText(input: { text?: string; html?: string }) {
  const text = String(input.text || '').trim();
  return text || htmlToText(String(input.html || '')).trim();
}

function normalizeMailHtml(input: { html?: string; text?: string }) {
  const html = String(input.html || '').trim();
  return html || plainTextToMailHtml(String(input.text || ''));
}

function buildAlternativeMimePart(boundary: string, text: string, html: string) {
  return [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '', encodeMailBody(text || htmlToText(html) || ' '), '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '', encodeMailBody(html || plainTextToMailHtml(text) || '<p></p>'), '',
    `--${boundary}--`,
  ].join('\r\n');
}

/** Shared MIME serializer for legacy callers and the approval-governed connector driver. */
export function buildGmailMime(input: GmailMimeInput) {
  const alternativeBoundary = `gods-eye-alt-${crypto.randomBytes(12).toString('hex')}`;
  const mixedBoundary = `gods-eye-mixed-${crypto.randomBytes(12).toString('hex')}`;
  const attachments = (input.attachments || []).filter((item) => item?.filename && item?.data);
  const textBody = normalizeMailText(input) || ' ';
  const htmlBody = normalizeMailHtml({ html: input.html, text: textBody });
  const from = sanitizeMailHeaderValue(input.from);
  const replyTo = sanitizeMailHeaderValue(input.replyTo || input.from);
  const headers = [
    ...(from ? [`From: ${from}`] : []),
    `To: ${input.to.map((item) => sanitizeMailHeaderValue(item)).filter(Boolean).join(', ')}`,
    ...(input.cc?.length ? [`Cc: ${input.cc.map((item) => sanitizeMailHeaderValue(item)).filter(Boolean).join(', ')}`] : []),
    ...(input.bcc?.length ? [`Bcc: ${input.bcc.map((item) => sanitizeMailHeaderValue(item)).filter(Boolean).join(', ')}`] : []),
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${encodeMailSubject(input.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    ...sanitizeCustomMailHeaders(input.headers),
    'MIME-Version: 1.0',
    `Content-Type: ${attachments.length ? 'multipart/mixed' : 'multipart/alternative'}; boundary="${attachments.length ? mixedBoundary : alternativeBoundary}"`,
  ];
  const inReplyTo = sanitizeMailHeaderValue(input.inReplyTo);
  const references = sanitizeMailHeaderValue(input.references);
  if (inReplyTo) headers.push(`In-Reply-To: ${inReplyTo}`);
  if (references) headers.push(`References: ${references}`);
  const alternativePart = buildAlternativeMimePart(alternativeBoundary, textBody, htmlBody);
  if (!attachments.length) return [...headers, '', alternativePart, ''].join('\r\n');
  return [
    ...headers, '',
    `--${mixedBoundary}`,
    `Content-Type: multipart/alternative; boundary="${alternativeBoundary}"`,
    '', alternativePart,
    ...attachments.flatMap((item) => {
      const filename = sanitizeMimeParam(item.filename);
      const contentType = sanitizeMimeParam(item.contentType || 'application/octet-stream');
      return [
        '', `--${mixedBoundary}`,
        `Content-Type: ${contentType}; name="${filename}"`,
        'Content-Transfer-Encoding: base64',
        `Content-Disposition: attachment; filename="${filename}"`,
        '', wrapBase64(normalizeAttachmentData(item.data)),
      ];
    }),
    '', `--${mixedBoundary}--`, '',
  ].join('\r\n');
}
