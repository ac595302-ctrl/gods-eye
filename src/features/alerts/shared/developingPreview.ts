import type { DevelopingSettings } from './alertTypes';
import { normalizeCanonicalNewsPublisher } from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';

/** What the developing-story rule would have done in the last days, from the reports that are kept (20 Dec 2026). The
 * server gives each story with the time that each publisher first carried it; the counting is here, so a change of the
 * rule shows its result at once. No model, no network. */
export type StoryTimeline = { id: string; label: string; topic: string | null; seen: number[]; sources?: Array<{ publisher: string; at: number }> };
export type StoryTimelines = { days: number; until: number; stories: StoryTimeline[]; limited: boolean };
export type DevelopingPreview = {
  /** The most publishers that one story had inside the window, for each two hours; `alert` when one would have opened. */
  bars: Array<{ from: number; most: number; alert: boolean }>;
  alerts: Array<{ id: string; label: string; at: number }>;
};
const HOUR = 3_600_000, BAR = 2 * HOUR, SAME_STORY = 72 * HOUR;

export function developingPreview({ days, until, stories }: StoryTimelines, rule: Pick<DevelopingSettings, 'topics' | 'publishers' | 'minPublishers' | 'windowMinutes'>): DevelopingPreview {
  const start = until - days * 24 * HOUR, span = rule.windowMinutes * 60_000, topics = rule.topics.map(topic => topic.toUpperCase());
  const bars = Array.from({ length: days * 12 }, (_item, index) => ({ from: start + index * BAR, most: 0, alert: false })), alerts: DevelopingPreview['alerts'] = [];
  for (const story of stories) {
    if (topics.length && !topics.includes(String(story.topic || '').toUpperCase())) continue;
    const publishers = new Set((rule.publishers || []).map(publisher => normalizeCanonicalNewsPublisher(publisher)));
    const seen = publishers.size ? (story.sources || []).filter(source => publishers.has(normalizeCanonicalNewsPublisher(source.publisher))).map(source => source.at).sort((a,b) => a-b) : story.seen;
    let first = 0, last = -Infinity;
    for (let index = 0; index < seen.length; index += 1) {
      const at = seen[index];
      while (at - seen[first] > span) first += 1;
      if (at < start || at > until) continue;
      const bar = bars[Math.min(bars.length - 1, Math.floor((at - start) / BAR))], count = index - first + 1;
      bar.most = Math.max(bar.most, count);
      // A story opens one alert; later reports join it for 72 hours.
      if (count >= rule.minPublishers && at - last > SAME_STORY) { last = at; bar.alert = true; alerts.push({ id: story.id, label: story.label, at }); }
    }
  }
  return { bars, alerts: alerts.sort((a, b) => b.at - a.at) };
}
