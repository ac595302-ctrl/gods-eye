import { hubItemId, linksIn, type HubAppState, type HubItem, type HubMailScope, type HubPerson } from '../../shared/hub';
import { cleanText, HubError, retryDelay, unanswered, wait, type HubConnection, type HubSink } from './hubConnection';
import type { HubStore } from './hubStore';

/** New mail for the inbox: who wrote, the subject and the first words. The message itself stays in Gmail and opens in
 * the Gmail tab. Two ways in, by how the person connected:
 * - an app password: the mailbox tells this computer when something arrives (one open connection, no polling);
 * - Google sign-in: one small list request a minute while the person is at the Mac, every five minutes when away.
 * The person chooses what is read here: newsletters, the rest of the inbox, or only people they picked. */
export type MailNote = { id: string; threadId: string; fromName: string; fromAddress: string; subject: string; snippet: string; at: string; unread: boolean; newsletter: boolean };
export type MailSource = {
  account(): string;
  mailboxKey?: string;
  current?(): boolean;
  recent(limit: number, signal: AbortSignal): Promise<MailNote[]>;
  /** Present when the mailbox reports new mail by itself. Returns its stop function. */
  watch?(listener: (mail: MailNote) => void, state: (state: 'on' | 'connecting' | 'problem', problem?: string, trying?: boolean) => void): () => void;
};

export const mailPerson = (mail: Pick<MailNote, 'fromName' | 'fromAddress'>): HubPerson => ({ id: `gmail:${mail.fromAddress.toLowerCase()}`, name: cleanText(mail.fromName, 100) || mail.fromAddress });
export const mailWanted = (mail: MailNote, scope: HubMailScope, people: ReadonlySet<string>) =>
  (scope.people && people.has(mailPerson(mail).id)) || (mail.newsletter ? scope.newsletters : scope.inbox);

export type GmailInboxDeps = { source: MailSource; store: HubStore; sink: HubSink; away?: () => boolean; everyMs?: number; awayMs?: number; random?: () => number };

export class GmailInbox implements HubConnection {
  readonly app = 'gmail' as const;
  private current: HubAppState = { app: 'gmail', connected: true, status: 'connecting' };
  private abort = new AbortController();
  private stopWatch: (() => void) | null = null;
  private stopped = true;
  constructor(private readonly deps: GmailInboxDeps) {}
  state() { return { ...this.current }; }
  private report(change: Partial<HubAppState>) {
    if (this.stopped || this.deps.source.current?.() === false) return;
    const next = { ...this.current, ...change };
    if (change.status && change.status !== 'problem') delete next.problem;
    if (change.status && !change.trying) delete next.trying;
    const same = next.status === this.current.status && next.problem === this.current.problem && next.account === this.current.account;
    this.current = next;
    if (!same) this.deps.sink.state(this.state());
  }
  start() {
    if (!this.stopped) return;
    this.stopped = false; this.abort = new AbortController();
    const { signal } = this.abort;
    if (this.deps.source.watch) {
      this.stopWatch = this.deps.source.watch(mail => this.take(mail, true), (status, problem, trying) => this.report({ status, account: this.deps.source.account(), ...(problem ? { problem } : {}), ...(trying ? { trying } : {}) }));
      void this.read(signal).catch(() => undefined);
    } else void this.poll(signal);
  }
  stop() { this.stopped = true; this.abort.abort(); this.stopWatch?.(); this.stopWatch = null; this.current = { ...this.current, status: 'off' }; }

  private take(mail: MailNote, announce: boolean) {
    if (this.stopped || this.deps.source.current?.() === false) return;
    const { mail: scope, people } = this.deps.store.settings();
    if (!mail.unread || !mailWanted(mail, scope, new Set(people.map(person => person.id)))) return;
    const item: HubItem = { id: hubItemId('gmail', 'mail', mail.id), app: 'gmail', kind: 'mail', place: { id: mail.threadId || mail.id, name: mail.newsletter ? 'Newsletters' : 'Inbox' }, from: mailPerson(mail), title: cleanText(mail.subject, 300) || 'No subject',
      ...(this.deps.source.mailboxKey ? { mailSource: { messageId: mail.id, mailboxKey: this.deps.source.mailboxKey } } : {}),
      text: cleanText(mail.snippet, 600), at: mail.at, links: linksIn(mail.snippet), read: false, canReply: !mail.newsletter, ...(mail.newsletter ? { newsletter: true } : {}) };
    // The first read after a start fills the inbox without a sound.
    this.deps.sink.item(item, !announce);
  }
  /** The newest mail. What was read elsewhere is marked read here too. */
  private async read(signal: AbortSignal) {
    if (this.deps.source.current?.() === false) return;
    const first = !this.deps.store.seen('gmail');
    const mails = await this.deps.source.recent(25, signal);
    if (signal.aborted || this.deps.source.current?.() === false) return;
    const known = this.deps.store.seen('gmail');
    for (const mail of [...mails].reverse()) this.take(mail, !first && mail.at > known);
    const opened = new Set(mails.filter(mail => !mail.unread).map(mail => hubItemId('gmail', 'mail', mail.id)));
    if (opened.size) this.deps.sink.read(item => opened.has(item.id));
    const newest = mails.reduce((latest, mail) => mail.at > latest ? mail.at : latest, known);
    if (newest) this.deps.store.setSeen('gmail', newest);
    this.report({ status: 'on', account: this.deps.source.account() });
  }
  private async poll(signal: AbortSignal) {
    let failures = 0;
    while (!signal.aborted) {
      try { await this.read(signal); failures = 0; await wait(this.deps.away?.() ? this.deps.awayMs ?? 300_000 : this.deps.everyMs ?? 60_000, signal); }
      catch (error) {
        if (signal.aborted) return;
        const signIn = (error as { status?: number })?.status === 401;
        if (signIn || failures >= 2) this.report(signIn ? { status: 'problem', problem: 'Gmail ended the sign-in. Connect Gmail again.' } : unanswered('Gmail', 'mail'));
        await wait(signIn ? 600_000 : retryDelay(failures++ + 3, this.deps.random), signal);
      }
    }
  }
  async groups() { return []; }
  async messages(): Promise<never> { throw new HubError('Mail opens in the Gmail tab.', 400); }
  async send(): Promise<never> { throw new HubError('Answer mail in the Gmail tab.', 400); }
}
