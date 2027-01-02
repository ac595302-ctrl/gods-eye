/** First reports (owner, 26 Dec 2026: "God's Eye must beat such news reporting speed"): quick accounts on X often tell of
 * an event hours before a publisher does. This part finds what several of them say at the same time. It uses plain
 * words and no model. That accounts agree is not a confirmation, because many of them copy each other. */
/** A post on X in an alert, not a publisher's report. */
export const isPost = (source: { articleId: string; socialPost?: unknown }) => !!source.socialPost || source.articleId.startsWith('x:') || source.articleId.startsWith('bluesky:');
export type FirstPost = { id: string; handle: string; name: string; text: string; url: string; at: string; standing: 'quick' | 'official' | 'followed' };
/** `voices`: accounts that say it in words of their own. Accounts that carry each other's text count as one. */
export type FirstGroup = { posts: FirstPost[]; voices: number };

/** Words that say nothing about which event a post is about. */
const EMPTY = new Set(`the and for with from that this have has had are was were will would could should been being but not you your they their them his her him she its our out into over under about after before during while than then there here when where which who whom what why how all any some more most much many just now new news breaking update updates urgent alert developing latest live watch video footage image images photo photos reports report reported reportedly reporting says said say saying tells told tell according source sources via per amid also still very per can may might one two three four five first last today tonight yesterday tomorrow morning evening night week month year years days day hours hour minutes minute ago time per off own only other another such these those between against across near around through because if so no yes not isn aren doesn don didn won per http https www com gmt utc est`.split(/\s+/));
const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
/** The words of a post that carry its subject, each once. A plural counts as its singular. */
export function subjectWords(text: string): Set<string> {
  const plain = fold(text.replace(/https?:\/\/\S+/g, ' ').replace(/@\w+/g, ' ').replace(/\b(?:[A-Za-z]\.){2,}/g, match => match.replace(/\./g, '')));
  return new Set(plain.replace(/['’]s\b/g, '').split(/[^\p{L}\p{N}]+/u).map(word => word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word).filter(word => (word.length > 2 || word === 'us' || word === 'uk' || word === 'eu') && !EMPTY.has(word) && !/^\d{1,2}$/.test(word)));
}
/** What a speaker said, when a post has the form "Name of the speaker: words". Two answers from one interview share the
 * speaker and nothing else, so the speaker's name and office are no proof of one event. */
export function saidWords(text: string): Set<string> | null {
  const names = /(?<=^|\s)(?:\p{Lu}[\p{L}'’-]*\s+){0,6}\p{Lu}[\p{L}'’-]*:(?=\s)/gu;
  const whole = text.replace(/\b(?:[A-Za-z]\.){2,}/g, match => match.replace(/\./g, '')).replace(/\s+/g, ' '), lead = postTitle(whole).match(/^[^:.!?]{1,110}:(?=\s)/)?.[0];
  return lead && lead.split(/\s+/).length <= 16 ? subjectWords(whole.slice(whole.indexOf(lead) + lead.length).replace(names, ' ')) : null;
}
/** How rare each word is among the posts at hand: a word that every post has tells nothing. */
export function wordWeights(texts: ReadonlyArray<Set<string>>): (word: string) => number {
  const count = new Map<string, number>();
  for (const words of texts) for (const word of words) count.set(word, (count.get(word) || 0) + 1);
  return word => Math.log((texts.length + 20) / ((count.get(word) || 0) + 1));
}
/** 0 to 1: how much of the shorter post's subject the other one has too. Two shared words are not enough. */
export function sameSubject(left: Set<string>, right: Set<string>, weight: (word: string) => number): number {
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  let shared = 0, count = 0, all = 0;
  for (const word of small) { const value = weight(word); all += value; if (large.has(word)) { shared += value; count += 1; } }
  return count < 3 || !all ? 0 : shared / Math.max(all, 12);
}
export const SAME_EVENT = 0.3;

/** Groups of posts in which at least `minVoices` accounts tell of one event, in words of their own, within the window, newest group first. */
export function firstGroups(posts: readonly FirstPost[], rule: { minVoices: number; windowMinutes: number }, all: readonly FirstPost[] = posts): FirstGroup[] {
  const words = new Map(all.map(post => [post.id, subjectWords(post.text)])), said = new Map(posts.map(post => [post.id, saidWords(post.text)])), weight = wordWeights([...words.values()]), span = rule.windowMinutes * 60_000;
  const rows = [...posts].filter(post => (words.get(post.id)?.size || 0) >= 4).sort((a, b) => a.at.localeCompare(b.at)), used = new Set<string>(), groups: FirstGroup[] = [];
  for (const seed of rows) {
    if (used.has(seed.id)) continue;
    const start = Date.parse(seed.at), own = words.get(seed.id)!, quote = said.get(seed.id), group = [seed];
    const same = (post: FirstPost) => { const other = said.get(post.id); return sameSubject(own, words.get(post.id)!, weight) >= SAME_EVENT && (!quote || !other || sameSubject(quote, other, weight) >= SAME_EVENT); };
    for (const post of rows) if (post !== seed && !used.has(post.id) && Date.parse(post.at) >= start && Date.parse(post.at) - start <= span && same(post)) group.push(post);
    const voices = ownVoices(group.map(post => ({ account: accountKey(post.handle), words: words.get(post.id)! })));
    if (voices < rule.minVoices) continue;
    for (const post of group) used.add(post.id);
    groups.push({ posts: group, voices });
  }
  return groups.sort((a, b) => b.posts[0].at.localeCompare(a.posts[0].at));
}
/** Two accounts of one newsroom are one account. */
const accountKey = (handle: string) => handle.toLowerCase().replace(/(network|news|official|live)$/, '');
/** Accounts with a post in nearly the same words, or with a part of the other's words, stand together: one of them wrote it,
 * and the others passed it on. */
function ownVoices(posts: ReadonlyArray<{ account: string; words: Set<string> }>): number {
  const lead = new Map(posts.map(post => [post.account, post.account])), of = (account: string): string => lead.get(account) === account ? account : of(lead.get(account)!);
  posts.forEach((post, index) => { for (const other of posts.slice(index + 1)) if (of(other.account) !== of(post.account) && sameWords(post.words, other.words)) lead.set(of(other.account), of(post.account)); });
  return new Set([...lead.keys()].map(of)).size;
}
const sameWords = (left: Set<string>, right: Set<string>) => { let shared = 0; for (const word of left) if (right.has(word)) shared += 1; return shared / Math.max(1, left.size, right.size) >= 0.6 || Math.min(left.size, right.size) >= 8 && shared / Math.min(left.size, right.size) >= 0.8; };

/** The words that stand for an event: those that two posts share; of a single post, all of them. */
export function eventWords(posts: readonly FirstPost[]): string[] {
  const count = new Map<string, number>();
  for (const post of posts) for (const word of subjectWords(post.text)) count.set(word, (count.get(word) || 0) + 1);
  const all = [...count].sort((a, b) => b[1] - a[1]).map(([word]) => word), shared = all.filter(word => count.get(word)! > 1);
  return (shared.length >= 5 ? shared : all).slice(0, 30);
}
export type ReportWords = { headline: Set<string>; whole: Set<string> };
export const reportWords = (title: string, summary = ''): ReportWords => ({ headline: subjectWords(title), whole: subjectWords(`${title} ${summary.slice(0, 1200)}`) });
/** A publisher's report on the same subject: at least four of the event's words, and a fair part of the report's title. */
export function reportsSame(event: readonly string[], { headline, whole }: ReportWords): boolean {
  const words = new Set(event);
  const hits = (text: Set<string>) => { let count = 0; for (const word of text) if (words.has(word)) count += 1; return count; };
  return hits(whole) >= Math.min(4, Math.max(3, words.size)) && hits(headline) >= Math.min(3, Math.max(2, Math.ceil(headline.size * 0.4)));
}

/** The post's first sentence, whole, without the shouting before it and the links after it. */
export function postTitle(text: string): string {
  const plain = text.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:[^\p{L}\p{N}@#"“'(]+|(?:BREAKING|JUST IN|UPDATE|URGENT|NEW|ALERT|DEVELOPING)(?:\s+NEWS)?\s*(?:[:|–—-]|(?=[^\p{L}\p{N}\s]))\s*)+/giu, '');
  const sentence = plain.match(/^.{24,}?[.!?…]["”']?(?=\s+["“'(@#]?\p{Lu}|\s*$)/u)?.[0] || plain;
  return (sentence.length > 480 ? sentence.slice(0, sentence.lastIndexOf(' ', 480)) : sentence).trim() || text.trim();
}
const span = (minutes: number) => minutes < 1 ? 'the same minute' : minutes < 60 ? `${minutes} minute${minutes === 1 ? '' : 's'}` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
/** Time between two moments in words, at most to the minute. */
export const timeBetween = (from: string, to: string) => inWords((Date.parse(to) - Date.parse(from)) / 60_000);
export const inWords = (minutes: number) => span(Math.max(0, Math.round(minutes)));
