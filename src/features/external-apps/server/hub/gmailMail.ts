import { oauthTokenStore, type StoredOAuthToken } from '../oauth/oauthTokenStore';
import type { MailNote, MailSource } from './gmailInbox';
import { HubError } from './hubConnection';
import { createGmailMailbox, type GmailMailbox } from './mail/gmailMailbox';

/** One way to Gmail for the whole app, whichever way the person connected it. With a password made only for this app the
 * request is answered from the mailbox (IMAP, and SMTP to send) in the same form as Google's web service, so the Gmail
 * tab, agents and research work the same. With Google sign-in it goes to Google as before. The app password is never
 * sent over the web: `gmailFetch` is the only door, and it picks the way by how the stored sign-in was made. */
export const APP_PASSWORD = 'app-password';
const SCOPES = ['https://mail.google.com/', 'gmail.readonly', 'gmail.modify', 'gmail.compose', 'gmail.send', 'gmail.labels'].map(scope => scope.startsWith('http') ? scope : `https://www.googleapis.com/auth/${scope}`).join(' ');
export const isAppPassword = (token?: Pick<StoredOAuthToken, 'tokenType'> | null) => token?.tokenType === APP_PASSWORD;

let open: { key: string; mailbox: GmailMailbox } | null = null;
export function currentMailbox(): GmailMailbox | null {
  const token = oauthTokenStore.read().gmail;
  if (!token || !isAppPassword(token) || !token.accountEmail) return null;
  const key = `${token.connectedAt}:${token.accountEmail}`;
  if (open?.key !== key) { open?.mailbox.close(); open = { key, mailbox: createGmailMailbox({ account: () => { const now = oauthTokenStore.read().gmail; return now && isAppPassword(now) && now.connectedAt === token.connectedAt && now.accountEmail === token.accountEmail ? { email: token.accountEmail!, password: token.accessToken } : null; } }) }; }
  return open.mailbox;
}
export function closeMailbox() { open?.mailbox.close(); open = null; }

const isGmail = (input: Parameters<typeof fetch>[0]) => { try { return new URL(input instanceof Request ? input.url : String(input)).hostname === 'gmail.googleapis.com'; } catch { return false; } };
export const gmailFetch: typeof fetch = (input, init) => {
  const mailbox = isGmail(input) ? currentMailbox() : null;
  return mailbox ? mailbox.fetch(input, init) : fetch(input, init);
};

/** Checks the 16 letters with Google first; only a password that works is saved. */
export async function connectAppPassword(address: string, password: string, current: () => boolean = () => true): Promise<{ account: string }> {
  const letters = password.replace(/\s/g, '');
  if (!/^[a-z]{16}$/i.test(letters)) throw new HubError('Google’s password has 16 letters. Copy it again, with or without the spaces.', 400);
  const trial = createGmailMailbox({ account: () => ({ email: address, password: letters }) });
  try { await trial.check(); }
  catch (error) {
    const status = (error as { status?: number })?.status;
    throw new HubError(status === 401 ? 'Google did not accept this address and password. Check that the 16 letters belong to this address.' : 'Google’s mail server did not answer. Try again in a moment.', status === 401 ? 401 : 502);
  } finally { trial.close(); }
  if (!current()) throw new HubError('A newer connection choice replaced this request.', 409);
  closeMailbox();
  oauthTokenStore.saveNewConnection('gmail', { accessToken: letters, tokenType: APP_PASSWORD, scope: SCOPES, connectedAt: Date.now(), accountEmail: address });
  return { account: address };
}

/** The mailbox itself as the inbox's source: it reports new mail over one open connection. */
export function mailboxMail(mailbox: GmailMailbox, account: () => string): MailSource {
  return {
    account,
    recent: limit => mailbox.recent(limit),
    watch: (listener, state) => mailbox.watch(listener, ({ status, problem }) => state(status, problem === 'rejected' ? 'Google no longer accepts this password. Connect Gmail again.' : problem === 'not_connected' ? 'Gmail is not connected.' : problem ? 'Gmail does not answer. New mail appears when it does.' : undefined, problem === 'unavailable')),
  };
}

type GmailList = { messages?: Array<{ id: string; threadId?: string }> };
type GmailDetail = { id: string; threadId?: string; snippet?: string; internalDate?: string; labelIds?: string[]; payload?: { headers?: Array<{ name: string; value: string }> } };
const NEWSLETTER_LABELS = new Set(['CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS']);
const person = (from: string) => { const found = /^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/.exec(from); return found ? { fromName: found[1].trim() || found[2], fromAddress: found[2].trim() } : { fromName: from.trim(), fromAddress: from.trim() }; };

/** New unread mail through Google sign-in: one list request, then one small request for each mail not seen before. */
export function googleSignInMail(deps: { account(): string; token(): Promise<string>; current?(): boolean; fetch?: typeof fetch }): MailSource {
  const known = new Map<string, MailNote>();
  const ask = async <T>(path: string, signal: AbortSignal): Promise<T> => {
    if (deps.current?.() === false) throw new HubError('The Gmail connection changed.', 409);
    const token = await deps.token();
    if (signal.aborted || deps.current?.() === false) throw new HubError('The Gmail connection changed.', 409);
    const response = await (deps.fetch || fetch)(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { headers: { Authorization: `Bearer ${token}` }, signal });
    if (signal.aborted || deps.current?.() === false) throw new HubError('The Gmail connection changed.', 409);
    if (!response.ok) throw Object.assign(new Error('Gmail did not answer.'), { status: response.status });
    const answer = await response.json() as T;
    if (signal.aborted || deps.current?.() === false) throw new HubError('The Gmail connection changed.', 409);
    return answer;
  };
  return {
    account: deps.account,
    async recent(limit, signal) {
      const list = (await ask<GmailList>(`messages?maxResults=${limit}&q=${encodeURIComponent('in:inbox is:unread newer_than:14d')}`, signal)).messages || [];
      const now = new Set(list.map(message => message.id));
      for (const { id } of list) {
        if (known.has(id)) continue;
        const mail = await ask<GmailDetail>(`messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Id`, signal);
        const header = (name: string) => mail.payload?.headers?.find(entry => entry.name.toLowerCase() === name)?.value || '';
        known.set(id, { id, threadId: mail.threadId || id, ...person(header('from')), subject: header('subject'), snippet: mail.snippet || '', at: new Date(Number(mail.internalDate) || Date.now()).toISOString(), unread: true,
          newsletter: Boolean(header('list-unsubscribe') || header('list-id')) || (mail.labelIds || []).some(label => NEWSLETTER_LABELS.has(label)) });
      }
      // Mail that left the unread list was read or archived somewhere else.
      const mails = [...known.values()].map(mail => now.has(mail.id) ? mail : { ...mail, unread: false });
      for (const mail of mails) if (!mail.unread) known.delete(mail.id);
      return mails;
    },
  };
}
