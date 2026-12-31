import type { VideoItem } from '../../shared/videoFeed';

/** Videos for a reader, by the same signals For You already holds (chosen topics and keywords), with what is on air
 * first and newer before older. A plain, explainable score: no model call and nothing inferred about the reader. */
export function rankVideosForYou(items: VideoItem[], interests: { topics: string[]; keywords: string[] }, now = Date.now()) {
  const keywords = interests.keywords.map((word) => word.trim().toLowerCase()).filter(Boolean);
  const scored = items.map((item) => {
    const text = `${item.title} ${item.description} ${item.hashtags.join(' ')}`.toLowerCase();
    // A keyword matches at a word start ("port" matches "port" and "ports", never "report").
    const matches = keywords.filter((word) => new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test(text));
    const topic = item.categories.some((category) => interests.topics.includes(category));
    const hours = Math.max(0, (now - (Date.parse(item.publishedAt) || 0)) / 3_600_000);
    const score = matches.length * 3 + (topic ? 2 : 0) + (item.live === 'live' ? 2.5 : 0) + Math.max(0, 2 - hours / 12);
    return { item, score, why: matches.length ? `Mentions ${matches.slice(0, 2).join(', ')}` : item.live === 'live' ? 'On air now' : topic ? 'In your topics' : 'Recent' };
  });
  return scored.sort((a, b) => b.score - a.score || b.item.publishedAt.localeCompare(a.item.publishedAt));
}
