import { z } from 'zod';
import { publicXQuery } from '../../shared/xPublicQuery';
import { postFromStatus, X_DEFAULT_SOURCES } from './xFeed';
import type { BlueskyPost } from './blueskyFeed';
import { requestXReadJson } from '../../../external-apps/server/connectors/xReadRuntime';
import type { DurableXReadCooldownOwner } from '../../../external-apps/server/connectors/xReadCooldown';
import type { XReadTransport } from '../../../external-apps/server/connectors/drivers/x/xTransport';

const page = z.object({
  data: z.array(z.object({
    id: z.string().regex(/^\d{2,20}$/), author_id: z.string(), text: z.string(), created_at: z.string(),
    public_metrics: z.record(z.string(), z.number()).optional(),
    entities: z.object({ urls: z.array(z.object({ url: z.string(), expanded_url: z.string() })).optional() }).optional(),
  })).max(30).optional(),
  includes: z.object({ users: z.array(z.object({
    id: z.string(), username: z.string(), name: z.string(), protected: z.boolean(), profile_image_url: z.string().optional(),
  })) }).optional(), meta: z.object({ result_count: z.number() }),
});

/** Only an explicit, single operator read with the app bearer. Never use the
 * operator's account timeline or private watch terms as a public source. */
export async function searchPublicPublishers(token: () => string | undefined, access: Pick<DurableXReadCooldownOwner, 'assertEnabled'|'assertReady'|'recordRateLimit'>, transport: XReadTransport, selected: readonly string[] = X_DEFAULT_SOURCES.map(source => source.handle)) {
  access.assertEnabled('x.read');
  const key = token();
  if (!key) throw Error('X bearer token required');
  const { included, query } = publicXQuery(selected);
  if (!query) return [];
  const handles = new Set(included.map(handle => handle.toLowerCase()));
  const params = new URLSearchParams({
    query,
    max_results: '30', sort_order: 'recency', expansions: 'author_id',
    'tweet.fields': 'author_id,created_at,public_metrics,entities', 'user.fields': 'username,name,protected,profile_image_url',
  });
  const { payload } = await requestXReadJson(key, '/2/tweets/search/recent', params, access, transport);
  access.assertEnabled('x.read');
  if (key !== token()) throw Error('X settings changed');
  const result = page.parse(payload);
  const authors = new Map(result.includes?.users.map(u => [u.id, u]));
  const posts: BlueskyPost[] = [];
  for (const row of result.data || []) {
    const user = authors.get(row.author_id), stats = row.public_metrics;
    if (!user || user.protected || !handles.has(user.username.toLowerCase())) continue;
    const urls = row.entities?.urls || [];
    const post = postFromStatus({
      type: 'status', id: row.id, text: row.text, created_timestamp: Date.parse(row.created_at) / 1000,
      author: { id: user.id, screen_name: user.username, name: user.name, avatar_url: user.profile_image_url },
      likes: stats?.like_count, reposts: stats?.retweet_count, replies: stats?.reply_count, quotes: stats?.quote_count,
      card: urls.length ? {url: urls[0].url} : null,
      raw_text: { facets: urls.map(url => ({type: 'url', original: url.url, replacement: url.expanded_url})) },
    });
    if (post) posts.push({ ...post, readVia: 'x-api' });
  }
  if (result.meta.result_count && !posts.length) throw Error('Missing public authors');
  return posts;
}
