import { decodeHtmlText } from '../../../../shared/htmlText';
import { hashtagsIn, type CuratedChannel, type VideoItem } from '../../shared/videoFeed';

/** A YouTube channel's public Atom feed (no key, official): the latest videos with title, description, thumbnail,
 * publish time, view count and star-rating count (YouTube's public like count). Live state is not in the feed; it is
 * read from the Data API when the operator has added a key, and stays "unknown" otherwise. */
export function parseYoutubeFeed(xml: string, channel: CuratedChannel, observedAt: string): VideoItem[] {
  const text = (block: string, tag: string) => { const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(block); return match ? decodeHtmlText(match[1].trim()) : ''; };
  const attribute = (block: string, tag: string, name: string) => { const match = new RegExp(`<${tag}\\s[^>]*${name}="([^"]*)"`).exec(block); return match ? decodeHtmlText(match[1]) : ''; };
  const items: VideoItem[] = [];
  for (const [, entry] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const id = text(entry, 'yt:videoId');
    if (!/^[\w-]{6,20}$/.test(id)) continue;
    const description = text(entry, 'media:description').slice(0, 5000);
    // Keep the platform's explicit Shorts page when the channel supplies one; the video key still uses the same ID.
    const alternate = attribute(entry, 'link', 'href');
    const page = alternate === `https://www.youtube.com/shorts/${id}` ? alternate : `https://www.youtube.com/watch?v=${id}`;
    const views = Number(attribute(entry, 'media:statistics', 'views')), likes = Number(attribute(entry, 'media:starRating', 'count'));
    items.push({
      schema: 'gods-eye.video.v1', key: `video:youtube:${id}`, platform: 'youtube', platformId: id,
      url: page, title: text(entry, 'title').slice(0, 300) || 'Untitled video', description,
      hashtags: hashtagsIn(description), thumbnail: attribute(entry, 'media:thumbnail', 'url') || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      channel: { id: channel.id, name: text(entry, 'name') || channel.name, url: `https://www.youtube.com/channel/${channel.id}` },
      publishedAt: text(entry, 'published'), ...(text(entry, 'updated') ? { updatedAt: text(entry, 'updated') } : {}),
      live: 'unknown',
      ...(Number.isFinite(views) ? { stats: { views, ...(Number.isFinite(likes) ? { likes } : {}), observedAt, source: 'YouTube channel feed' } } : {}),
      categories: channel.categories, source: 'YouTube channel feed', licence: 'platform-terms',
    });
  }
  return items.filter((item) => item.publishedAt);
}
