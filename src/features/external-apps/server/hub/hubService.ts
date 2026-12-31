import { createHash, randomUUID } from 'node:crypto';
import { HUB_APPS, hubRows, hubCounts, type HubApp, type HubAppState, type HubEvent, type HubGroup, type HubItem, type HubMessage, type HubMessages, type HubPlace, type HubPlaceRef, type HubRoute, type HubSettings } from '../../shared/hub';
import { BlueskyInbox, type BlueskyCaller } from './blueskyInbox';
import { checkDiscordToken, DiscordBot } from './discordBot';
import { GmailInbox, type MailSource } from './gmailInbox';
import type { HubAccounts } from './hubAccounts';
import { HubError, type HubConnection, type HubSend, type HubSink } from './hubConnection';
import type { HubMemory } from './hubMemory';
import type { HubStore } from './hubStore';
import { checkSlackTokens, SlackBot } from './slackBot';
import { checkTelegramToken, TelegramBot } from './telegramBot';

/** One place where everything the person connected arrives (owner, 19 Dec 2026). It owns the connections, puts what
 * waits in one inbox, and tells the app's one event stream. It never sends by itself: `send` runs on a person's press.
 * A connection that is off costs nothing: nothing here runs until an app is connected. */
export type StoryCard = { objectId: string; title: string; publisher: string; imageUrl?: string };
export type HubDeps = {
  store: HubStore;
  accounts: HubAccounts;
  memory: HubMemory;
  /** Null when Gmail is not connected. */
  mail(): MailSource | null;
  /** Null when Bluesky is not connected. */
  bluesky(): BlueskyCaller | null;
  blueskyOwner?(): string | null;
  /** The name of the first alert rule whose words are in this text. */
  ruleFor?(text: string, from: string): string | undefined;
  /** The stories behind links, when they are in the person's Memory. */
  stories?(urls: string[], signal?: AbortSignal): Promise<Map<string, StoryCard>>;
  away?(): boolean;
  fetch?: typeof fetch;
  WebSocket?: typeof WebSocket;
};
const fingerprint = (app: HubApp, value: unknown) => createHash('sha256').update(JSON.stringify(['hub-owner-v1', app, value])).digest('hex');
const OFF = (app: HubApp): HubAppState => ({ app, connected: false, status: 'off' });

export class HubService {
  private readonly connections = new Map<HubApp, HubConnection>();
  private readonly listeners = new Set<(event: HubEvent) => void>();
  private readonly owners = new Map<HubApp, { stable: string; epoch: string }>();
  private readonly intentions = new Map<HubApp, string>();
  private stopping = false;
  private readonly routeRevision = new Map<HubApp, number>();
  /** Places the person looked at in the last quarter of an hour, with the last time their page was told of news. */
  private readonly openPlaces = new Map<string, { until: number; told: number }>();
  constructor(private readonly deps: HubDeps) {}
  private scopedSink(app: HubApp, owner: { stable: string; epoch: string }): HubSink {
    const deps = this.deps, current = () => !this.stopping && this.owners.get(app) === owner;
    return {
      item: (item, quiet) => { if (current() && item.app === app) this.arrived({ ...item, owner: owner.epoch }, quiet); },
      read: match => { if (current() && deps.store.markRead(item => item.app === app && match(item)).length) this.changed(); },
      message: (fromApp, place, message) => {
        if (!current() || fromApp !== app) return;
        this.tellOpenPlace(app, place.id);
        const route = deps.store.route(app, place.id);
        if (route.memory) deps.memory.add(app, place, message, this.isDirect(app, place), owner.stable);
        if (route.feed) for (const url of message.links) deps.store.addShared({ url, by: message.from.name, app, place, at: message.at, text: message.text.slice(0, 500), ...(message.cards.find(card => card.url === url) ? { title: message.cards.find(card => card.url === url)!.title } : {}) });
      },
      state: state => { if (current() && state.app === app) this.emit({ type: 'state', state: { ...state, owner: owner.epoch } }); },
    };
  }
  private tellOpenPlace(app: HubApp, place: string) {
    const key = `${app}:${place}`, entry = this.openPlaces.get(key), now = Date.now();
    if (!entry) return;
    if (entry.until < now) { this.openPlaces.delete(key); return; }
    if (now - entry.told < 1_000) return;
    entry.told = now;
    this.emit({ type: 'place', app, place });
  }
  /** A chat with one person. Only Telegram's groups have no larger place around them. */
  private isDirect(app: HubApp, place: HubPlaceRef) { return app === 'telegram' ? this.deps.store.telegramChat(place.id)?.kind !== 'group' : !place.group; }

  start() { this.stopping = false; for (const app of HUB_APPS) this.refresh(app); }
  stop() { this.stopping = true; this.intentions.clear(); this.owners.clear(); for (const connection of this.connections.values()) connection.stop(); this.connections.clear(); this.deps.memory.stop(); this.deps.store.flush(); }
  /** Opens, reopens or closes one app's connection by what is saved for it now. */
  refresh(app: HubApp) {
    this.owners.delete(app);
    this.connections.get(app)?.stop();
    this.connections.delete(app);
    const { store, accounts } = this.deps;
    const discord = accounts.get('discord'), telegram = accounts.get('telegram'), slack = accounts.get('slack');
    const mail = app === 'gmail' ? this.deps.mail() : null, bluesky = app === 'bluesky' ? this.deps.bluesky() : null;
    const secret = app === 'discord' ? discord : app === 'telegram' ? telegram : app === 'slack' ? slack : null;
    const stable = app === 'gmail' ? (mail?.mailboxKey || null)
      : app === 'bluesky' ? (bluesky ? this.deps.blueskyOwner?.() || null : null)
      : secret ? fingerprint(app, secret) : null;
    let ownerChanged: boolean;
    try { ownerChanged = store.bindOwner(app, stable); } catch (error) { this.deps.memory.discard(app); this.emit({ type: 'state', state: OFF(app) }); throw error; }
    if (ownerChanged) {
      this.deps.memory.discard(app);
      for (const key of this.openPlaces.keys()) if (key.startsWith(app + ':')) this.openPlaces.delete(key);
    }
    if (!stable || this.stopping) { this.emit({ type: 'state', state: OFF(app) }); return; }
    const owner = { stable, epoch: randomUUID() };
    this.owners.set(app, owner);
    const shared = { store, sink: this.scopedSink(app, owner), fetch: this.deps.fetch, WebSocket: this.deps.WebSocket };
    const next: HubConnection | null = app === 'discord' ? discord ? new DiscordBot({ ...shared, token: discord.token }) : null
      : app === 'telegram' ? telegram ? new TelegramBot({ ...shared, token: telegram.token }) : null
        : app === 'slack' ? slack ? new SlackBot({ ...shared, bot: slack.bot, app: slack.app }) : null
          : app === 'gmail' ? mail ? new GmailInbox({ ...shared, source: mail, away: this.deps.away }) : null
            : bluesky ? new BlueskyInbox({ ...shared, account: bluesky, away: this.deps.away }) : null;
    if (next) { this.connections.set(app, next); next.start(); }
    this.emit({ type: 'state', state: this.state(app) });
  }
  state(app: HubApp): HubAppState {
    const connection = this.connections.get(app), owner = this.owners.get(app);
    return connection && owner ? { ...connection.state(), owner: owner.epoch } : OFF(app);
  }
  private assertCurrent(app: HubApp, connection: HubConnection, expected?: string, sent = false) {
    const owner = this.owners.get(app);
    if (!owner || this.connections.get(app) !== connection || this.stopping || (expected !== undefined && owner.epoch !== expected)) {
      throw new HubError(sent ? 'The connection changed while sending. Check the original app before trying again.' : 'This connection changed. Reopen the conversation.', 409);
    }
    return owner;
  }
  states(): HubAppState[] { return HUB_APPS.map(app => this.state(app)); }

  /** Checks the pasted key with the app itself first; only a key that works is saved. */
  async connect(app: 'discord' | 'telegram' | 'slack', input: { token: string; appToken?: string }) {
    const http = this.deps.fetch || fetch, intent = randomUUID();
    this.intentions.set(app, intent);
    const check = () => { if (this.stopping || this.intentions.get(app) !== intent) throw new HubError('A newer connection choice replaced this request.', 409); };
    if (app === 'discord') { const checked = await checkDiscordToken(input.token, http); check(); this.deps.accounts.set('discord', { token: input.token }); this.refresh(app); return { account: checked.name, inviteUrl: checked.inviteUrl, textAllowed: checked.textAllowed }; }
    if (app === 'telegram') { const checked = await checkTelegramToken(input.token, http); check(); this.deps.accounts.set('telegram', { token: input.token }); this.refresh(app); return { account: checked.name, botUrl: checked.botUrl, groupsReadable: checked.groupsReadable }; }
    const tokens = { bot: input.token, app: input.appToken || '' };
    const checked = await checkSlackTokens(tokens, http); check();
    this.deps.accounts.set('slack', tokens); this.refresh(app);
    return { account: checked.name };
  }
  disconnect(app: 'discord' | 'telegram' | 'slack') { this.intentions.delete(app); this.deps.accounts.remove(app); this.refresh(app); this.changed(); }

  private arrived(item: HubItem, quiet = false) {
    const rule = item.read ? undefined : this.deps.ruleFor?.(`${item.title || ''}\n${item.text}`, item.from.name);
    const kept = rule ? { ...item, rule } : item;
    if (!this.deps.store.add(kept)) return;
    this.emit({ type: 'item', counts: this.counts(), item: kept, interrupt: !quiet && this.interrupts(kept) });
  }
  /** Which messages may make a sound: the person's own choices, a channel they asked to be told about, or an alert rule. */
  interrupts(item: HubItem): boolean {
    if (item.read) return false;
    const { interrupt, people } = this.deps.store.settings();
    if (item.rule) return true;
    if (interrupt.people && people.some(person => person.id === item.from.id)) return true;
    if (item.kind === 'direct') return interrupt.direct;
    if (item.kind === 'mail') return interrupt.mail;
    if (item.kind === 'mention') return interrupt.mentions || this.deps.store.route(item.app, item.place.id).notify;
    return false;
  }

  private counts() { return hubCounts(this.deps.store.items(item => this.owners.has(item.app))); }
  inbox() {
    const items = this.deps.store.items(item => this.owners.has(item.app)).map(item => ({ ...item, owner: this.owners.get(item.app)!.epoch }));
    const problem = this.deps.store.problem || this.deps.memory.problem;
    return { rows: hubRows(items), counts: hubCounts(items), states: this.states(), settings: this.deps.store.settings(), ...(problem ? { problem } : {}) };
  }
  markRead(input: { ids?: string[]; all?: boolean; app?: HubApp; place?: string; owners: Partial<Record<HubApp, string>> }) {
    const ids = new Set(input.ids || []);
    this.deps.store.markRead(item => Boolean(input.owners?.[item.app] && input.owners[item.app] === this.owners.get(item.app)?.epoch) && (input.all === true || ids.has(item.id) || Boolean(input.app && input.place && item.app === input.app && item.place.id === input.place)));
    this.changed();
    return this.counts();
  }
  settings(): HubSettings { return this.deps.store.settings(); }
  setSettings(next: HubSettings) {
    const before = this.deps.store.settings();
    const saved = this.deps.store.setSettings(next);
    if (JSON.stringify(before.mail) !== JSON.stringify(saved.mail)) {
      // Mail the person no longer wants here leaves the inbox at once.
      const people = new Set(saved.people.map(person => person.id));
      this.deps.store.remove(item => item.app === 'gmail' && !((saved.mail.people && people.has(item.from.id)) || (item.newsletter ? saved.mail.newsletters : saved.mail.inbox)));
      this.deps.store.setSeen('gmail', '');
      this.refresh('gmail');
    }
    this.changed();
    return saved;
  }

  private connection(app: HubApp): HubConnection {
    const found = this.connections.get(app);
    if (!found) throw new HubError('This app is not connected.', 409);
    return found;
  }
  async groups(app: HubApp): Promise<HubGroup[]> { const connection = this.connection(app); const groups = await connection.groups(); this.assertCurrent(app, connection); return groups; }
  async messages(app: HubApp, placeId: string, before?: string, signal?: AbortSignal): Promise<HubMessages> {
    const connection = this.connection(app);
    this.openPlaces.set(`${app}:${placeId}`, { until: Date.now() + 15 * 60_000, told: 0 });
    if (this.openPlaces.size > 40) this.openPlaces.delete(this.openPlaces.keys().next().value!);
    const [groups, read] = await Promise.all([connection.groups(), connection.messages(placeId, before)]);
    this.assertCurrent(app, connection);
    const group = groups.find(entry => entry.places.some(place => place.id === placeId));
    const place: HubPlace = group?.places.find(entry => entry.id === placeId) || { id: placeId, name: 'Channel', kind: 'channel', canSend: false, unread: 0, route: this.deps.store.route(app, placeId) };
    const messages = await this.withStories(read.messages, signal);
    this.assertCurrent(app, connection);
    return { place, group: group?.name || '', messages, earlier: read.earlier };
  }
  /** A link whose story is in the person's Memory shows that story, with its own picture and publisher. */
  private async withStories(messages: HubMessage[], signal?: AbortSignal) {
    const urls = [...new Set(messages.flatMap(message => message.links))].slice(0, 60);
    if (!urls.length || !this.deps.stories) return messages;
    const stories = await this.deps.stories(urls, signal).catch(() => new Map<string, StoryCard>());
    if (!stories.size) return messages;
    return messages.map(message => {
      const cards = message.links.flatMap(url => { const story = stories.get(url); return story ? [{ url, title: story.title, objectId: story.objectId, publisher: story.publisher, ...(story.imageUrl ? { imageUrl: story.imageUrl } : {}) }] : []; });
      return cards.length ? { ...message, cards: [...cards, ...message.cards.filter(card => !cards.some(known => known.url === card.url))].slice(0, 3) } : message;
    });
  }
  async send(app: HubApp, input: HubSend, expected: string) {
    if (!expected) throw new HubError('Reopen this conversation first.', 409);
    if (!input.text.trim() && !input.link) throw new HubError('Write a message first.', 400);
    const connection = this.connection(app), owner = this.assertCurrent(app, connection, expected);
    const memoryAtSend = this.deps.store.route(app, input.placeId).memory, routeRevision = this.routeRevision.get(app);
    const sent = await connection.send(input).catch(error => {
      // Aborting a local transport does not prove whether the provider accepted a message.
      this.assertCurrent(app, connection, owner.epoch, true);
      throw error;
    });
    this.assertCurrent(app, connection, owner.epoch, true);
    const place = (await connection.groups().catch(() => [])).flatMap(group => group.places.map(entry => ({ entry, group }))).find(({ entry }) => entry.id === input.placeId);
    this.assertCurrent(app, connection, owner.epoch, true);
    const enriched = (await this.withStories([sent]))[0];
    this.assertCurrent(app, connection, owner.epoch, true);
    this.deps.store.markRead(item => item.app === app && item.place.id === input.placeId);
    if (place && memoryAtSend && routeRevision === this.routeRevision.get(app) && this.deps.store.route(app, input.placeId).memory) this.deps.memory.add(app, { id: input.placeId, name: place.entry.kind === 'channel' ? `#${place.entry.name}` : place.entry.name, ...(place.entry.kind === 'channel' ? { group: place.group.name } : {}) }, sent, place.entry.kind === 'direct', owner.stable);
    this.changed();
    return enriched;
  }
  setRoute(app: HubApp, placeId: string, route: HubRoute, expected: string) {
    if (!expected) throw new HubError('Reopen this conversation first.', 409);
    this.assertCurrent(app, this.connection(app), expected);
    const before = this.deps.store.route(app, placeId);
    const saved = this.deps.store.setRoute(app, placeId, route);
    try { this.deps.store.flush(); } catch (error) { this.deps.store.setRoute(app, placeId, before); throw error; }
    if (before.memory !== saved.memory) this.routeRevision.set(app, (this.routeRevision.get(app) || 0) + 1);
    if (!saved.memory) this.deps.memory.discard(app, placeId);
    this.changed(); return saved;
  }
  sharedLinks() { return this.deps.store.shared().filter(link => this.owners.has(link.app)); }

  subscribe(listener: (event: HubEvent) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  ready(): HubEvent { return { type: 'ready', counts: this.counts(), states: this.states() }; }
  private changed() { this.emit({ type: 'changed', counts: this.counts() }); }
  private emit(event: HubEvent) { for (const listener of this.listeners) { try { listener(event); } catch { /* one closed window */ } } }
}
