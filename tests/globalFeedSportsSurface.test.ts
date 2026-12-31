import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  GLOBAL_FEED_SURFACES,
  legacyFeatureForGlobalFeedSurface,
  resolveGlobalFeedSurface,
} from '../src/features/global-feed/runtime/for-you/globalFeedSurface';

assert.deepEqual(GLOBAL_FEED_SURFACES.map((surface) => surface.id), ['news', 'sports']);
assert.equal(resolveGlobalFeedSurface('sports'), 'sports');
assert.equal(resolveGlobalFeedSurface('SPORTS-COMMAND'), 'sports');
assert.equal(resolveGlobalFeedSurface('unknown'), 'news');
assert.equal(resolveGlobalFeedSurface(undefined), 'news');
assert.equal(legacyFeatureForGlobalFeedSurface('sports'), 'sports');
assert.equal(legacyFeatureForGlobalFeedSurface('news'), 'global-feed');

const globalFeed = fs.readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
const compatibilityHost = fs.readFileSync('src/features/global-feed/ui/sports/compat.tsx', 'utf8');
const runtimeRegistry = fs.readFileSync('src/platform/featureRuntimeRegistry.ts', 'utf8');
const presentationRegistry = fs.readFileSync('src/platform/featurePresentationRegistry.tsx', 'utf8');
const manifest = fs.readFileSync('src/platform/featureManifest.ts', 'utf8');
const newsStore = fs.readFileSync('src/store/useNewsStore.ts', 'utf8');
const unifiedNews = fs.readFileSync('src/features/global-feed/server/ingestion/unifiedNewsService.ts', 'utf8');
const sportsDesk = fs.readFileSync('src/features/global-feed/ui/sports/index.tsx', 'utf8');
const windowRenderer = fs.readFileSync('src/components/windows/WindowRenderer.tsx', 'utf8');

assert.match(globalFeed, /initialSurface\?: GlobalFeedSurface/);
assert.match(globalFeed, /data-global-feed-surface=\{surface\}/);
assert.match(globalFeed, /surface === 'sports'/);
assert.doesNotMatch(globalFeed, /<SportsCommand\s*\/>/);
// Pass 1 (4 Dec 2026): topics are one versioned set in shared/feedTopics.ts; Sports stays a built-in topic.
assert.match(fs.readFileSync('src/features/global-feed/shared/feedTopics.ts', 'utf8'), /\{ id: 'SPORTS', label: 'Sports', base: 'SPORTS'/);
assert.match(globalFeed, /onSurfaceChange\('sports'\)/);
assert.match(globalFeed, /\['sports-desk', 'Sports Desk'\]/);
assert.match(globalFeed, /<SportsDesk /);
assert.doesNotMatch(globalFeed, /GLOBAL_FEED_SURFACES\.map/);
assert.doesNotMatch(globalFeed, /One monitoring workspace for public reporting and sports intelligence/);
assert.match(compatibilityHost, /<GlobalFeed initialSurface="sports"/);
assert.match(runtimeRegistry, /sports:\s*\(\) => import\('\.\.\/features\/global-feed\/ui\/sports\/compat'\)/);
assert.doesNotMatch(runtimeRegistry, /sports:\s*\(\) => import\('\.\.\/features\/global-feed\/ui\/sports'\)/);
assert.match(windowRenderer, /getRouteModuleLoader\(routeId\)/);
assert.match(windowRenderer, /case 'sports'/);
assert.doesNotMatch(windowRenderer, /const Sports = lazy\(\(\) => import\('\.\.\/\.\.\/features\/global-feed\/ui\/sports'\)\)/);
assert.doesNotMatch(presentationRegistry, /item\('sports',\s*'Sports Command'/);
assert.match(presentationRegistry, /featureId:\s*'sports'/);
assert.match(manifest, /id:\s*'global-feed'[\s\S]*requiredCapabilityIds:\s*\['public-news',\s*'sports-data'\]/);
assert.match(manifest, /id:\s*'sports'[\s\S]*Compatibility/);
assert.doesNotMatch(newsStore, /scheduleNewsGraphIngest|projectArticleToWorldMemory|queueWorldMemoryIngest/);
assert.match(unifiedNews, /id: "espn-top"/);
assert.match(unifiedNews, /id: "cbs-sports-nfl"/);
assert.match(unifiedNews, /id: "cbs-sports-nba"/);
assert.match(unifiedNews, /id: "cbs-sports-mlb"/);
assert.match(unifiedNews, /id: "cbs-sports-nhl"/);
assert.match(unifiedNews, /id: "cbs-sports-wnba"/);
assert.match(unifiedNews, /id: "cbs-sports-college-football"/);
assert.match(unifiedNews, /id: "cbs-sports-soccer"/);
assert.match(unifiedNews, /id: "sky-sports-f1"/);
assert.match(unifiedNews, /id: "marca-la-liga"/);
assert.match(unifiedNews, /site\.api\.espn\.com\/apis\/site\/v2\/sports/);
assert.match(unifiedNews, /enrichSportsArticleImages/);
// One host only: the desk inside Global Feed. Its old second header and search are gone.
assert.doesNotMatch(sportsDesk, /embedded|Sports Command<\/h1>/);
assert.match(sportsDesk, /Sports data views/);
assert.match(sportsDesk, /Teams and players/);

console.log('Global Feed Sports surface tests passed.');
