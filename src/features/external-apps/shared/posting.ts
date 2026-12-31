import { z } from 'zod';

/** Where a report goes (owner, 26 Dec 2026: "opens the platform in question with the account in question in the location
 * in question"). An account is set up in External Apps or in the Share panel of Report Studio; both edit this one list.
 *
 * God's Eye opens the page of the place with the text filled in where the site takes one. The person presses Post there.
 * Bluesky, and the chats of a connected bot, go out from the app itself after a second, explicit press. */
export const POST_APPS = ['x', 'bluesky', 'threads', 'reddit', 'telegram', 'linkedin', 'mastodon', 'discord', 'slack'] as const;
export type PostApp = typeof POST_APPS[number];
export const POST_KINDS = ['post', 'reply', 'quote', 'message', 'community', 'chat', 'page'] as const;
export type PostKind = typeof POST_KINDS[number];

export const postPlaceSchema = z.object({ kind: z.enum(POST_KINDS), target: z.string().trim().min(1).max(500), name: z.string().trim().max(120).optional() }).strict();
export const postAccountSchema = z.object({
  id: z.string().uuid(), app: z.enum(POST_APPS),
  /** The name the person knows it by, usually the handle. It is shown, never used to sign in. */
  name: z.string().trim().min(1).max(80),
  /** Mastodon: the server of the account. */
  server: z.string().trim().toLowerCase().regex(/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/).max(120).optional(),
  /** X: this account may write posts longer than 280 characters. */
  long: z.boolean().optional(),
  /** `window`: a window of the app that keeps this account's sign-in apart. `browser`: the person's own browser. */
  opens: z.enum(['window', 'browser']),
  kind: z.enum(POST_KINDS).optional(),
  places: z.array(postPlaceSchema).max(20),
}).strict();
export const postingSchema = z.object({ accounts: z.array(postAccountSchema).max(24) }).strict()
  .refine(value => new Set(value.accounts.map(account => account.id)).size === value.accounts.length, 'Two accounts have one identity.');
export type PostPlace = z.infer<typeof postPlaceSchema>;
export type PostAccount = z.infer<typeof postAccountSchema>;
export type Posting = z.infer<typeof postingSchema>;

type AppFacts = { name: string; kinds: PostKind[]; limit: number; /** Its pages open in the person's own app or browser only. */ outside?: boolean; /** A bot of External Apps sends it. */ hub?: boolean; hosts: RegExp };
export const POST_APP: Record<PostApp, AppFacts> = {
  x: { name: 'X', kinds: ['post', 'reply', 'quote', 'message', 'community', 'page'], limit: 280, hosts: /(^|\.)(x|twitter)\.com$/ },
  bluesky: { name: 'Bluesky', kinds: ['post', 'reply', 'quote', 'message'], limit: 300, hosts: /(^|\.)bsky\.app$/ },
  threads: { name: 'Threads', kinds: ['post', 'reply', 'quote'], limit: 500, hosts: /(^|\.)threads\.(net|com)$/ },
  reddit: { name: 'Reddit', kinds: ['community', 'reply', 'message'], limit: 40_000, hosts: /(^|\.)(reddit\.com|redd\.it)$/ },
  telegram: { name: 'Telegram', kinds: ['message', 'post', 'chat'], limit: 4096, outside: true, hosts: /(^|\.)(t\.me|telegram\.me)$/ },
  linkedin: { name: 'LinkedIn', kinds: ['post', 'reply'], limit: 3000, hosts: /(^|\.)linkedin\.com$/ },
  mastodon: { name: 'Mastodon', kinds: ['post', 'reply'], limit: 500, hosts: /./ },
  discord: { name: 'Discord', kinds: ['chat'], limit: 2000, hub: true, hosts: /(^|\.)discord\.com$/ },
  slack: { name: 'Slack', kinds: ['chat'], limit: 4000, hub: true, hosts: /(^|\.)slack\.com$/ },
};
export const kindName = (app: PostApp, kind: PostKind) => kind === 'post' ? app === 'telegram' ? 'Choose a chat' : 'New post' : kind === 'reply' ? app === 'reddit' ? 'Comment' : 'Reply' : kind === 'quote' ? 'Quote' : kind === 'message' ? 'Message' : kind === 'community' ? app === 'reddit' ? 'Subreddit' : 'Community' : kind === 'chat' ? app === 'discord' || app === 'slack' ? 'Channel' : 'Bot chat' : 'Space or page';
/** What the place needs beside the text; null when the text is enough. */
export function targetAsk(app: PostApp, kind: PostKind): { label: string; hint: string } | null {
  if (kind === 'post') return null;
  if (kind === 'reply' || kind === 'quote') return { label: kind === 'reply' ? 'The post you answer' : 'The post you quote', hint: app === 'x' ? 'Its link, for example x.com/name/status/123' : 'Its link' };
  if (kind === 'message') return { label: 'To', hint: app === 'x' ? '@name, or the number of the account' : '@name' };
  if (kind === 'community') return app === 'reddit' ? { label: 'Subreddit', hint: 'r/name' } : { label: 'Community', hint: 'Its link, for example x.com/i/communities/123' };
  if (kind === 'chat') return { label: 'Channel', hint: 'Choose a channel' };
  return { label: 'Address', hint: 'The link of the Space, list or page' };
}

const web = (value: string) => { try { const url = new URL(/^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`); return url.username || url.password ? null : (url.protocol = 'https:', url); } catch { return null; } };
const handle = (value: string) => value.trim().replace(/^https?:\/\/[^/]+\//i, '').replace(/^@/, '').replace(/^(u|user)\//i, '').replace(/\/.*$/, '');
/** The number of an X post in its link. */
export const xPostId = (link: string) => { const url = web(link); return url && POST_APP.x.hosts.test(url.hostname) ? url.pathname.match(/\/status(?:es)?\/(\d{5,25})(?:\/|$)/)?.[1] : undefined; };
/** The person and the record of a Bluesky post in its link. */
export function blueskyPostOf(link: string) { const url = web(link), found = url && POST_APP.bluesky.hosts.test(url.hostname) ? url.pathname.match(/^\/profile\/([^/]+)\/post\/([a-z0-9]{5,30})\/?$/i) : null; return found ? { actor: decodeURIComponent(found[1]), rkey: found[2] } : null; }

/** What is wrong with the place, in words; empty when it can be opened. */
export function targetProblem(app: PostApp, kind: PostKind, target: string, server?: string): string {
  const ask = targetAsk(app, kind), value = target.trim(); if (!ask) return '';
  if (!value) return kind === 'reply' || kind === 'quote' ? `Paste the link of ${ask.label.charAt(0).toLowerCase()}${ask.label.slice(1)}.` : kind === 'message' ? 'Say who the message is for.' : kind === 'chat' ? 'Choose a channel.' : `Fill in “${ask.label}”.`;
  if (kind === 'chat') return '';
  if (kind === 'message') return /^\d{2,20}$/.test(value) && app === 'x' || /^[\w.-]{2,60}$/.test(handle(value)) ? '' : 'This is not a name on the site.';
  if (kind === 'community' && app === 'reddit') return subreddit(value) ? '' : 'Write the subreddit as r/name.';
  const url = web(value), right = url && (app === 'mastodon' ? url.hostname === server || /^\/@/.test(url.pathname) : POST_APP[app].hosts.test(url.hostname));
  if (!right) return `This is not a link of ${POST_APP[app].name}.`;
  if (app === 'x' && (kind === 'reply' || kind === 'quote') && !xPostId(value)) return 'This link has no post. Open the post and copy its link.';
  if (app === 'bluesky' && (kind === 'reply' || kind === 'quote') && !blueskyPostOf(value)) return 'This link has no post. Open the post and copy its link.';
  if (app === 'x' && kind === 'community' && !/^\/i\/communities\/\d+/.test(url!.pathname)) return 'This is not the link of a community.';
  return '';
}
const subreddit = (value: string) => value.trim().replace(/^https?:\/\/(www\.|old\.)?reddit\.com/i, '').match(/^\/?(?:r\/)?([A-Za-z0-9_]{2,21})(?:\/.*)?$/)?.[1];

/** A page address longer than this is refused by some sites, so a long text is copied and not put into the address. */
const LONGEST_ADDRESS = 7500;
export type PostDraft = { text: string; title?: string; target?: string };
export type PostPage = { url: string; /** What the page has when it opens. */ filled: 'text' | 'title' | 'none' };
/** The page of a place. `filled` other than `text` means the person pastes the text; the caller copies it first. */
export function postPage(account: { app: PostApp; server?: string }, kind: PostKind, draft: PostDraft): PostPage {
  const { app } = account, target = (draft.target || '').trim(), problem = targetProblem(app, kind, target, account.server); if (problem) throw Error(problem);
  const make = (base: string, values: Record<string, string>, without?: Record<string, string>): PostPage => {
    const page = (fields: Record<string, string>) => { const url = new URL(base); url.search = Object.entries(fields).filter(([, value]) => value).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&'); return url.href; };
    const whole = page(values); if (whole.length <= LONGEST_ADDRESS) return { url: whole, filled: 'text' };
    return { url: page(without || {}), filled: without?.title || without?.subject ? 'title' : 'none' };
  };
  const link = web(target)?.href || '', { text } = draft, title = draft.title || '';
  if (kind === 'page') return { url: link, filled: 'none' };
  if (app === 'x') {
    if (kind === 'reply') { const id = xPostId(target)!; return make('https://x.com/intent/post', { in_reply_to: id, text }, { in_reply_to: id }); }
    if (kind === 'quote') return make('https://x.com/intent/post', { text, url: `https://x.com/i/status/${xPostId(target)}` });
    if (kind === 'message') return /^\d{2,20}$/.test(target) ? make('https://x.com/messages/compose', { recipient_id: target, text }, { recipient_id: target }) : { url: `https://x.com/${encodeURIComponent(handle(target))}`, filled: 'none' };
    if (kind === 'community') return { url: `https://x.com${new URL(link).pathname}`, filled: 'none' };
    return make('https://x.com/intent/post', { text });
  }
  if (app === 'bluesky') return kind === 'reply' ? { url: link, filled: 'none' } : kind === 'message' ? { url: 'https://bsky.app/messages', filled: 'none' } : make('https://bsky.app/intent/compose', { text: kind === 'quote' ? `${text}\n${link}` : text });
  if (app === 'threads') return kind === 'reply' ? { url: link, filled: 'none' } : make('https://www.threads.net/intent/post', kind === 'quote' ? { text, url: link } : { text });
  if (app === 'reddit') return kind === 'community' ? make(`https://www.reddit.com/r/${subreddit(target)}/submit/`, { type: 'TEXT', title, text }, { type: 'TEXT', title }) : kind === 'message' ? make('https://www.reddit.com/message/compose/', { to: handle(target), subject: title, message: text }, { to: handle(target), subject: title }) : { url: link, filled: 'none' };
  if (app === 'telegram') return kind === 'message' ? make(`https://t.me/${encodeURIComponent(handle(target))}`, { text }) : make('https://t.me/share/url', { url: text });
  if (app === 'linkedin') return kind === 'reply' ? { url: link, filled: 'none' } : make('https://www.linkedin.com/feed/', { shareActive: 'true', text }, { shareActive: 'true' });
  if (app === 'mastodon') { if (kind === 'reply') return { url: link, filled: 'none' }; if (!account.server) throw Error('Add the server of this Mastodon account first.'); return make(`https://${account.server}/share`, { text }); }
  throw Error('This place has no page to open.');
}

/** How many characters the site counts. X counts a link as 23 and a letter of many scripts, or an emoji, as two. */
export function postLength(app: PostApp, text: string): number {
  if (app !== 'x' && app !== 'mastodon') { const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: 'grapheme' }) => { segment(input: string): Iterable<unknown> } }).Segmenter; return Segmenter ? [...new Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length : [...text].length; }
  let links = 0; const rest = text.replace(/https?:\/\/[^\s]+/gi, () => { links += 1; return ''; });
  if (app === 'mastodon') return [...rest].length + links * 23;
  let sum = links * 23;
  for (const letter of rest) { const code = letter.codePointAt(0)!; sum += code <= 4351 || code >= 8192 && code <= 8205 || code >= 8208 && code <= 8223 || code >= 8242 && code <= 8247 ? 1 : 2; }
  return sum;
}
export const postLimit = (account: { app: PostApp; long?: boolean }) => account.app === 'x' && account.long ? 25_000 : POST_APP[account.app].limit;
/** What the button does, in words. */
export const pageWords = (account: { app: PostApp; name?: string }) => `Open ${POST_APP[account.app].name}${account.name ? ` as ${account.name}` : ''}`;
