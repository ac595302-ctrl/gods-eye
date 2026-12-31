import fs from 'node:fs';
import type { RadioStation } from '../../shared/radio';

/** The last station lists from the directory, by search. A list counts as current for ten minutes; an older one is still
 * given, marked not fresh, so Radio can show it while a new one is read.
 *
 * Owner: Global Feed radio. It is a copy of directory answers that can be rebuilt at any time: at most 64 lists in memory
 * and the 12 newest in one file beside the logos. A list older than seven days, a damaged row or a damaged file is
 * ignored. The stations shown are kept in Unified Memory by radioMemory.ts, not here. */
const FRESH_MS = 10 * 60_000, KEEP_MS = 7 * 24 * 60 * 60_000, LIST_LIMIT = 64, FILE_LISTS = 12, SAVE_MS = 4_000, FILE_BYTES = 4_000_000;

const text = (value: unknown) => typeof value === 'string';
const usable = (value: unknown): value is RadioStation => {
  const station = (value || {}) as Record<string, unknown>;
  return text(station.id) && text(station.name) && text(station.stream) && (station.stream as string).startsWith('https://') && text(station.homepage)
    && text(station.favicon) && text(station.country) && text(station.countryCode) && text(station.language) && text(station.codec)
    && Array.isArray(station.tags) && station.tags.every(text);
};

export function createStationLists(deps: { now: () => number; file?: string }) {
  const { now, file } = deps, lists = new Map<string, { at: number; stations: RadioStation[] }>();
  let loaded = !file, timer: ReturnType<typeof setTimeout> | undefined;
  const load = () => {
    if (loaded) return;
    loaded = true;
    try {
      if (fs.statSync(file!).size > FILE_BYTES) return;
      const saved = JSON.parse(fs.readFileSync(file!, 'utf8')) as { version?: unknown; lists?: unknown };
      if (saved.version !== 1 || !Array.isArray(saved.lists)) return;
      for (const row of saved.lists.slice(-FILE_LISTS)) {
        const { key, at, stations } = (row || {}) as Record<string, unknown>;
        if (!text(key) || typeof at !== 'number' || !(at <= now()) || now() - at > KEEP_MS || !Array.isArray(stations)) continue;
        const good = stations.filter(usable);
        if (good.length && !lists.has(key as string)) lists.set(key as string, { at, stations: good });
      }
    } catch { /* first use, or a damaged file: start empty */ }
  };
  const save = () => {
    timer = undefined;
    try {
      const newest = [...lists].sort((a, b) => a[1].at - b[1].at).slice(-FILE_LISTS).map(([key, list]) => ({ key, ...list }));
      fs.writeFileSync(file + '.tmp', JSON.stringify({ version: 1, lists: newest }), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file!);
    } catch { /* kept in memory; the next answer tries again */ }
  };
  return {
    get(key: string): { stations: RadioStation[]; at: number; fresh: boolean } | undefined {
      load();
      const list = lists.get(key);
      if (!list || now() - list.at > KEEP_MS) return undefined;
      return { ...list, fresh: now() - list.at < FRESH_MS };
    },
    set(key: string, stations: RadioStation[]) {
      load();
      lists.delete(key);
      if (lists.size >= LIST_LIMIT) lists.delete(lists.keys().next().value as string);
      lists.set(key, { at: now(), stations });
      if (file && stations.length && !timer) { timer = setTimeout(save, SAVE_MS); timer.unref?.(); }
    },
    /** The person has left: what the file holds goes out of memory, and the next view reads it again. */
    release() { if (file && !timer && loaded) { lists.clear(); loaded = false; } },
    /** Writes a waiting save now (tests). */
    flush() { if (timer) { clearTimeout(timer); save(); } },
  };
}
