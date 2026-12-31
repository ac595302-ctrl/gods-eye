import { hubItemId, hubTooLong, linksIn, NO_ROUTE, type HubAppState, type HubGroup, type HubMessage, type HubPerson, type HubPlace } from '../../shared/hub';
import { cleanText, httpsUrl, HubError, retryDelay, unanswered, wait, type HubConnection, type HubSend, type HubSink } from './hubConnection';
import type { HubStore } from './hubStore';

/** The person's own Discord bot (owner, 19 Dec 2026). Discord lets a bot read the servers it was added to and the direct
 * messages people send to it. It lets no app read a person's private messages with others, so nothing here tries.
 * - New messages arrive over Discord's gateway: one open connection, no polling.
 * - A channel's earlier messages are read when its page is open; they are not kept here.
 * - Sending happens only from `send`. `@everyone` and roles are never notified by a message sent from here.
 * The person who made the bot is known from Discord's own answer, so a message that names them counts as a mention. */
const API = 'https://discord.com/api/v10';
const AGENT = 'DiscordBot (https://discord.com, 10)';
const INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15); // servers, server messages, direct messages, message text
const INTENTS_WITHOUT_TEXT = INTENTS & ~(1 << 15);
// View channels, send messages, read history, embed links, attach files, add reactions.
const INVITE_PERMISSIONS = '117824';
const VIEW = 1n << 10n, SEND = 1n << 11n, ADMIN = 1n << 3n;
const TEXT_CHANNELS = new Set([0, 5]);
const MESSAGE_TEXT_FLAGS = (1 << 18) | (1 << 19);

type Json = Record<string, any>;
type Channel = { id: string; name: string; type: number; topic?: string; position: number; view: boolean; send: boolean };
type Guild = { id: string; name: string; iconUrl?: string; channels: Map<string, Channel>; roles: Map<string, { name: string; permissions: bigint }>; ownRoles: string[]; ownerId: string };

export type DiscordDeps = {
  token: string;
  store: HubStore;
  sink: HubSink;
  fetch?: typeof fetch;
  WebSocket?: typeof WebSocket;
  now?: () => number;
  random?: () => number;
};

/** Reads the bot's own account, and turns on reading the text of messages: Discord lets a bot do that for itself while
 * it is in fewer than 100 servers, so the person has one step fewer. */
export async function checkDiscordToken(token: string, fetchImpl: typeof fetch = fetch): Promise<{ name: string; applicationId: string; inviteUrl: string; textAllowed: boolean }> {
  const call = (path: string, init?: RequestInit) => fetchImpl(`${API}${path}`, { ...init, headers: { Authorization: `Bot ${token}`, 'User-Agent': AGENT, 'Content-Type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  let me: Json, application: Json;
  try {
    const response = await call('/users/@me');
    if (response.status === 401) throw new HubError('Discord does not know this token. Press Reset Token on the Bot page, copy the new one and paste it here.', 400);
    if (!response.ok) throw new HubError('Discord did not answer. Try again in a minute.');
    me = await response.json() as Json;
    const about = await call('/applications/@me');
    if (!about.ok) throw new HubError('Discord did not answer. Try again in a minute.');
    application = await about.json() as Json;
  } catch (error) {
    if (error instanceof HubError) throw error;
    throw new HubError('Discord did not answer. Check the internet connection and try again.');
  }
  if (me.bot !== true) throw new HubError('This is not a bot token. Copy the token on the Bot page.', 400);
  const flags = Number(application.flags) || 0;
  let textAllowed = (flags & MESSAGE_TEXT_FLAGS) !== 0;
  if (!textAllowed) {
    const changed = await call('/applications/@me', { method: 'PATCH', body: JSON.stringify({ flags: flags | (1 << 19) }) }).catch(() => null);
    textAllowed = Boolean(changed?.ok);
  }
  const applicationId = String(application.id || me.id);
  return { name: cleanText(me.global_name || me.username, 100) || 'Your bot', applicationId, inviteUrl: discordInvite(applicationId), textAllowed };
}
export const discordInvite = (applicationId: string) => `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(applicationId)}&scope=bot&permissions=${INVITE_PERMISSIONS}`;

const avatar = (user: Json): string | undefined => typeof user?.avatar === 'string' && /^[A-Za-z0-9_]{1,80}$/.test(user.avatar) ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=96` : undefined;
const person = (user: Json, member?: Json): HubPerson => {
  const avatarUrl = avatar(user);
  return { id: `discord:${user?.id}`, name: cleanText(member?.nick || user?.global_name || user?.username, 100) || 'Someone', ...(avatarUrl ? { avatarUrl } : {}) };
};

export class DiscordBot implements HubConnection {
  readonly app = 'discord' as const;
  private current: HubAppState = { app: 'discord', connected: true, status: 'connecting' };
  private socket: WebSocket | null = null;
  private stopped = true;
  private failures = 0;
  private sequence: number | null = null;
  private session: { id: string; url: string } | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private firstBeat: ReturnType<typeof setTimeout> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private acknowledged = true;
  private withoutText = false;
  private me = { id: '', name: 'Your bot' };
  private owner = '';
  private readonly guilds = new Map<string, Guild>();
  private readonly abort = new AbortController();
  private readonly http: typeof fetch;
  private readonly random: () => number;

  constructor(private readonly deps: DiscordDeps) { this.http = deps.fetch || fetch; this.random = deps.random || Math.random; }

  state() { return { ...this.current }; }
  private report(change: Partial<HubAppState>) {
    this.current = { ...this.current, ...change };
    if (change.status && change.status !== 'problem' && !('problem' in change)) delete this.current.problem;
    if (change.status && !change.trying) delete this.current.trying;
    this.deps.sink.state(this.state());
  }

  start() { if (!this.stopped) return; this.stopped = false; void this.open(); }
  stop() {
    this.stopped = true;
    this.abort.abort();
    if (this.retry) clearTimeout(this.retry);
    this.closeSocket(1000);
    this.current = { ...this.current, status: 'off' };
  }
  private closeSocket(code: number) {
    if (this.beat) { clearInterval(this.beat); this.beat = null; }
    if (this.firstBeat) { clearTimeout(this.firstBeat); this.firstBeat = null; }
    const socket = this.socket; this.socket = null;
    if (socket) { socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null; try { socket.close(code); } catch { /* already closed */ } }
  }
  private again(delay = retryDelay(this.failures++, this.random)) {
    if (this.stopped || this.retry) return;
    this.report(this.failures > 3 ? unanswered('Discord') : { status: 'connecting' });
    this.retry = setTimeout(() => { this.retry = null; void this.open(); }, delay);
    this.retry.unref?.();
  }
  private giveUp(problem: string) { this.closeSocket(1000); this.stopped = true; this.report({ status: 'problem', problem }); }

  private async open() {
    if (this.stopped) return;
    this.closeSocket(4000);
    try {
      if (!this.owner || !this.current.inviteUrl) {
        const about = await this.call('GET', '/applications/@me') as Json;
        // A bot made by a team belongs to the team; its members count as the owner.
        this.owner = String(about.owner?.id || '');
        this.current.inviteUrl = discordInvite(String(about.id));
      }
      const address = this.session ? this.session.url : String((await this.call('GET', '/gateway/bot') as Json).url);
      if (this.stopped) return;
      if (!/^wss:\/\/[a-z0-9.-]+\.discord\.gg\/?$/i.test(address)) throw new Error('unexpected gateway');
      const Socket = this.deps.WebSocket || WebSocket;
      const socket = new Socket(`${address.replace(/\/$/, '')}/?v=10&encoding=json`);
      this.socket = socket;
      socket.onmessage = event => { try { this.receive(JSON.parse(String(event.data)) as Json); } catch { /* one unreadable packet */ } };
      socket.onerror = () => undefined;
      socket.onclose = event => { if (this.socket !== socket) return; this.closeSocket(1000); this.closed(event.code); };
    } catch (error) {
      if (this.stopped) return;
      if (error instanceof HubError && error.status === 401) { this.giveUp('Discord does not accept the bot token any more. Connect Discord again with a new token.'); return; }
      this.again();
    }
  }
  private closed(code: number) {
    if (this.stopped) return;
    if (code === 4004) { this.giveUp('Discord does not accept the bot token any more. Connect Discord again with a new token.'); return; }
    if (code === 4014 && !this.withoutText) { this.withoutText = true; this.session = null; this.sequence = null; this.again(1_000); return; }
    if ([4010, 4011, 4012, 4013, 4014].includes(code)) { this.giveUp('Discord refused the connection. Check the bot on Discord’s developer page.'); return; }
    if (code === 4007 || code === 4009) { this.session = null; this.sequence = null; }
    this.again();
  }
  private write(op: number, d: unknown) { if (this.socket?.readyState === 1) this.socket.send(JSON.stringify({ op, d })); }
  private heartbeat(interval: number) {
    if (this.beat) clearInterval(this.beat);
    this.acknowledged = true;
    const send = () => {
      if (!this.acknowledged) { this.closeSocket(4000); this.again(1_000); return; }
      this.acknowledged = false;
      this.write(1, this.sequence);
    };
    this.firstBeat = setTimeout(send, interval * this.random());
    this.firstBeat.unref?.();
    this.beat = setInterval(send, interval);
    this.beat.unref?.();
  }
  private receive(packet: Json) {
    if (typeof packet.s === 'number') this.sequence = packet.s;
    if (packet.op === 10) {
      this.heartbeat(Math.min(120_000, Math.max(1_000, Number(packet.d?.heartbeat_interval) || 41_250)));
      if (this.session && this.sequence !== null) this.write(6, { token: this.deps.token, session_id: this.session.id, seq: this.sequence });
      else this.write(2, { token: this.deps.token, intents: this.withoutText ? INTENTS_WITHOUT_TEXT : INTENTS, properties: { os: process.platform, browser: 'gods-eye', device: 'gods-eye' } });
    } else if (packet.op === 11) this.acknowledged = true;
    else if (packet.op === 1) this.write(1, this.sequence);
    else if (packet.op === 7) { this.closeSocket(4000); this.again(1_000); }
    else if (packet.op === 9) { if (packet.d !== true) { this.session = null; this.sequence = null; } this.closeSocket(4000); this.again(1_000 + Math.round(this.random() * 4_000)); }
    else if (packet.op === 0) this.dispatch(String(packet.t), packet.d as Json);
  }
  private online() {
    this.failures = 0;
    this.report({ status: 'on', account: this.me.name, ...(this.withoutText ? { problem: 'Your bot may not read the text of messages. Turn on Message Content Intent on its Bot page, then connect again.' } : {}) });
  }
  private dispatch(type: string, data: Json) {
    switch (type) {
      case 'READY':
        this.me = { id: String(data.user?.id || ''), name: cleanText(data.user?.global_name || data.user?.username, 100) || 'Your bot' };
        this.session = /^wss:\/\/[a-z0-9.-]+\.discord\.gg\/?$/i.test(String(data.resume_gateway_url)) ? { id: String(data.session_id), url: String(data.resume_gateway_url) } : null;
        this.guilds.clear();
        this.online();
        return;
      case 'RESUMED': this.online(); return;
      case 'GUILD_CREATE': case 'GUILD_UPDATE': this.guild(data); this.deps.sink.state(this.state()); return;
      case 'GUILD_DELETE': if (data.unavailable !== true) { this.guilds.delete(String(data.id)); this.deps.sink.state(this.state()); } return;
      case 'CHANNEL_CREATE': case 'CHANNEL_UPDATE': { const guild = this.guilds.get(String(data.guild_id)); if (guild) this.channel(guild, data); return; }
      case 'CHANNEL_DELETE': this.guilds.get(String(data.guild_id))?.channels.delete(String(data.id)); return;
      case 'MESSAGE_CREATE': this.arrived(data); return;
    }
  }
  private guild(data: Json) {
    const known = this.guilds.get(String(data.id));
    const own = (Array.isArray(data.members) ? data.members : []).find((member: Json) => String(member?.user?.id) === this.me.id) as Json | undefined;
    const guild: Guild = {
      id: String(data.id), name: cleanText(data.name, 100) || 'Server', ownerId: String(data.owner_id || ''),
      ...(typeof data.icon === 'string' && /^[A-Za-z0-9_]{1,80}$/.test(data.icon) ? { iconUrl: `https://cdn.discordapp.com/icons/${data.id}/${data.icon}.png?size=128` } : {}),
      roles: new Map((Array.isArray(data.roles) ? data.roles : []).map((role: Json) => [String(role.id), { name: cleanText(role.name, 100), permissions: BigInt(role.permissions || 0) }])),
      ownRoles: own ? (own.roles as unknown[] || []).map(String) : known?.ownRoles || [],
      channels: known?.channels || new Map(),
    };
    this.guilds.set(guild.id, guild);
    for (const channel of Array.isArray(data.channels) ? data.channels : []) this.channel(guild, channel as Json);
  }
  /** What the bot may do in a channel, by Discord's own order: server roles, then the channel's exceptions. */
  private channel(guild: Guild, data: Json) {
    if (!TEXT_CHANNELS.has(Number(data.type))) { guild.channels.delete(String(data.id)); return; }
    let allowed = guild.roles.get(guild.id)?.permissions ?? 0n;
    for (const role of guild.ownRoles) allowed |= guild.roles.get(role)?.permissions ?? 0n;
    if (guild.ownerId !== this.me.id && !(allowed & ADMIN)) {
      const exceptions = new Map<string, { allow: bigint; deny: bigint }>((Array.isArray(data.permission_overwrites) ? data.permission_overwrites : []).map((entry: Json) => [String(entry.id), { allow: BigInt(entry.allow || 0), deny: BigInt(entry.deny || 0) }]));
      const everyone = exceptions.get(guild.id);
      if (everyone) allowed = (allowed & ~everyone.deny) | everyone.allow;
      let allow = 0n, deny = 0n;
      for (const role of guild.ownRoles) { const entry = exceptions.get(role); if (entry) { allow |= entry.allow; deny |= entry.deny; } }
      allowed = (allowed & ~deny) | allow;
      const mine = exceptions.get(this.me.id);
      if (mine) allowed = (allowed & ~mine.deny) | mine.allow;
    } else allowed |= VIEW | SEND;
    guild.channels.set(String(data.id), { id: String(data.id), name: cleanText(data.name, 100) || 'channel', type: Number(data.type), position: Number(data.position) || 0, view: Boolean(allowed & VIEW), send: Boolean(allowed & SEND) && Boolean(allowed & VIEW), ...(cleanText(data.topic, 300) ? { topic: cleanText(data.topic, 300) } : {}) });
  }
  private find(channelId: string): { guild: Guild; channel: Channel } | null {
    for (const guild of this.guilds.values()) { const channel = guild.channels.get(channelId); if (channel) return { guild, channel }; }
    return null;
  }

  private arrived(data: Json) {
    if (this.stopped) return;
    const author = data.author as Json;
    if (!author || String(author.id) === this.me.id || ![0, 19, 20, 21].includes(Number(data.type) || 0)) return;
    const message = this.message(data);
    const channelId = String(data.channel_id);
    if (!data.guild_id) {
      this.deps.store.addDirect(channelId, message.from);
      const place = { id: channelId, name: message.from.name };
      this.deps.sink.message('discord', place, message);
      this.deps.sink.item({ id: hubItemId('discord', channelId, message.id), app: 'discord', kind: 'direct', place, from: message.from, text: message.text || attachmentWords(message), at: message.at, links: message.links, read: false, canReply: true, url: `https://discord.com/channels/@me/${channelId}/${message.id}` });
      return;
    }
    const where = this.find(channelId);
    if (!where) return;
    const place = { id: channelId, name: `#${where.channel.name}`, group: where.guild.name };
    this.deps.sink.message('discord', place, message);
    const named = (Array.isArray(data.mentions) ? data.mentions : []).some((user: Json) => String(user.id) === this.me.id || String(user.id) === this.owner)
      || String(data.referenced_message?.author?.id || '') === this.me.id;
    const route = this.deps.store.route('discord', channelId);
    if (!named && !route.notify) return;
    this.deps.sink.item({ id: hubItemId('discord', channelId, message.id), app: 'discord', kind: named ? 'mention' : 'message', place, from: message.from, text: message.text || attachmentWords(message), at: message.at, links: message.links, read: false, canReply: where.channel.send, url: `https://discord.com/channels/${where.guild.id}/${channelId}/${message.id}` });
  }

  private readable(data: Json): string {
    const names = new Map<string, string>((Array.isArray(data.mentions) ? data.mentions : []).map((user: Json) => [String(user.id), person(user, user.member).name]));
    return cleanText(data.content, 4000)
      .replace(/<@!?(\d+)>/g, (_all, id: string) => `@${names.get(id) || (id === this.me.id ? this.me.name : 'someone')}`)
      .replace(/<@&(\d+)>/g, (_all, id: string) => `@${[...this.guilds.values()].map(guild => guild.roles.get(id)?.name).find(Boolean) || 'role'}`)
      .replace(/<#(\d+)>/g, (_all, id: string) => `#${this.find(id)?.channel.name || 'channel'}`)
      .replace(/<a?:([A-Za-z0-9_]+):\d+>/g, ':$1:')
      .replace(/<t:(-?\d{1,12})(?::[tTdDfFR])?>/g, (_all, seconds: string) => new Date(Number(seconds) * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))
      .replace(/<(https?:\/\/[^\s>]+)>/g, '$1')
      .replace(/(\*\*|__|~~|\|\|)(?=\S)([\s\S]*?\S)\1/g, '$2');
  }
  private message(data: Json): HubMessage {
    const text = this.readable(data);
    const from = person(data.author as Json, data.member as Json);
    const attachments = (Array.isArray(data.attachments) ? data.attachments : []) as Json[];
    const images = attachments.filter(file => String(file.content_type || '').startsWith('image/') && httpsUrl(file.proxy_url || file.url)).slice(0, 4)
      .map(file => ({ url: String(file.proxy_url || file.url), name: cleanText(file.description || file.filename, 200) || 'Picture', ...(Number(file.width) ? { width: Number(file.width), height: Number(file.height) } : {}) }));
    const files = attachments.filter(file => !String(file.content_type || '').startsWith('image/')).slice(0, 8).map(file => ({ name: cleanText(file.filename, 200) || 'File', ...(httpsUrl(file.url) ? { url: String(file.url) } : {}) }));
    const cards = ((Array.isArray(data.embeds) ? data.embeds : []) as Json[]).flatMap(embed => {
      const url = httpsUrl(embed.url), title = cleanText(embed.title, 300), imageUrl = httpsUrl(embed.thumbnail?.proxy_url || embed.image?.proxy_url);
      return url && title ? [{ url, title, ...(imageUrl ? { imageUrl } : {}) }] : [];
    }).slice(0, 3);
    const replied = data.referenced_message as Json | undefined;
    return {
      id: String(data.id), at: new Date(String(data.timestamp)).toISOString(), text, links: linksIn(text), images, files, cards,
      from: { ...from, ...(data.author?.bot ? { bot: String(data.author.id) === this.me.id ? 'mine' as const : 'other' as const } : {}) },
      reactions: ((Array.isArray(data.reactions) ? data.reactions : []) as Json[]).slice(0, 12).map(entry => ({ label: entry.emoji?.id ? `:${cleanText(entry.emoji.name, 40)}:` : cleanText(entry.emoji?.name, 16), count: Number(entry.count) || 1 })).filter(entry => entry.label),
      ...(replied?.author ? { replyTo: { name: person(replied.author).name, text: this.readable(replied).slice(0, 200) } } : {}),
    };
  }

  async groups(): Promise<HubGroup[]> {
    const unread = (placeId: string) => this.deps.store.unread('discord', placeId);
    const servers = [...this.guilds.values()].map((guild): HubGroup => {
      const places = [...guild.channels.values()].filter(channel => channel.view).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
        .map((channel): HubPlace => ({ id: channel.id, name: channel.name, kind: 'channel', canSend: channel.send, unread: unread(channel.id), route: this.deps.store.route('discord', channel.id), ...(channel.topic ? { topic: channel.topic } : {}) }));
      return { id: guild.id, name: guild.name, places, unread: places.reduce((sum, place) => sum + place.unread, 0), ...(guild.iconUrl ? { iconUrl: guild.iconUrl } : {}) };
    }).sort((a, b) => a.name.localeCompare(b.name));
    const directs = this.deps.store.directs().map((entry): HubPlace => ({ id: entry.channelId, name: entry.name, kind: 'direct', canSend: true, unread: unread(entry.channelId), route: { ...NO_ROUTE, ...this.deps.store.route('discord', entry.channelId) } }));
    return [...servers, ...(directs.length ? [{ id: 'directs', name: 'Messages to your bot', places: directs, unread: directs.reduce((sum, place) => sum + place.unread, 0) }] : [])];
  }
  async messages(placeId: string, before?: string) {
    if (!/^\d{5,25}$/.test(placeId) || (before && !/^\d{5,25}$/.test(before))) throw new HubError('This channel is not known.', 400);
    const rows = await this.call('GET', `/channels/${placeId}/messages?limit=50${before ? `&before=${before}` : ''}`) as Json[];
    if (!Array.isArray(rows)) throw new HubError('Discord sent an answer this app cannot read.');
    return { messages: rows.filter(row => row?.author && [0, 19, 20, 21].includes(Number(row.type) || 0)).map(row => this.message(row)).reverse(), earlier: rows.length === 50 };
  }
  async send(input: HubSend) {
    if (!/^\d{5,25}$/.test(input.placeId)) throw new HubError('This channel is not known.', 400);
    const tooLong = hubTooLong('discord', input.text);
    if (tooLong) throw new HubError(tooLong, 400);
    const embed = input.link ? { title: input.link.title.slice(0, 250), url: input.link.url, ...(input.link.description ? { description: input.link.description.slice(0, 400) } : {}), ...(input.link.imageUrl ? { thumbnail: { url: input.link.imageUrl } } : {}) } : null;
    const sent = await this.call('POST', `/channels/${input.placeId}/messages`, {
      ...(input.text ? { content: input.text } : {}), ...(embed ? { embeds: [embed] } : {}),
      ...(input.replyTo && /^\d{5,25}$/.test(input.replyTo) ? { message_reference: { message_id: input.replyTo, fail_if_not_exists: false } } : {}),
      allowed_mentions: { parse: ['users'], replied_user: true },
      nonce: crypto.randomUUID().slice(0, 24), enforce_nonce: true,
    }) as Json;
    return this.message(sent);
  }

  /** One request, waiting once when Discord asks for a short pause. */
  private async call(method: 'GET' | 'POST', path: string, body?: unknown, waited = false): Promise<unknown> {
    let response: Response;
    try {
      response = await this.http(`${API}${path}`, { method, redirect: 'error', signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(12_000)]), headers: { Authorization: `Bot ${this.deps.token}`, 'User-Agent': AGENT, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new HubError(method === 'POST' ? 'The connection to Discord was lost. Check the channel before you send it again.' : 'Discord did not answer. Try again.'); }
    if (response.status === 429) {
      const seconds = Number(((await response.json().catch(() => ({}))) as Json).retry_after) || 1;
      if (!waited && seconds <= 5) { await wait(seconds * 1000 + 100, this.abort.signal); return this.call(method, path, body, true); }
      throw new HubError(`Discord asks to wait ${Math.ceil(seconds)} seconds.`, 429);
    }
    if (response.ok) return response.json();
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401) throw new HubError('Discord does not accept the bot token any more.', 401);
    if (response.status === 403) throw new HubError(method === 'POST' ? 'Your bot may not write here. Allow it in the channel’s settings on Discord.' : 'Your bot may not read this channel. Allow it in the channel’s settings on Discord.', 403);
    if (response.status === 404) throw new HubError('Discord does not have this channel any more.', 404);
    throw new HubError(response.status === 400 ? 'Discord did not accept this message.' : 'Discord did not answer. Try again.', response.status === 400 ? 400 : 502);
  }
}

const attachmentWords = (message: HubMessage) => message.images.length ? `Sent ${message.images.length === 1 ? 'a picture' : `${message.images.length} pictures`}` : message.files.length ? `Sent ${message.files[0].name}` : 'Sent a message';
