/** The hub (owner, 19 Dec 2026: "Make this into a hub of things"): the person's own mail, bots and messages in one
 * inbox. These types are shared by the server's hub and its pages. No secret is in any of them. */
export const HUB_APPS = ['gmail', 'discord', 'telegram', 'slack', 'bluesky'] as const;
export type HubApp = typeof HUB_APPS[number];
export const HUB_APP_NAME: Record<HubApp, string> = { gmail: 'Gmail', discord: 'Discord', telegram: 'Telegram', slack: 'Slack', bluesky: 'Bluesky' };

/** The most characters each app takes in one message. */
export const HUB_TEXT_LIMIT: Record<HubApp, number> = { gmail: 4000, discord: 2000, telegram: 4096, slack: 4000, bluesky: 1000 };
/** The text that goes out: the person's words, and the story's address where the app has no card for it. */
export function hubOutgoingText(app: HubApp, text: string, link?: { url: string; title: string } | null): string {
  const joined = (parts: Array<string | undefined>, between: string) => parts.filter(Boolean).join(between);
  if (app === 'telegram') return joined([text, link ? `${link.title}\n${link.url}` : ''], '\n\n');
  if (app === 'bluesky') return joined([text, link?.url], '\n');
  if (app === 'slack') {
    const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return joined([escape(text), link ? `<${link.url}|${escape(link.title).replace(/\|/g, '-')}>` : ''], '\n');
  }
  return text;
}
/** What to say when a message is too long to send whole; empty when it fits. Nothing is ever cut. */
export function hubTooLong(app: HubApp, outgoing: string): string {
  const over = outgoing.length - HUB_TEXT_LIMIT[app];
  return over > 0 ? `${HUB_APP_NAME[app]} takes ${HUB_TEXT_LIMIT[app].toLocaleString('en-US')} characters in one message. This one is ${over.toLocaleString('en-US')} too long.` : '';
}

/** direct: sent to the person or to their bot. mention: names them. message: anything else in a place they follow. */
export type HubKind = 'mail' | 'direct' | 'mention' | 'message';
export type HubPerson = { id: string; name: string; avatarUrl?: string };
export type HubPlaceRef = { id: string; name: string; group?: string };

export type HubItem = {
  id: string;
  app: HubApp;
  kind: HubKind;
  place: HubPlaceRef;
  from: HubPerson;
  title?: string;
  text: string;
  at: string;
  url?: string;
  links: string[];
  read: boolean;
  canReply: boolean;
  newsletter?: boolean;
  owner?: string;
  mailSource?: { messageId: string; mailboxKey: string };
  /** The alert rule whose words this message holds. */
  rule?: string;
};

/** Rows as the inbox shows them: the waiting messages of one group are one row. */
export type HubRow = HubItem & { count: number; itemIds: string[] };
export type HubCounts = { total: number; mail: number; messages: number; mentions: number };

export type HubAppState = {
  app: HubApp;
  connected: boolean;
  status: 'off' | 'connecting' | 'on' | 'problem';
  account?: string;
  /** Opaque connection lifetime, not a provider credential. */
  owner?: string;
  /** What to do next, in plain words. */
  problem?: string;
  /** With a problem that repairs itself (the service does not answer, no internet): there is nothing for the person to do. */
  trying?: boolean;
  /** Discord: the page that adds the bot to a server. */
  inviteUrl?: string;
  /** Telegram: the bot's public page. */
  botUrl?: string;
  groupsReadable?: boolean;
};

/** Where one channel or chat goes. Each is off until the person turns it on. */
export type HubRoute = { notify: boolean; memory: boolean; feed: boolean };
/** A link someone shared in a place the person shows in Global Feed. */
export type HubSharedLink = { url: string; title?: string; by: string; app: HubApp; place: HubPlaceRef; at: string; text: string };
export const NO_ROUTE: HubRoute = { notify: false, memory: false, feed: false };

export type HubInterrupt = { direct: boolean; people: boolean; mail: boolean; mentions: boolean };
export type HubMailScope = { newsletters: boolean; inbox: boolean; people: boolean };
export type HubSettings = { interrupt: HubInterrupt; people: HubPerson[]; mail: HubMailScope };

export type HubPlace = {
  id: string;
  name: string;
  kind: 'channel' | 'direct' | 'group';
  topic?: string;
  canSend: boolean;
  unread: number;
  route: HubRoute;
};
export type HubGroup = { id: string; name: string; iconUrl?: string; unread: number; places: HubPlace[] };

/** A link shown as a story. `objectId` and `publisher` are there when the story is kept in the person's Memory. */
export type HubLinkCard = { url: string; title: string; objectId?: string; imageUrl?: string; publisher?: string };
export type HubMessage = {
  id: string;
  from: HubPerson & { bot?: 'mine' | 'other' };
  text: string;
  at: string;
  links: string[];
  images: Array<{ url: string; width?: number; height?: number; name: string }>;
  files: Array<{ name: string; url?: string }>;
  reactions: Array<{ label: string; count: number }>;
  cards: HubLinkCard[];
  replyTo?: { name: string; text: string };
};
export type HubMessages = { place: HubPlace; group: string; messages: HubMessage[]; earlier: boolean };

export type HubEvent =
  /** `states`: with `ready` only, so that a window hears of a connection that failed before it opened. */
  | { type: 'ready' | 'changed'; counts: HubCounts; states?: HubAppState[] }
  | { type: 'item'; counts: HubCounts; item: HubItem; interrupt: boolean }
  | { type: 'state'; state: HubAppState }
  /** Something new in a place that is open on screen. */
  | { type: 'place'; app: HubApp; place: string };

/** One AI app on this computer, for the Agent access page. */
export const AGENT_APPS = ['claude', 'grok', 'codex', 'gemini', 'opencode'] as const;
export type AgentApp = typeof AGENT_APPS[number];
export const AGENT_APP_NAME: Record<AgentApp, string> = { claude: 'Claude', grok: 'Grok', codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode' };
export type AgentAppState = {
  app: AgentApp;
  installed: boolean;
  added: boolean;
  /** The name of the app that God's Eye can open here, or the word to type in a terminal window. */
  opens?: string;
  types?: string;
  /** The file the setting goes in, with the home folder written as ~. */
  settingFile: string;
  setting: string;
  read: boolean;
  prepare: boolean;
  send: boolean;
  lastUsedAt?: string;
};
export type AgentActivity = { id: string; at: string; app: string; text: string; waits?: string };

export const hubItemId = (app: HubApp, place: string, message: string) => `${app}:${place}:${message}`;

/** The plain web links in a message, without the punctuation that follows them, at most eight. */
export function linksIn(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`|]+/gi)) {
    let link = match[0].replace(/[.,;:!?*_]+$/, '');
    // A closing bracket belongs to the sentence unless the address opened one.
    while (/[)\]}]$/.test(link) && !link.includes({ ')': '(', ']': '[', '}': '{' }[link.slice(-1)]!)) link = link.slice(0, -1).replace(/[.,;:!?]+$/, '');
    if (link.length <= 2000 && URL.canParse(link)) found.add(link);
    if (found.size >= 8) break;
  }
  return [...found];
}

export function hubCounts(rows: readonly HubItem[]): HubCounts {
  const counts: HubCounts = { total: 0, mail: 0, messages: 0, mentions: 0 };
  for (const item of rows) {
    if (item.read) continue;
    counts.total += 1;
    if (item.kind === 'mail') counts.mail += 1;
    else if (item.kind === 'mention') counts.mentions += 1;
    else counts.messages += 1;
  }
  return counts;
}

/** Waiting group messages from one place become one row with a count; everything else keeps its own row. */
export function hubRows(items: readonly HubItem[]): HubRow[] {
  const rows: HubRow[] = [];
  const groups = new Map<string, HubRow>();
  for (const item of items) {
    const key = item.kind === 'message' ? `${item.app}:${item.place.id}:${item.read ? 'read' : 'new'}` : '';
    const row = key ? groups.get(key) : undefined;
    if (row) { row.count += 1; row.itemIds.push(item.id); continue; }
    const next: HubRow = { ...item, count: 1, itemIds: [item.id] };
    rows.push(next);
    if (key) groups.set(key, next);
  }
  return rows;
}
