import { namesIn } from '../../../shared/questionCoverage';
import type { VideoItem } from './videoFeed';

/** Videos about a Coverage Lens story (owner, 24 Nov 2026: "add videos as well, if available ... an actual newsroom for
 * that story"). A deterministic match, not a model call: a video belongs to the story when its title shares at least two
 * distinctive words with the story's headlines and it was published near the reporting. A video from one of the
 * story's own publishers is ranked first and said to be so. A title match is a lead to check, not proof of the same event. */
export type StoryArticle = { title: string; publisher?: string; publishedAt?: string; link?: string };
export type StoryVideo = { item: VideoItem; samePublisher: string | null; shared: string[]; articleLinks: string[] };

const STOP = new Set(('about after again against also among amid amidst before being between could during first from have into just more most news over said says some than that their them then there these they this those through under until were what when where which while will with would year years your video live watch report reports update latest breaking world today week says new').split(' '));
export const distinctiveWords = (text: string) => new Set(text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s'-]/g, ' ').split(/\s+/)
  .map((word) => word.replace(/^['-]+|['-]+$/g, '').replace(/'s$/, '')).filter((word) => word.length >= 4 && !STOP.has(word) && !/^\d+$/.test(word)));
const publisherName = (value: string) => value.toLowerCase().replace(/^the\s+/, '').replace(/\b(news|tv|television|channel|official|video|videos)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** "Reuters" is "Reuters"; "BBC News" is "BBC"; "CNBC Television" is "CNBC". Names shorter than three letters never match. */
export function samePublisher(channel: string, publisher: string) {
  const a = publisherName(channel), b = publisherName(publisher);
  if (a.length < 3 || b.length < 3) return false;
  return a === b || a.startsWith(b + ' ') || b.startsWith(a + ' ');
}

const DAY = 86_400_000;
export function matchStoryVideos(articles: StoryArticle[], videos: VideoItem[], limit = 12): StoryVideo[] {
  if (!articles.length) return [];
  // The story's words: those in at least two headlines, or every word when there is one headline.
  const counts = new Map<string, number>();
  for (const article of articles) for (const word of distinctiveWords(article.title)) counts.set(word, (counts.get(word) || 0) + 1);
  const story = new Set([...counts].filter(([, count]) => articles.length === 1 || count >= 2).map(([word]) => word));
  for (const word of distinctiveWords(articles[0].title)) story.add(word);
  const names = new Set(articles.flatMap((article) => namesIn(article.title)));
  const times = articles.map((article) => Date.parse(article.publishedAt || '')).filter(Number.isFinite);
  const from = times.length ? Math.min(...times) - 2 * DAY : -Infinity, to = times.length ? Math.max(...times) + 3 * DAY : Infinity;
  const seen = new Set<string>(), out: StoryVideo[] = [];
  for (const item of videos) {
    if (seen.has(item.key)) continue; seen.add(item.key);
    const at = Date.parse(item.publishedAt);
    if (Number.isFinite(at) && (at < from || at > to)) continue;
    const shared = [...distinctiveWords(item.title)].filter((word) => story.has(word));
    // Two ordinary words (court, fines) are in many stories of a day: one of the story's names, or a third word, makes it this one.
    if (shared.length < 2 || (names.size > 0 && shared.length < 3 && !shared.some((word) => names.has(word)))) continue;
    const own = articles.filter((article) => article.publisher && samePublisher(item.channel.name, article.publisher));
    out.push({ item, samePublisher: own[0]?.publisher || null, shared, articleLinks: own.flatMap((article) => article.link ? [article.link] : []) });
  }
  return out.sort((a, b) => Number(Boolean(b.samePublisher)) - Number(Boolean(a.samePublisher)) || b.shared.length - a.shared.length || b.item.publishedAt.localeCompare(a.item.publishedAt)).slice(0, limit);
}
