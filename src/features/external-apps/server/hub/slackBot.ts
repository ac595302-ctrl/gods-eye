import { hubItemId, hubOutgoingText, hubTooLong, linksIn, NO_ROUTE, type HubAppState, type HubGroup, type HubMessage, type HubPerson, type HubPlace } from '../../shared/hub';
import { cleanText, httpsUrl, HubError, retryDelay, unanswered, wait, type HubConnection, type HubSend, type HubSink } from './hubConnection';
import type { HubStore } from './hubStore';

/** The person's own Slack app in their own workspace (owner, 19 Dec 2026). Slack's Socket Mode gives one open connection
 * for new messages, so this computer needs no public address. The app is in a channel only when someone invites it.
 * Slack reaches its rate limits early, so names are read once and kept in memory. */
const API = 'https://slack.com/api/';
type Json = Record<string, any>;
export const SLACK_BOT_TOKEN = /^xoxb-[A-Za-z0-9-]{20,300}$/, SLACK_APP_TOKEN = /^xapp-[A-Za-z0-9-]{20,300}$/;

export { SLACK_MANIFEST, slackCreateUrl } from '../../shared/slackApp';

async function slack(http: typeof fetch, token: string, method: string, params: Json, signal: AbortSignal): Promise<Json> {
  let response: Response, answer: Json;
  try {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined) body.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    response = await http(`${API}${method}`, { method: 'POST', redirect: 'error', signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    if (response.status === 429) throw Object.assign(new HubError(`Slack asks to wait ${Number(response.headers.get('retry-after')) || 30} seconds.`, 429), { retryAfter: Number(response.headers.get('retry-after')) || 30 });
    answer = await response.json() as Json;
  } catch (error) { if (error instanceof HubError) throw error; throw new HubError(method === 'chat.postMessage' ? 'The connection to Slack was lost. Check the channel before you send it again.' : 'Slack did not answer. Try again.'); }
  if (answer.ok === true) return answer;
  const code = String(answer.error || '');
  if (['invalid_auth', 'account_inactive', 'token_revoked', 'token_expired', 'not_authed', 'not_allowed_token_type'].includes(code)) throw new HubError('Slack does not accept this key. Copy it again from your app’s page.', 401);
  if (code === 'not_in_channel') throw new HubError('Invite the app to this channel first: write /invite @God’s Eye there.', 403);
  if (code === 'missing_scope') throw new HubError('The Slack app may not do this. Make it again from the first step, which fills in every setting.', 403);
  if (code === 'channel_not_found') throw new HubError('Slack does not have this channel any more.', 404);
  throw new HubError('Slack did not accept this request.', 400);
}

export async function checkSlackTokens(tokens: { bot: string; app: string }, http: typeof fetch = fetch): Promise<{ name: string }> {
  if (!SLACK_BOT_TOKEN.test(tokens.bot)) throw new HubError('The first key must start with xoxb-. It is on the page “OAuth & Permissions”.', 400);
  if (!SLACK_APP_TOKEN.test(tokens.app)) throw new HubError('The second key must start with xapp-. Make it on “Basic Information”, under “App-Level Tokens”.', 400);
  const me = await slack(http, tokens.bot, 'auth.test', {}, AbortSignal.timeout(10_000));
  await slack(http, tokens.app, 'apps.connections.open', {}, AbortSignal.timeout(10_000));
  return { name: cleanText(me.team, 100) || 'Slack' };
}

export type SlackDeps = { bot: string; app: string; store: HubStore; sink: HubSink; fetch?: typeof fetch; WebSocket?: typeof WebSocket; random?: () => number };

export class SlackBot implements HubConnection {
  readonly app = 'slack' as const;
  private current: HubAppState = { app: 'slack', connected: true, status: 'connecting' };
  private stopped = true;
  private abort = new AbortController();
  private me = { user: '', bot: '', team: 'Slack', url: '' };
  private people = new Map<string, Promise<HubPerson>>();
  private channels: { at: number; list: Json[] } | null = null;
  private readonly http: typeof fetch;
  constructor(private readonly deps: SlackDeps) { this.http = deps.fetch || fetch; }

  state() { return { ...this.current }; }
  private report(change: Partial<HubAppState>) {
    this.current = { ...this.current, ...change };
    if (change.status && change.status !== 'problem') delete this.current.problem;
    if (change.status && !change.trying) delete this.current.trying;
    this.deps.sink.state(this.state());
  }
  private call(method: string, params: Json = {}, token = this.deps.bot) { return slack(this.http, token, method, params, AbortSignal.any([this.abort.signal, AbortSignal.timeout(12_000)])); }

  start() { if (!this.stopped) return; this.stopped = false; this.abort = new AbortController(); void this.listen(this.abort.signal); }
  stop() { this.stopped = true; this.abort.abort(); this.current = { ...this.current, status: 'off' }; }

  private async listen(signal: AbortSignal) {
    let failures = 0;
    while (!signal.aborted) {
      try {
        if (!this.me.user) { const me = await this.call('auth.test'); this.me = { user: String(me.user_id), bot: String(me.bot_id || ''), team: cleanText(me.team, 100) || 'Slack', url: httpsUrl(me.url) || '' }; }
        const address = String((await this.call('apps.connections.open', {}, this.deps.app)).url);
        if (!/^wss:\/\/[a-z0-9.-]+\.slack\.com\//i.test(address)) throw new Error('unexpected address');
        await this.socket(address, signal, () => { failures = 0; this.report({ status: 'on', account: this.me.team }); });
        if (signal.aborted) return;
        await wait(1_000, signal);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof HubError && error.status === 401) { this.stopped = true; this.report({ status: 'problem', problem: 'Slack does not accept the keys any more. Connect Slack again.' }); return; }
        this.report(failures >= 3 ? unanswered('Slack') : { status: 'connecting' });
        await wait(Math.max((Number((error as { retryAfter?: number }).retryAfter) || 0) * 1000, retryDelay(failures++, this.deps.random)), signal);
      }
    }
  }
  /** Resolves when Slack closes the connection, which it does every few hours. */
  private socket(address: string, signal: AbortSignal, open: () => void) {
    return new Promise<void>((resolve, reject) => {
      const Socket = this.deps.WebSocket || WebSocket;
      const socket = new Socket(address);
      let greeted = false;
      // Slack pings about every ten seconds on the connection itself; a message or a new envelope proves it is alive.
      const finish = (error?: Error) => { signal.removeEventListener('abort', stop); socket.onmessage = socket.onclose = socket.onerror = null; try { socket.close(1000); } catch { /* closed */ } if (error) reject(error); else resolve(); };
      const stop = () => finish();
      signal.addEventListener('abort', stop, { once: true });
      socket.onmessage = event => {
        let packet: Json;
        try { packet = JSON.parse(String(event.data)) as Json; } catch { return; }
        if (packet.envelope_id) socket.send(JSON.stringify({ envelope_id: packet.envelope_id }));
        if (packet.type === 'hello') { greeted = true; open(); }
        else if (packet.type === 'disconnect') finish();
        else if (packet.type === 'events_api') void this.arrived(packet.payload?.event as Json).catch(() => undefined);
      };
      socket.onclose = () => finish(greeted ? undefined : new Error('closed'));
      socket.onerror = () => undefined;
    });
  }

  private person(id: string): Promise<HubPerson> {
    let known = this.people.get(id);
    if (!known) {
      known = this.call('users.info', { user: id }).then(answer => {
        const profile = answer.user?.profile as Json | undefined, avatarUrl = httpsUrl(profile?.image_72);
        return { id: `slack:${id}`, name: cleanText(profile?.display_name || profile?.real_name || answer.user?.name, 100) || 'Someone', ...(avatarUrl ? { avatarUrl } : {}) };
      }).catch(() => { this.people.delete(id); return { id: `slack:${id}`, name: 'Someone' }; });
      this.people.set(id, known);
      if (this.people.size > 500) this.people.delete(this.people.keys().next().value!);
    }
    return known;
  }
  private async message(raw: Json): Promise<HubMessage> {
    let text = cleanText(raw.text, 4000);
    const ids = [...new Set([...text.matchAll(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g)].map(match => match[1]))].slice(0, 20);
    const names = new Map(await Promise.all(ids.map(async id => [id, (await this.person(id)).name] as const)));
    text = text.replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_all, id: string) => `@${names.get(id) || 'someone'}`).replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1').replace(/<!(here|channel|everyone)[^>]*>/g, '@$1')
      .replace(/<((?:https?|mailto):[^|>]+)\|([^>]+)>/g, (_all, url: string, label: string) => label === url || url.endsWith(label) ? url : `${label} (${url})`).replace(/<((?:https?|mailto):[^>]+)>/g, '$1')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const mine = raw.user === this.me.user || (this.me.bot && raw.bot_id === this.me.bot);
    const from = raw.user ? await this.person(String(raw.user)) : { id: `slack:${raw.bot_id || 'app'}`, name: cleanText(raw.username || raw.bot_profile?.name, 100) || 'App' };
    return { id: String(raw.ts), at: new Date(Number(raw.ts) * 1000).toISOString(), text, links: linksIn(text), images: [], cards: [],
      files: ((Array.isArray(raw.files) ? raw.files : []) as Json[]).slice(0, 8).map(file => ({ name: cleanText(file.title || file.name, 200) || 'File', ...(httpsUrl(file.permalink) ? { url: String(file.permalink) } : {}) })),
      from: { ...from, ...(mine ? { bot: 'mine' as const } : raw.bot_id ? { bot: 'other' as const } : {}) },
      reactions: ((Array.isArray(raw.reactions) ? raw.reactions : []) as Json[]).slice(0, 12).map(entry => ({ label: `:${cleanText(entry.name, 40)}:`, count: Number(entry.count) || 1 })) };
  }
  private async arrived(event: Json | undefined) {
    if (!event || (event.type !== 'message' && event.type !== 'app_mention') || (event.subtype && event.subtype !== 'file_share' && event.subtype !== 'thread_broadcast') || event.user === this.me.user || (this.me.bot && event.bot_id === this.me.bot)) return;
    const message = await this.message(event);
    const channelId = String(event.channel), direct = event.channel_type === 'im' || channelId.startsWith('D');
    const channel = direct ? null : (await this.list()).find(entry => entry.id === channelId);
    const place = direct ? { id: channelId, name: message.from.name } : { id: channelId, name: `#${cleanText(channel?.name, 100) || 'channel'}`, group: this.me.team };
    const named = event.type === 'app_mention' || String(event.text || '').includes(`<@${this.me.user}>`);
    // Slack sends a mention twice, as a mention and as a message; the store keeps the first by its ID.
    if (event.type === 'message') this.deps.sink.message('slack', place, message);
    if (!direct && !named && !this.deps.store.route('slack', channelId).notify) return;
    this.deps.sink.item({ id: hubItemId('slack', channelId, message.id), app: 'slack', kind: direct ? 'direct' : named ? 'mention' : 'message', place, from: message.from, text: message.text || (message.files.length ? `Sent ${message.files[0].name}` : 'Sent a message'), at: message.at, links: message.links, read: false, canReply: true, ...(this.me.url ? { url: `${this.me.url.replace(/\/$/, '')}/archives/${channelId}/p${message.id.replace('.', '')}` } : {}) });
  }
  private async list(): Promise<Json[]> {
    if (this.channels && Date.now() - this.channels.at < 5 * 60_000) return this.channels.list;
    const answer = await this.call('users.conversations', { types: 'public_channel,private_channel,im', exclude_archived: 'true', limit: '200' });
    this.channels = { at: Date.now(), list: Array.isArray(answer.channels) ? answer.channels as Json[] : [] };
    return this.channels.list;
  }
  async groups(): Promise<HubGroup[]> {
    const list = await this.list();
    const place = (entry: Json, name: string, kind: HubPlace['kind']): HubPlace => ({ id: String(entry.id), name, kind, canSend: true, unread: this.deps.store.unread('slack', String(entry.id)), route: { ...NO_ROUTE, ...this.deps.store.route('slack', String(entry.id)) }, ...(cleanText(entry.topic?.value, 300) ? { topic: cleanText(entry.topic.value, 300) } : {}) });
    const channels = list.filter(entry => !entry.is_im).map(entry => place(entry, cleanText(entry.name, 100) || 'channel', 'channel')).sort((a, b) => a.name.localeCompare(b.name));
    const directs = await Promise.all(list.filter(entry => entry.is_im && entry.user !== 'USLACKBOT').slice(0, 60).map(async entry => place(entry, (await this.person(String(entry.user))).name, 'direct')));
    const sum = (places: HubPlace[]) => places.reduce((total, entry) => total + entry.unread, 0);
    return [{ id: 'channels', name: this.me.team, places: channels, unread: sum(channels) }, ...(directs.length ? [{ id: 'directs', name: 'Messages to your app', places: directs, unread: sum(directs) }] : [])];
  }
  async messages(placeId: string, before?: string) {
    if (!/^[A-Z0-9]{6,20}$/.test(placeId) || (before && !/^\d{6,12}\.\d{1,8}$/.test(before))) throw new HubError('This channel is not known.', 400);
    const answer = await this.call('conversations.history', { channel: placeId, limit: '30', ...(before ? { latest: before, inclusive: 'false' } : {}) });
    const rows = (Array.isArray(answer.messages) ? answer.messages as Json[] : []).filter(row => row.type === 'message' && (!row.subtype || ['file_share', 'bot_message', 'thread_broadcast'].includes(row.subtype)));
    return { messages: (await Promise.all(rows.map(row => this.message(row)))).reverse(), earlier: answer.has_more === true };
  }
  async send(input: HubSend) {
    if (!/^[A-Z0-9]{6,20}$/.test(input.placeId)) throw new HubError('This channel is not known.', 400);
    const text = hubOutgoingText('slack', input.text, input.link);
    const tooLong = hubTooLong('slack', text);
    if (tooLong) throw new HubError(tooLong, 400);
    const answer = await this.call('chat.postMessage', { channel: input.placeId, text, ...(input.replyTo && /^\d{6,12}\.\d{1,8}$/.test(input.replyTo) ? { thread_ts: input.replyTo } : {}) });
    return this.message({ ...(answer.message as Json), ts: answer.ts, user: this.me.user });
  }
}
