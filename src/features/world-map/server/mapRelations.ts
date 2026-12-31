import express, { type Express, type RequestHandler } from 'express';
import { ARTICLE_LINK_LIMITS, type SharedArticleLinks, type StoryRef } from '../../../platform/memory/server/articleLinks';

/** The Relations view of Ask Map: what the stories on the map are linked to in Unified Memory. Read-only; no model. */
export function registerMapRelationsRoute(app: Express, deps: { read: RequestHandler; store: () => { readSharedArticleLinks(stories: readonly StoryRef[]): SharedArticleLinks } }) {
  app.post('/api/world-map/relations', deps.read, express.json({ limit: '512kb' }), (req, res) => {
    // Linked labels are read without a per-key policy, as in the place reads: the local operator only.
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) return void res.status(403).json({ error: 'Relation reads require the local operator.' });
    const stories = req.body?.stories;
    const valid = (story: any) => story && typeof story.key === 'string' && story.key.length > 0 && story.key.length <= 256
      && (story.articleIds === undefined || Array.isArray(story.articleIds) && story.articleIds.length <= 20 && story.articleIds.every((id: unknown) => typeof id === 'string' && /^[A-Za-z0-9_:.-]{4,160}$/.test(id)))
      && (story.url === undefined || typeof story.url === 'string' && story.url.length <= 4000);
    if (!Array.isArray(stories) || stories.length > ARTICLE_LINK_LIMITS.stories || !stories.every(valid))
      return void res.status(400).json({ error: `stories is a list of at most ${ARTICLE_LINK_LIMITS.stories} stories, each with a key and its article IDs or web address.` });
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(deps.store().readSharedArticleLinks(stories.map((story: any) => ({ key: story.key, articleIds: story.articleIds, url: story.url })))); }
    catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : 'Relations could not be read.' }); }
  });
}
