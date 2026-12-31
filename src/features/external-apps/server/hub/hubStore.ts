import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { hubCounts, NO_ROUTE, type HubApp, type HubCounts, type HubItem, type HubMessage, type HubPerson, type HubRoute, type HubSettings, type HubSharedLink } from '../../shared/hub';

/** The hub's own state (20 Dec 2026).
 *
 * Owner and purpose: an operational projection, not research. It holds what waits in the inbox, the person's choices for
 * each channel or chat, and the messages Telegram gives only once (its bots have no history to read again). Discord,
 * Slack, Gmail and Bluesky messages are read from those services when a page asks.
 * What is kept for research goes to Unified Memory, only for places the person turned on (hubMemory.ts).
 * Bounds: 400 inbox items and 30 days, at most 40 plain channel messages of one place; 200 shared links; 60 Telegram chats with 200 messages each; 500 places with a choice; 200 people.
 * Storage: one file, sealed with the local vault key, because messages are private. Written at most every five seconds.
 * Recovery: a file that cannot be read is moved aside (".unreadable") and the hub starts empty; nothing else is lost,
 * because the services still hold the messages. */
export const HUB_ITEMS = 400, HUB_DAYS = 30;
const TELEGRAM_CHATS = 60, TELEGRAM_MESSAGES = 200, ROUTES = 500, PEOPLE = 200, PLACE_MESSAGES = 40, SHARED = 200;

export type Sealer = { seal(plain: string): unknown; open(sealed: unknown): string };
export type TelegramChat = { id: string; name: string; kind: 'direct' | 'group'; topic?: string; canSend: boolean; lastAt: string; messages: HubMessage[] };
type State = {
  settings: HubSettings;
  routes: Record<string, HubRoute>;
  items: HubItem[];
  telegram: { offset: number; chats: TelegramChat[] };
  /** Discord's direct chats with the bot, seen when a message came: the service has no list of them. */
  directs: Record<string, HubPerson & { channelId: string }>;
  shared: HubSharedLink[];
  seen: Partial<Record<HubApp, string>>;
  owners: Partial<Record<HubApp, string | null>>;
  legacy: Partial<Record<HubApp, { items: HubItem[]; routes: Record<string, HubRoute>; shared: HubSharedLink[]; seen?: string; telegram?: State['telegram']; directs?: State['directs'] }>>;
};

export const DEFAULT_HUB_SETTINGS: HubSettings = {
  interrupt: { direct: true, people: true, mail: false, mentions: false },
  people: [],
  mail: { newsletters: true, inbox: true, people: false },
};

const flag = z.boolean();
export const hubSettingsSchema = z.object({
  interrupt: z.object({ direct: flag, people: flag, mail: flag, mentions: flag }).strict(),
  people: z.array(z.object({ id: z.string().min(3).max(320), name: z.string().min(1).max(200), avatarUrl: z.string().url().max(1000).optional() }).strict()).max(PEOPLE),
  mail: z.object({ newsletters: flag, inbox: flag, people: flag }).strict(),
}).strict();
export const hubRouteSchema = z.object({ notify: flag, memory: flag, feed: flag }).strict();

const empty = (): State => ({ settings: structuredClone(DEFAULT_HUB_SETTINGS), routes: {}, items: [], telegram: { offset: 0, chats: [] }, directs: {}, shared: [], seen: {}, owners: {}, legacy: {} });

export class HubStore {
  private state: State = empty();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private canWrite = true;
  readonly problem: string | null = null;

  constructor(private readonly file: string, private readonly sealer: Sealer, private readonly now: () => number = Date.now, private readonly writeDelayMs = 5_000) {
    if (!fs.existsSync(file)) return;
    try {
      const stored = JSON.parse(sealer.open(JSON.parse(fs.readFileSync(file, 'utf8')))) as Partial<State>;
      const settings = hubSettingsSchema.safeParse(stored.settings);
      this.state = {
        ...empty(),
        ...(settings.success ? { settings: settings.data } : {}),
        routes: Object.fromEntries(Object.entries(stored.routes || {}).flatMap(([key, value]) => { const route = hubRouteSchema.safeParse(value); return route.success ? [[key, route.data]] : []; })),
        items: Array.isArray(stored.items) ? stored.items : [],
        telegram: { offset: Number(stored.telegram?.offset) || 0, chats: Array.isArray(stored.telegram?.chats) ? stored.telegram!.chats : [] },
        directs: stored.directs && typeof stored.directs === 'object' ? stored.directs : {},
        shared: Array.isArray(stored.shared) ? stored.shared : [],
        seen: stored.seen && typeof stored.seen === 'object' ? stored.seen : {},
        owners: stored.owners && typeof stored.owners === 'object' ? stored.owners : {},
        legacy: stored.legacy && typeof stored.legacy === 'object' ? stored.legacy : {},
      };
      this.prune();
    } catch {
      this.problem = 'The saved inbox could not be read. Its original file was kept.';
      try {
        const backup = `${file}.unreadable`;
        fs.renameSync(file, fs.existsSync(backup) ? `${backup}.${Date.now()}` : backup);
      } catch { this.canWrite = false; }
    }
  }

  private prune() {
    const oldest = new Date(this.now() - HUB_DAYS * 86_400_000).toISOString();
    // A busy channel may not push mail and direct messages out of the list.
    const plain = new Map<string, number>();
    this.state.items = this.state.items.filter(item => item.at >= oldest).sort((a, b) => b.at.localeCompare(a.at)).filter(item => {
      if (item.kind !== 'message') return true;
      const key = `${item.app}:${item.place.id}`, count = (plain.get(key) || 0) + 1;
      plain.set(key, count);
      return count <= PLACE_MESSAGES;
    }).slice(0, HUB_ITEMS);
    this.state.shared = this.state.shared.filter(link => link.at >= oldest).slice(0, SHARED);
  }
  private save() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; try { this.flush(); } catch { /* the next change tries again */ } }, this.writeDelayMs);
    this.timer.unref?.();
  }
  flush() {
    if (!this.canWrite) throw Error('The original inbox file must be kept.');
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${process.pid}.partial`;
    fs.writeFileSync(temporary, JSON.stringify(this.sealer.seal(JSON.stringify(this.state))), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }

  settings(): HubSettings { return structuredClone(this.state.settings); }
  setSettings(next: HubSettings) { this.state.settings = hubSettingsSchema.parse(next); this.save(); return this.settings(); }

  route(app: HubApp, placeId: string): HubRoute { return { ...(this.state.routes[`${app}:${placeId}`] || NO_ROUTE) }; }
  setRoute(app: HubApp, placeId: string, route: HubRoute) {
    const key = `${app}:${placeId}`;
    const next = hubRouteSchema.parse(route);
    if (!next.notify && !next.memory && !next.feed) delete this.state.routes[key];
    else {
      if (!(key in this.state.routes) && Object.keys(this.state.routes).length >= ROUTES) throw Object.assign(new Error('You have set the most channels this inbox can follow. Turn one off first.'), { status: 409 });
      this.state.routes[key] = next;
    }
    this.save();
    return this.route(app, placeId);
  }
  routes(app: HubApp): Array<{ placeId: string; route: HubRoute }> {
    return Object.entries(this.state.routes).flatMap(([key, route]) => key.startsWith(`${app}:`) ? [{ placeId: key.slice(app.length + 1), route: { ...route } }] : []);
  }

  /** True when the item is new here. */
  add(item: HubItem): boolean {
    if (this.state.items.some(known => known.id === item.id)) return false;
    this.state.items.unshift(item);
    this.prune();
    this.save();
    return this.state.items.some(known => known.id === item.id);
  }
  item(id: string): HubItem | undefined { return this.state.items.find(item => item.id === id); }
  items(filter: (item: HubItem) => boolean = () => true): HubItem[] { return this.state.items.filter(filter); }
  counts(): HubCounts { return hubCounts(this.state.items); }
  unread(app: HubApp, placeId?: string): number { return this.state.items.filter(item => !item.read && item.app === app && (placeId === undefined || item.place.id === placeId)).length; }
  markRead(match: (item: HubItem) => boolean): string[] {
    const changed: string[] = [];
    for (const item of this.state.items) if (!item.read && match(item)) { item.read = true; changed.push(item.id); }
    if (changed.length) this.save();
    return changed;
  }
  remove(match: (item: HubItem) => boolean) { const before = this.state.items.length; this.state.items = this.state.items.filter(item => !match(item)); if (this.state.items.length !== before) this.save(); }
  /** Bind the sealed operational projection before activating an account. Ambiguous
   * pre-owner records are retained in that same sealed file, never attached to a new account. */
  bindOwner(app: HubApp, owner: string | null): boolean {
    const before = this.state.owners[app];
    if (before === owner) return false;
    const original = this.state;
    if (owner === null && before === undefined && !original.items.some(item => item.app === app) &&
      !original.shared.some(link => link.app === app) && !this.routes(app).length && !original.seen[app] &&
      !(app === 'telegram' && (original.telegram.offset || original.telegram.chats.length)) &&
      !(app === 'discord' && Object.keys(original.directs).length)) return false;
    // forget replaces arrays and app-specific data. Only the small indexes are mutated in place.
    this.state = { ...original, owners: { ...original.owners }, legacy: { ...original.legacy }, routes: { ...original.routes }, seen: { ...original.seen } };
    try {
      if (before === undefined && !this.state.legacy[app]) {
        const legacy = { items: this.items(item => item.app === app), routes: Object.fromEntries(Object.entries(this.state.routes).filter(([key]) => key.startsWith(app + ':'))), shared: this.state.shared.filter(link => link.app === app), seen: this.state.seen[app], ...(app === 'telegram' ? { telegram: this.state.telegram } : {}), ...(app === 'discord' ? { directs: this.state.directs } : {}) };
        if (legacy.items.length || Object.keys(legacy.routes).length || legacy.shared.length || legacy.seen || legacy.telegram?.chats.length || legacy.telegram?.offset || Object.keys(legacy.directs || {}).length) this.state.legacy[app] = legacy;
      }
      this.forget(app);
      this.state.owners[app] = owner;
      this.flush();
      return true;
    } catch (error) { this.state = original; this.save(); throw error; }
  }
  /** Disconnecting an app takes its waiting messages, its choices and its kept chats away. */
  forget(app: HubApp) {
    this.state.items = this.state.items.filter(item => item.app !== app);
    for (const key of Object.keys(this.state.routes)) if (key.startsWith(`${app}:`)) delete this.state.routes[key];
    if (app === 'telegram') this.state.telegram = { offset: 0, chats: [] };
    if (app === 'discord') this.state.directs = {};
    this.state.shared = this.state.shared.filter(link => link.app !== app);
    delete this.state.seen[app];
    this.save();
  }

  /** Links from the places shown in Global Feed, newest first; one link is one row however often it is shared. */
  shared(): HubSharedLink[] { return this.state.shared.filter(link => this.state.routes[`${link.app}:${link.place.id}`]?.feed); }
  addShared(link: HubSharedLink) {
    this.state.shared = [link, ...this.state.shared.filter(known => known.url !== link.url)].slice(0, SHARED);
    this.save();
  }

  seen(app: HubApp): string { return this.state.seen[app] || ''; }
  setSeen(app: HubApp, value: string) { if (this.state.seen[app] !== value) { this.state.seen[app] = value.slice(0, 4000); this.save(); } }

  directs(): Array<HubPerson & { channelId: string }> { return Object.values(this.state.directs); }
  addDirect(channelId: string, person: HubPerson) {
    const known = this.state.directs[channelId];
    if (known && known.name === person.name && known.avatarUrl === person.avatarUrl) return;
    this.state.directs[channelId] = { ...person, channelId };
    const keys = Object.keys(this.state.directs);
    if (keys.length > 100) delete this.state.directs[keys[0]];
    this.save();
  }

  telegramOffset(): number { return this.state.telegram.offset; }
  setTelegramOffset(offset: number) { if (offset !== this.state.telegram.offset) { this.state.telegram.offset = offset; this.save(); } }
  telegramChats(): TelegramChat[] { return this.state.telegram.chats; }
  telegramChat(id: string): TelegramChat | undefined { return this.state.telegram.chats.find(chat => chat.id === id); }
  addTelegram(chat: Omit<TelegramChat, 'messages' | 'lastAt'>, message: HubMessage) {
    let known = this.telegramChat(chat.id);
    if (!known) { known = { ...chat, lastAt: message.at, messages: [] }; this.state.telegram.chats.push(known); }
    Object.assign(known, chat);
    const at = known.messages.findIndex(entry => entry.id === message.id);
    if (at >= 0) known.messages[at] = message; else known.messages.push(message);
    known.messages = known.messages.slice(-TELEGRAM_MESSAGES);
    if (message.at > known.lastAt) known.lastAt = message.at;
    this.state.telegram.chats.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
    this.state.telegram.chats.length = Math.min(this.state.telegram.chats.length, TELEGRAM_CHATS);
    this.save();
  }
  removeTelegramChat(id: string) { this.state.telegram.chats = this.state.telegram.chats.filter(chat => chat.id !== id); this.save(); }
}
