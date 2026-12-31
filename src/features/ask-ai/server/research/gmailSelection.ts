import { z } from 'zod';
import type { GmailSelection } from '../../../../shared/externalResearch';
import type { GmailMessage } from '../../../external-apps/server/connectors/drivers/gmail/gmailReadDriver';
import { ResearchError } from './researchError';
import type { ResearchAttachments } from './attachments';

export const mailboxKeySchema = z.string().regex(/^[0-9a-f]{64}$/);
const id = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
export const gmailSelectionSchema = z.object({
  mailboxKey: mailboxKeySchema, messageId: id, threadId: id, revision: mailboxKeySchema,
  partId: z.string().regex(/^[0-9.]{1,80}$/).optional(),
}).strict();

export interface MailboxReader {
  key(): string | undefined;
  revision(message: GmailMessage): string | undefined;
  read(messageId: string, signal: AbortSignal): Promise<GmailMessage | null>;
  part(messageId: string, partId: string, signal: AbortSignal, key: string): Promise<{ bytes: Buffer; filename: string; mimeType: string }>;
}
export function reviewMailAgain(): never {
  throw new ResearchError('gmail_changed', 'This message or Gmail access changed. Start a new chat and choose the message again.', 409);
}

/** Explicit one-message intent never switches on mailbox search or stages a part as a user upload. */
export async function resolveSelectedMail(ref: GmailSelection, reader: MailboxReader, signal: AbortSignal,
  assertCurrent: () => void, decoder?: ResearchAttachments, otherFiles: string[] = []) {
  const check = () => {
    assertCurrent();
    if (reader.key() !== ref.mailboxKey) reviewMailAgain();
  };
  check();
  const message = await reader.read(ref.messageId, signal);
  check();
  if (!message || message.id !== ref.messageId || message.threadId !== ref.threadId ||
      message.mailboxKey !== ref.mailboxKey || message.readRevision !== ref.revision) reviewMailAgain();
  if (ref.partId) {
    // Mutable drafts can replace bytes at the same MIME index between two reads.
    const parts = message.attachments?.filter(part => part.partId === ref.partId);
    if (!decoder || message.labelIds.includes('DRAFT') || parts?.length !== 1) reviewMailAgain();
    const file = await reader.part(message.id, ref.partId, signal, ref.mailboxKey);
    check();
    const part = parts[0];
    if (file.filename !== part.filename || file.mimeType !== part.mimeType || file.bytes.length !== part.size) reviewMailAgain();
    const attachment = await decoder.decodePrivatePart(file.filename, file.bytes, otherFiles, signal);
    check();
    return { message, attachment, bodyText: file.filename, coverage: 'selected_attachment_only' };
  }
  let bodyText = message.bodyText?.trim();
  const coverage = bodyText ? 'bounded_plain_body' : 'bounded_text_from_html';
  if (!bodyText && message.bodyHtml) {
    const { load } = await import('cheerio');
    check();
    const page = load(message.bodyHtml);
    page('script, style, template, noscript, iframe, object, svg, [hidden], [aria-hidden=true]').remove();
    page('[style]').each((_, element) => {
      if (/display:\s*none|visibility:\s*hidden/i.test(page(element).attr('style') || '')) page(element).remove();
    });
    page('br, p, div, li, tr').after(' ');
    bodyText = page('body').text().replace(/\s+/g, ' ').trim();
  }
  if (!bodyText) throw new ResearchError('gmail_empty', 'No readable message text is available. Choose an attachment or a different message.');
  return { message, bodyText: bodyText.slice(0, 6000), coverage };
}
