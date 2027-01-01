import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildGlobalFeedWireArticles, globalFeedWireArticleKey } from '../src/features/global-feed/runtime/for-you/globalFeedWire';
import type { Article } from '../src/store/useNewsStore';

const articles: Article[] = [
  { id: 'older-copy', title: 'Alpha update', link: 'https://example.com/alpha?utm_source=x', source: 'Example', pubDate: '2026-07-27T10:00:00.000Z', contentSnippet: '', image: '' },
  { id: 'newer-copy', title: 'Alpha update revised', link: 'https://example.com/alpha?utm_source=y', source: 'Example', pubDate: '2026-07-27T12:00:00.000Z', contentSnippet: '', image: '' },
  { id: 'beta', title: 'Beta update', link: 'https://example.com/beta', source: 'Other', pubDate: '2026-07-27T11:00:00.000Z', contentSnippet: '', image: '' },
  { id: 'headline-only', title: 'No URL event', link: '', source: 'Wire Desk', pubDate: '2026-07-27T09:00:00.000Z', contentSnippet: '', image: '' },
];
const wire = buildGlobalFeedWireArticles(articles);
assert.equal(wire.length, 3);
assert.deepEqual(wire.map((article) => article.id), ['newer-copy', 'beta', 'headline-only']);
assert.equal(globalFeedWireArticleKey(articles[3]), 'headline:wire desk:no url event');
assert.equal(buildGlobalFeedWireArticles(articles, 1).length, 1);

const versions = ['story?id=8', 'story?id=9', 'Story?id=8', 'story?utm_campaign=wire&id=8#top']
  .map((path, index) => ({ ...articles[0], id: String(index), link: 'https://example.com/' + path }));
assert.deepEqual(buildGlobalFeedWireArticles(versions).map(a => a.id), ['0', '1', '2'],
  'ignore tracking and fragments, preserve article id and path case');

const globalFeed = fs.readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
const liveWire = fs.readFileSync('src/features/global-feed/ui/GlobalFeedLiveWire.tsx', 'utf8');
const timeline = fs.readFileSync('src/features/global-feed/ui/GlobalFeedTimeline.tsx', 'utf8');
const timelineCompat = fs.readFileSync('src/features/global-feed/ui/timeline/index.tsx', 'utf8');
const externalApps = fs.readFileSync('src/features/external-apps/compat/index.tsx', 'utf8');
const externalWorkspace = fs.readFileSync('src/features/external-apps/ui/index.tsx', 'utf8');
const flashService = fs.readFileSync('src/features/external-apps/runtime/flashWireService.ts', 'utf8');
const manifest = fs.readFileSync('src/platform/featureManifest.ts', 'utf8');
const presentation = fs.readFileSync('src/platform/featurePresentationRegistry.tsx', 'utf8');
const runtime = fs.readFileSync('src/platform/featureRuntimeRegistry.ts', 'utf8');
const newsStore = fs.readFileSync('src/store/useNewsStore.ts', 'utf8');

assert.match(globalFeed, /GlobalFeedViewMode = 'for-you' \| 'feed' \| 'wire' \| 'watch' \| 'radio' \| 'lens' \| 'timeline' \| 'saved' \| 'memory-review' \| 'social'/);
assert.match(globalFeed, /\['social', 'Social Feed'\]/);
assert.match(globalFeed, /\['wire', 'Live Wire'\][\s\S]*\['lens', 'Coverage Lens'\][\s\S]*\['timeline', 'Timeline'\][\s\S]*\['memory-review', 'Review'\]/);
assert.match(globalFeed, /\['memory-review', 'Review'\]/);
assert.match(globalFeed, /viewMode === 'wire'[\s\S]*overflow-hidden/);
// 11 Nov owner decision (d3cb103b): the Live Wire shows the same Published window as the grid.
assert.match(globalFeed, /const windowedFeed = useMemo\(\(\) => applyDayWindow\(feedDayWindowExempt \? activeFeedArticles : livePublications\(activeFeedArticles\),/);
// 18 Dec: the list is the window's stories held in pages while the operator reads (Keep reading), for the grid and the Wire.
assert.match(globalFeed, /articles: windowedFeed\.shown \}/);
assert.match(globalFeed, /<GlobalFeedLiveWire articles=\{unreadFeed\.shown\}/);
// The Timeline's records pass through the saved-investigation lens once per change (a memo), then reach the Timeline.
assert.match(globalFeed, /const timelineShown = useMemo\(\(\) => timelineRecords\.filter\(record => investigationLens\.matches\(/, 'timeline retains the shared saved-investigation scope');
assert.match(globalFeed, /<GlobalFeedTimeline selectedEvidence=\{selectedEvidence\} records=\{timelineShown\}/, 'the Timeline reads the lens-scoped records');
assert.doesNotMatch(globalFeed, /fetchFlashWireUpdates|startFlashWirePoller|useFlashWireStore/);
assert.match(liveWire, /buildGlobalFeedWireArticles\(articles\)/);
assert.match(liveWire, /normalizeNewsRouterLayer\(undefined, wireArticles/);
assert.match(liveWire, /data-source-fetches="none"/);
assert.match(liveWire, /data-testid="global-feed-wire-list-scroll"/);
assert.match(liveWire, /data-testid="global-feed-wire-detail-scroll"/);
assert.match(liveWire, /overflow-y-auto overscroll-contain/);
assert.match(liveWire, /ProgressiveNewsBrief/);
assert.doesNotMatch(liveWire, /Coverage Assessment/);
assert.doesNotMatch(liveWire, /\bfetch\s*\(|useFlashWireStore|startFlashWirePoller/);
assert.match(timeline, /data-testid="global-feed-timeline"/);
// Reported consumes just the shared feed. Only the operator-selected Upcoming view reads retained schedules.
assert.match(timeline, /data-source-fetches=\{period === 'upcoming' \? 'memory' : 'none'\}/);
const upcoming = fs.readFileSync('src/features/global-feed/ui/TimelineUpcoming.tsx', 'utf8');
assert.match(timeline, /period === 'upcoming' \? <TimelineUpcoming/);
assert.equal(upcoming.match(/\bfetch\s*\(/g)?.length, 1, 'one local schedule read path');
assert.match(upcoming, /fetch\(`\/api\/global-feed\/timeline\/upcoming\?category=/);
assert.match(timeline, /category === 'ALL'/);
assert.match(globalFeed, /value: 'ALL'/);
assert.match(globalFeed, /value: 'WORLD'/);
assert.match(globalFeed, /value: 'TECHNOLOGY'/);
assert.match(globalFeed, /value: 'FINANCE'/);
assert.match(globalFeed, /value: 'SPORTS'/);
assert.match(globalFeed, /value: 'CYBERSECURITY'/);
assert.doesNotMatch(timeline, /\bfetch\s*\(/);
assert.match(timelineCompat, /<GlobalFeed initialView="timeline" \/>/);
assert.match(externalApps, /<ExternalAppsWorkspace windowId=\{windowId\} modalView=\{modalView\} place=\{place\} agentDraft=\{agentDraft\} xReadGatewayMounted \/>/,
  'the historical Flash Wire route must mount the qualified X read gateway in External Apps');
assert.match(externalWorkspace, /data-public-product="external-apps"/);
assert.match(externalWorkspace, /<h1 className="sr-only">External Apps<\/h1>/);
assert.match(externalWorkspace, /ref=\{setControlsTarget\} className="external-header-controls"/);
assert.match(externalWorkspace, /data-module-state="active"/);
const gmailMount = externalWorkspace.match(/<GmailWorkspace\b[^>]*\/>/)?.[0];
const xMount = externalWorkspace.match(/<XWorkspace\b.*\/>$/m)?.[0]; // one line; its connect button holds a function
assert.ok(gmailMount, 'Gmail reader remains mounted in the provider workspace');
assert.ok(xMount, 'X reader remains mounted in the provider workspace');
assert.match(gmailMount, /client=\{client\}/);
assert.match(gmailMount, /searchTarget=/);
assert.match(xMount, /client=\{client\}/);
assert.match(xMount, /active=\{activeTab === 'x'\}/);
assert.match(xMount, /gatewayMounted=\{xReadGatewayMounted\}/);
assert.match(xMount, /searchTarget=/);
assert.match(externalWorkspace, /tabProps\('agent-access'\)[\s\S]*Agent access/);
assert.match(externalWorkspace, /id="external-apps-panel-agent-access"[\s\S]*<AgentsPage [^>]*details=\{<AgentAccessPanel client=\{client\} \/>\}/);
assert.doesNotMatch(externalApps, /fetchFlashWireUpdates|startFlashWirePoller|useFlashWireStore|useEffect/);
assert.doesNotMatch(flashService, /fetch\('\/api\/news\/feed/);
assert.doesNotMatch(flashService, /articleToWireEvent|useNewsStore/);
assert.match(flashService, /\['email', 'twitter', 'news'\]\.includes\(source\)/);
assert.match(manifest, /id:\s*'flash-wire'[\s\S]*publicLabel:\s*'External Apps'/);
assert.match(manifest, /id:\s*'flash-wire'[\s\S]*category:\s*'connector'/);
assert.doesNotMatch(presentation, /item\('flash-wire',\s*'Flash Wire'/);
assert.match(presentation, /item\('flash-wire',\s*'External Apps'/);
assert.doesNotMatch(presentation, /item\('timeline',\s*'Timeline'/);
assert.match(presentation, /featureId:\s*'global-feed'[\s\S]*aliases:\s*\[[^\]]*'timeline'/);
assert.match(presentation, /featureId:\s*'timeline'[\s\S]*title:\s*'Global Feed · Timeline'/);
assert.match(runtime, /timeline:\s*\(\) => import\('\.\.\/features\/global-feed\/ui\/timeline'\)/);
assert.doesNotMatch(newsStore, /scheduleNewsGraphIngest|projectArticleToWorldMemory|queueWorldMemoryIngest/);
const cacheOnlySetter = newsStore.slice(newsStore.indexOf('setGlobalNews: (news, topic'), newsStore.indexOf('setGlobalFeedPage:'));
assert.doesNotMatch(cacheOnlySetter, /currentTopic\s*:/);

console.log('External Apps and Global Feed wire/timeline tests passed.');
