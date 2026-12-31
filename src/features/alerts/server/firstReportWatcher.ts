import { FAST_X_ACCOUNTS, OFFICIAL_X_ACCOUNTS } from '../../global-feed/server/live/feedLiveSources';
import type { BlueskyPost } from '../../global-feed/server/social/blueskyFeed';
import type { XReading } from '../../global-feed/server/social/xReading';
import type { FirstReportState } from '../shared/alertTypes';
import { firstGroups, type FirstPost } from '../shared/firstReports';
import { publicSocialAlertArticle } from './socialAlertArticle';
import type { AlertEngine } from './alertEngine';

/** Reads the quick accounts, the officials and the people that the person follows on X while God's Eye is open, and hands
 * the alert engine what several of them tell at the same time, or what one of the person's own rules of words asks for.
 * It works only while reading X is on (the person's switch in Global Feed, Social) and while first reports are on in
 * Alerts. Between two rounds it looks twice, lightly, at the accounts that did not answer. It uses no model and no account, and it keeps no post: the posts live in the reader's bounded list. */
const EVERY_MS = 150_000, LOOKS = 3, FIRST_MS = 45_000, FRESH_MS = 120_000, YOUNG_MS = 3 * 3_600_000, MAX_SEEN = 4_000;

export function createFirstReportWatcher(deps: { engine: AlertEngine; x: Pick<XReading, 'status' | 'watch'>; recent?: () => Promise<ReadonlyArray<{ title: string; summary: string }>>; now?: () => number; everyMs?: number }) {
  const now = deps.now || Date.now, seen = new Set<string>(), official = new Set(OFFICIAL_X_ACCOUNTS.map(name => name.toLowerCase())), quick = new Set(FAST_X_ACCOUNTS.map(name => name.toLowerCase()));
  let seeded = false, working: Promise<number> | null = null, timer: ReturnType<typeof setInterval> | null = null, start: ReturnType<typeof setTimeout> | null = null, looks = 0;
  let last: { at: string; answered: number; asked: number } | null = null;
  const read = async (light?: number): Promise<number> => {
    const settings = deps.engine.settings().firstReports, people = deps.x.status();
    const breaking = deps.engine.settings().breakingReports;
    const wordRules = deps.engine.rules().some(rule => rule.enabled && !rule.situation && rule.sourceScope !== 'news');
    if ((!settings.enabled && !(breaking?.enabled && breaking.sourceScope !== 'news') && !wordRules) || !people.on || light !== undefined && last && last.answered >= last.asked) return 0;
    if (!seeded) { seeded = true; if (deps.recent) deps.engine.noteReports(await deps.recent().catch(() => [])); }
    const result = await deps.x.watch(FAST_X_ACCOUNTS, FRESH_MS, OFFICIAL_X_ACCOUNTS, light);
    last = { at: new Date(now()).toISOString(), answered: result.answered, asked: result.asked };
    const followed = new Set(people.people.map(row => row.handle.toLowerCase()));
    const standing = (handle: string): FirstPost['standing'] | null => official.has(handle) ? 'official' : quick.has(handle) ? 'quick' : followed.has(handle) ? 'followed' : null;
    const toPost = (post: BlueskyPost): FirstPost | null => {
      // A post that a quick account passed on counts as the writer's own words.
      const place = standing(post.handle.toLowerCase()) || (post.via || post.repostedBy ? 'quick' : null);
      return place && post.text.trim() ? { id: post.id, handle: post.handle, name: post.author?.displayName || post.publisher || post.handle, text: post.text, url: post.url, at: post.createdAt, standing: place } : null;
    };
    const publicPosts = result.posts.filter(post => !!toPost(post) && publicSocialAlertArticle({ ...post, platform: 'x' }, now()));
    const all = publicPosts.flatMap(post => toPost(post) || []), young = all.filter(post => { const age = now() - Date.parse(post.at); return age >= -300_000 && age <= YOUNG_MS; });
    let raised = 0;
    if (settings.enabled) for (const group of firstGroups(young, { minVoices: settings.minVoices, windowMinutes: 60 }, all)) if (deps.engine.raiseFirst({ ...group, rule: null, terms: [] })) raised += 1;
    // What the person asked for by name comes first, also from one account; then what several accounts tell.
    for (const post of publicPosts) {
      if (seen.has(post.id)) continue;
      seen.add(post.id);
      const article = publicSocialAlertArticle({ ...post, platform: 'x' }, now());
      if (article) raised += deps.engine.evaluate(article).filter(event => event.type !== 'updated').length;
    }
    if (seen.size > MAX_SEEN) for (const id of [...seen].slice(0, seen.size - MAX_SEEN)) seen.delete(id);
    return raised;
  };
  const check = (light?: number) => working ??= read(light).catch(() => 0).finally(() => { working = null; });
  return {
    check,
    state: (): FirstReportState => ({ readingX: deps.x.status().on, accounts: [...FAST_X_ACCOUNTS], officials: [...OFFICIAL_X_ACCOUNTS], followed: deps.x.status().people.map(row => row.handle), everySeconds: Math.round((deps.everyMs || EVERY_MS) / 1000), last }),
    start() {
      if (timer) return;
      start = setTimeout(() => void check(), FIRST_MS); start.unref?.();
      timer = setInterval(() => { looks += 1; void check(looks % LOOKS ? looks : undefined); }, (deps.everyMs || EVERY_MS) / LOOKS); timer.unref?.();
    },
    stop() { if (timer) clearInterval(timer); if (start) clearTimeout(start); timer = start = null; },
  };
}
export type FirstReportWatcher = ReturnType<typeof createFirstReportWatcher>;
