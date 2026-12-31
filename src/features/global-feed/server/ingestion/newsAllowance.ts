import type Database from 'better-sqlite3';
import type { NewsVolume } from '../../../../types/newsCollector';

/** What the background collector may add in a day (owner, 30 Nov 2026: "minimal writes").
 *
 * Measured on a copy of the operator's store: keeping an article costs about 0.9 MB of disk writes and adding it to Memory
 * another 2.4 MB (some 230 scattered database pages), and the collector brought 20,000 articles a day. `balanced` keeps
 * 5,000 and adds 1,500 of them to Memory by itself. The others stay retained and searchable in the feed, and join Memory
 * when the operator loads them in a feed, reads, saves or adds them: those paths do not ask this allowance.
 *
 * Spread over the day: at any moment the collector may have used the share of the day that has passed, plus a start. */
export const NEWS_VOLUMES: Record<NewsVolume, { keep: number; join: number; perSource: number }> = {
  light: { keep: 1_500, join: 300, perSource: 6 },
  balanced: { keep: 5_000, join: 1_500, perSource: 12 },
  everything: { keep: Number.POSITIVE_INFINITY, join: Number.POSITIVE_INFINITY, perSource: Number.POSITIVE_INFINITY },
};
export const isNewsVolume = (value: unknown): value is NewsVolume => typeof value === 'string' && Object.hasOwn(NEWS_VOLUMES, value);

export function createNewsAllowance(db: Database.Database, options: { now?: () => number; background?: () => boolean } = {}) {
  const now = options.now ?? Date.now;
  // Nothing is written while the app starts: a first write just after an install waits for the disk to take in the backup
  // clone, and held the start for more than 30 s (1 Dec 2026). The tables are made with the first article of the day.
  let made = false;
  const tables = () => { if (made) return; db.exec('CREATE TABLE IF NOT EXISTS news_collector_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);CREATE TABLE IF NOT EXISTS news_collector_joined(day TEXT PRIMARY KEY,kept INTEGER NOT NULL DEFAULT 0,joined INTEGER NOT NULL DEFAULT 0);'); made = true; };
  const one = <T,>(sql: string, ...values: unknown[]): T | undefined => { try { return db.prepare(sql).get(...values) as T | undefined; } catch { return undefined; } };
  const local = () => { const at = new Date(now()); return { day: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`, part: (at.getHours() * 60 + at.getMinutes()) / 1440 }; };
  const used = () => one<{ kept: number; joined: number }>('SELECT kept,joined FROM news_collector_joined WHERE day=?', local().day) ?? { kept: 0, joined: 0 };
  const volume = (): NewsVolume => { const value = one<{ value: string }>("SELECT value FROM news_collector_settings WHERE key='volume'")?.value; return isNewsVolume(value) ? value : 'balanced'; };
  const left = (limit: number, spent: number) => limit === Number.POSITIVE_INFINITY ? limit : Math.max(0, Math.floor(Math.min(limit, limit * (local().part + 0.06)) - spent));
  return {
    volume,
    setVolume(value: NewsVolume) { tables(); db.prepare("INSERT INTO news_collector_settings(key,value) VALUES('volume',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(value); },
    /** Articles the collector may still keep now, and how many of one source's list it takes. */
    keepLeft: () => left(NEWS_VOLUMES[volume()].keep, used().kept),
    perSource: () => NEWS_VOLUMES[volume()].perSource,
    /** Articles the collector may still add to Memory now. None on battery. */
    joinLeft: () => options.background?.() === false ? 0 : left(NEWS_VOLUMES[volume()].join, used().joined),
    note(kept: number, joined: number) {
      if (kept <= 0 && joined <= 0) return;
      tables();
      db.prepare('INSERT INTO news_collector_joined(day,kept,joined) VALUES(?,?,?) ON CONFLICT(day) DO UPDATE SET kept=kept+excluded.kept,joined=joined+excluded.joined').run(local().day, Math.max(0, kept), Math.max(0, joined));
      db.prepare('DELETE FROM news_collector_joined WHERE day<?').run(new Date(now() - 14 * 86_400_000).toISOString().slice(0, 10));
    },
    status() {
      const current = volume(), spent = used(), limit = NEWS_VOLUMES[current], whole = (value: number) => Number.isFinite(value) ? value : null;
      return { volume: current, keptToday: spent.kept, keepLimit: whole(limit.keep), joinedToday: spent.joined, joinLimit: whole(limit.join) };
    },
  };
}
export type NewsAllowance = ReturnType<typeof createNewsAllowance>;
