/** Resolve the immutable source headers before proposing a Gmail reply for review. */
export interface GmailReplyTarget {
  recipient?: string;
  subject: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
}

function header(message: unknown, name: string): string {
  if (!message || typeof message !== 'object') return '';
  const payload = (message as { payload?: unknown }).payload;
  if (!payload || typeof payload !== 'object') return '';
  const headers = (payload as { headers?: unknown }).headers;
  if (!Array.isArray(headers)) return '';
  const found = headers.find((item: unknown) => item && typeof item === 'object'
    && typeof (item as { name?: unknown }).name === 'string'
    && (item as { name: string }).name.toLowerCase() === name.toLowerCase());
  const value = found && typeof found.value === 'string' ? found.value.trim() : '';
  return value && value.length <= 500 && !/[\r\n\u0000-\u001f]/.test(value) ? value : '';
}

export function gmailReplyTargetFromMessage(message: unknown): GmailReplyTarget {
  const from = header(message, 'From');
  const address = (from.match(/<([^<>]+)>/)?.[1] || from).trim();
  const recipient = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address) ? address : undefined;
  const originalSubject = header(message, 'Subject') || 'Gmail thread';
  const messageId = header(message, 'Message-ID');
  const priorReferences = header(message, 'References');
  const references = [priorReferences, messageId].filter(Boolean).join(' ');
  const rawThreadId = message && typeof message === 'object' ? (message as { threadId?: unknown }).threadId : undefined;
  const threadId = typeof rawThreadId === 'string' && rawThreadId.trim() && rawThreadId.length <= 160
    && !/[\r\n\u0000-\u001f]/.test(rawThreadId) ? rawThreadId.trim() : undefined;
  return {
    ...(recipient ? { recipient } : {}),
    subject: originalSubject.toLowerCase().startsWith('re:') ? originalSubject : `Re: ${originalSubject}`,
    ...(threadId ? { threadId } : {}),
    ...(messageId ? { inReplyTo: messageId } : {}),
    ...(references ? { references } : {}),
  };
}
