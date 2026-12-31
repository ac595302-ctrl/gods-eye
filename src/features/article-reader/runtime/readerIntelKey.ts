import type { GmailReaderIdentity, ReaderIntelKind } from '../../../store/useReaderIntelStore';

/** The key of one article or message. Alone here so that opening the Reader does not bring the research launch with it. */
export function normalizeReaderIntelKey(input: {
  kind: ReaderIntelKind;
  url?: string;
  messageId?: string;
  title?: string;
  source?: string;
  gmailIdentity?: GmailReaderIdentity;
}) {
  const anchor = input.messageId || input.url || `${input.source || 'source'}:${input.title || 'untitled'}`;
  const identity = input.kind === 'gmail' && input.gmailIdentity
    ? `:${input.gmailIdentity.accountId}:${input.gmailIdentity.generation}`
    : '';
  return `${input.kind}${identity}:${String(anchor).trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 280)}`;
}
