import { hubItemId, hubOutgoingText, hubTooLong, linksIn, NO_ROUTE, type HubAppState, type HubGroup, type HubItem, type HubMessage, type HubPerson } from '../../shared/hub';
import { cleanText, httpsUrl, HubError, retryDelay, unanswered, wait, type HubConnection, type HubSend, type HubSink } from './hubConnection';
import type { HubStore } from './hubStore';

/** Bluesky for the inbox: replies, mentions and quotes, and the person's direct messages when their app password allows
 * them. One pair of small reads a minute while the person is at the Mac, every five minutes when away. */
type Json = Record<string, any>;
export type BlueskyCaller = {
  handle(): string | null;
  /** One signed-in call to the person's own server. `chat` sends it on to Bluesky's message service. */
  call(kind: 'get' | 'post', method: string, input: Record<string, unknown>, options?: { chat?: boolean; signal?: AbortSignal }): Promise<unknown>;
};
export type BlueskyDeps = { account: BlueskyCaller; store: HubStore; sink: HubSink; away?: () => boolean; everyMs?: number; awayMs?: number; random?: () => number };

const person = (profile: Json | undefined): HubPerson => {
  const avatarUrl = httpsUrl(profile?.avatar);
  return { id: `bluesky:${profile?.did || ''}`, name: cleanText(profile?.displayName, 100) || cleanText(profile?.handle, 100) || 'Someone', ...(avatarUrl ? { avatarUrl } : {}) };
};
const postUrl = (uri: string, handle: string) => { const key = uri.split('/').pop(); return key && handle ? `https://bsky.app/profile/${encodeURIComponent(handle)}/post/${encodeURIComponent(key)}` : undefined; };
const REASON: Record<string, string> = { reply: 'replied to you', mention: 'named you', quote: 'quoted you' };

export class BlueskyInbox implements HubConnection {
  readonly app = 'bluesky' as const;
  private current: HubAppState = { app: 'bluesky', connected: true, status: 'connecting' };
  private abort = new AbortController();
  private stopped = true;
  private chat = true;
  private did = '';
  constructor(private readonly deps: BlueskyDeps) {}
  state() { return { ...this.current }; }
  private report(change: Partial<HubAppState>) {
    const next = { ...this.current, ...change };
    if (change.status && change.status !== 'problem') delete next.problem;
    if (change.status && !change.trying) delete next.trying;
    const same = next.status === this.current.status && next.problem === this.current.problem;
    this.current = next;
    if (!same) this.deps.sink.state(this.state());
  }
  start() { if (!this.stopped) return; this.stopped = false; this.abort = new AbortController(); void this.poll(this.abort.signal); }
  stop() { this.stopped = true; this.abort.abort(); this.current = { ...this.current, status: 'off' }; }

  private async poll(signal: AbortSignal) {
    let failures = 0;
    while (!signal.aborted) {
      try {
        await this.read(signal);
        if (signal.aborted) return;
        failures = 0;
        this.report({ status: 'on', account: `@${this.deps.account.handle() || ''}` });
        await wait(this.deps.away?.() ? this.deps.awayMs ?? 300_000 : this.deps.everyMs ?? 60_000, signal);
      } catch (error) {
        if (signal.aborted) return;
        const rejected = ['rejected', 'not_connected'].includes(String((error as { problem?: string }).problem));
        if (rejected || failures >= 2) this.report(rejected ? { status: 'problem', problem: 'Bluesky did not accept the app password. Connect Bluesky again.' } : unanswered('Bluesky'));
        await wait(rejected ? 900_000 : retryDelay(failures++ + 3, this.deps.random), signal);
      }
    }
  }
  private async read(signal: AbortSignal) {
    const seen = this.deps.store.seen('bluesky'), first = !seen;
    const answer = await this.deps.account.call('get', 'app.bsky.notification.listNotifications', { limit: 40, reasons: ['reply', 'mention', 'quote'] }, { signal }) as Json;
    if (signal.aborted) return;
    const notes = (Array.isArray(answer?.notifications) ? answer.notifications as Json[] : []).filter(note => note.reason in REASON && typeof note.indexedAt === 'string');
    let newest = seen;
    for (const note of [...notes].reverse()) {
      if (note.indexedAt > newest) newest = note.indexedAt;
      if (note.isRead && first) continue;
      const text = cleanText(note.record?.text, 2000), from = person(note.author);
      const url = postUrl(String(note.uri), String(note.author?.handle || ''));
      const item: HubItem = { id: hubItemId('bluesky', 'posts', String(note.uri)), app: 'bluesky', kind: 'mention', place: { id: String(note.uri), name: REASON[note.reason] }, from, text: text || 'Sent a post', at: new Date(note.indexedAt).toISOString(), links: linksIn(text), read: note.isRead === true, canReply: true, ...(url ? { url } : {}) };
      if (item.read) continue;
      this.deps.sink.item(item, first || note.indexedAt <= seen);
    }
    if (newest) this.deps.store.setSeen('bluesky', newest);
    if (!this.chat) return;
    try {
      const list = await this.deps.account.call('get', 'chat.bsky.convo.listConvos', { limit: 30 }, { chat: true, signal }) as Json;
      if (signal.aborted) return;
      for (const convo of Array.isArray(list?.convos) ? list.convos as Json[] : []) {
        const last = convo.lastMessage as Json | undefined;
        if (!last?.id || !Number(convo.unreadCount) || convo.muted) continue;
        const other = ((convo.members || []) as Json[]).find(member => member.did === last.sender?.did);
        const mine = !other || other.handle === this.deps.account.handle();
        if (mine) continue;
        const from = person(other), text = cleanText(last.text, 2000);
        this.deps.sink.item({ id: hubItemId('bluesky', String(convo.id), String(last.id)), app: 'bluesky', kind: 'direct', place: { id: String(convo.id), name: from.name }, from, text: text || 'Sent a message', at: new Date(last.sentAt).toISOString(), links: linksIn(text), read: false, canReply: true, url: 'https://bsky.app/messages' }, first);
      }
    } catch (error) {
      // An app password made without "Allow access to your direct messages": replies and mentions still work.
      if ((error as { problem?: string }).problem === 'unavailable' || (error as { status?: number }).status === 429) return;
      this.chat = false;
    }
  }
  async groups(): Promise<HubGroup[]> {
    if (!this.chat) return [];
    const list = await this.deps.account.call('get', 'chat.bsky.convo.listConvos', { limit: 50 }, { chat: true, signal: this.abort.signal }) as Json;
    const own = this.deps.account.handle();
    const places = ((Array.isArray(list?.convos) ? list.convos : []) as Json[]).map(convo => ({
      id: String(convo.id), name: ((convo.members || []) as Json[]).filter(member => member.handle !== own).map(member => person(member).name).join(', ') || 'Message', kind: 'direct' as const, canSend: true,
      unread: Number(convo.unreadCount) || 0, route: { ...NO_ROUTE, ...this.deps.store.route('bluesky', String(convo.id)) },
    }));
    return places.length ? [{ id: 'directs', name: 'Messages', places, unread: places.reduce((sum, place) => sum + place.unread, 0) }] : [];
  }
  async messages(placeId: string, before?: string) {
    if (!/^[a-z0-9]{6,40}$/i.test(placeId)) throw new HubError('This conversation is not known.', 400);
    const convo = await this.deps.account.call('get', 'chat.bsky.convo.getConvo', { convoId: placeId }, { chat: true, signal: this.abort.signal }) as Json;
    const people = new Map<string, HubPerson>(((convo?.convo?.members || []) as Json[]).map(member => [String(member.did), person(member)]));
    this.did = ((convo?.convo?.members || []) as Json[]).find(member => member.handle === this.deps.account.handle())?.did || this.did;
    const answer = await this.deps.account.call('get', 'chat.bsky.convo.getMessages', { convoId: placeId, limit: 50, ...(before ? { cursor: before } : {}) }, { chat: true, signal: this.abort.signal }) as Json;
    const rows = ((Array.isArray(answer?.messages) ? answer.messages : []) as Json[]).filter(row => typeof row.text === 'string');
    return { messages: rows.map(row => this.message(row, people.get(String(row.sender?.did)))).reverse(), earlier: Boolean(answer?.cursor) && rows.length >= 50 };
  }
  private message(row: Json, from: HubPerson | undefined): HubMessage {
    const text = cleanText(row.text, 4000);
    return { id: String(row.id), at: new Date(row.sentAt).toISOString(), text, links: linksIn(text), images: [], files: [], reactions: [], cards: [], from: { ...(from || { id: 'bluesky:', name: 'Someone' }), ...(row.sender?.did && row.sender.did === this.did ? { bot: 'mine' as const } : {}) } };
  }
  async send(input: HubSend) {
    if (!/^[a-z0-9]{6,40}$/i.test(input.placeId)) throw new HubError('Answer this post in the Bluesky tab.', 400);
    const text = hubOutgoingText('bluesky', input.text, input.link);
    const tooLong = hubTooLong('bluesky', text);
    if (tooLong) throw new HubError(tooLong, 400);
    const sent = await this.deps.account.call('post', 'chat.bsky.convo.sendMessage', { convoId: input.placeId, message: { text } }, { chat: true, signal: this.abort.signal }) as Json;
    if (!sent?.id) throw new HubError('Bluesky did not confirm the message. Check the conversation before you send it again.');
    this.did = String(sent.sender?.did || this.did);
    return this.message(sent, { id: `bluesky:${this.did}`, name: `@${this.deps.account.handle() || 'you'}` });
  }
}
