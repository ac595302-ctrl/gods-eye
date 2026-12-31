import assert from 'node:assert/strict';
import fs from 'node:fs';

const globalFeed = fs.readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
const liveWire = fs.readFileSync('src/features/global-feed/ui/GlobalFeedLiveWire.tsx', 'utf8');
const timeline = fs.readFileSync('src/features/global-feed/ui/GlobalFeedTimeline.tsx', 'utf8');
const progressive = fs.readFileSync('src/features/global-feed/ui/ProgressiveNewsBrief.tsx', 'utf8');
const summaryMemory = fs.readFileSync('src/features/global-feed/runtime/sources-review/newsSummaryMemory.ts', 'utf8');
const newsStore = fs.readFileSync('src/store/useNewsStore.ts', 'utf8');
const renderer = fs.readFileSync('src/components/windows/WindowRenderer.tsx', 'utf8');
const presentation = fs.readFileSync('src/platform/featurePresentationRegistry.tsx', 'utf8');
const memoryAudit = fs.readFileSync('scripts/auditWorldMemoryWritePaths.mjs', 'utf8');
const memoryStore = fs.readFileSync('src/platform/memory/server/intelRuntimeStore.ts', 'utf8');
const reader = fs.readFileSync('src/features/article-reader/ui/ArticleReader.tsx', 'utf8');

// Timeline is a Global Feed projection, ordered after Coverage Lens and before Memory Review.
const lensIndex = globalFeed.indexOf("['lens', 'Coverage Lens']");
const timelineIndex = globalFeed.indexOf("['timeline', 'Timeline']");
const memoryIndex = globalFeed.indexOf("['memory-review', 'Review']");
assert.ok(lensIndex >= 0 && timelineIndex > lensIndex && memoryIndex > timelineIndex);
assert.match(globalFeed, /viewMode === 'timeline'/);
// Categories hydrate with bounded parallelism rather than strictly one at a
// time, so the syncing state lasts for the slowest pair instead of the sum of
// every category, while still not opening a request storm.
assert.match(globalFeed, /runPool\(TOPICS, TIMELINE_HYDRATION_CONCURRENCY, hydrateTimelineTopic\)/);
assert.match(globalFeed, /const TIMELINE_HYDRATION_CONCURRENCY = 2;/);
assert.doesNotMatch(globalFeed, /for \(const item of TOPICS\)/);
assert.match(globalFeed, /fetchNewsFeed\(`\/api\/news\/feed\?/);
assert.match(globalFeed, /Date\.now\(\) - cachedAt < TIMELINE_CACHE_TTL_MS/);

// Per-topic cancellation and error isolation must survive the change.
assert.match(globalFeed, /if \(controller\.signal\.aborted\) return;/);
assert.match(globalFeed, /Timeline category hydration skipped for/);

// A timeline that already has signals is updating, not syncing from nothing.
const timelineSource = fs.readFileSync('src/features/global-feed/ui/GlobalFeedTimeline.tsx', 'utf8');
assert.match(timelineSource, /records\.length \? ' · updating categories' : ' · syncing categories…'/);

// The primary Global Feed topic row is the category authority for both views.
// ALL is a supported aggregate feed topic and remains a timeline projection filter.
assert.match(globalFeed, /const TIMELINE_TOPICS = \[\s*\{ value: 'ALL', label: 'All', title: 'All' \},\s*\.\.\.TOPICS/);
// Pass 1 (4 Dec 2026): the feed row comes from the operator's versioned topic set, with All first.
assert.match(globalFeed, /const feedItems = useMemo\(\(\) => \[\{ value: 'ALL', label: 'All', title: 'All' \}, \.\.\.topicSet\.topics/);
assert.match(globalFeed, /configuredFeedTopicIds = \(set: FeedTopicSet\) => new Set\(\[\.\.\.set\.topics\.map\(\(topic\) => topic\.id\), \.\.\.REGION_TOPIC_VALUES, 'ALL'\]\)/);
assert.match(globalFeed, /const \[timelineCategory, setTimelineCategory\] = useState<GlobalFeedTimelineCategory>\('ALL'\)/);
assert.match(globalFeed, /viewMode === 'timeline' \? TIMELINE_TOPICS : feedItems/);
assert.match(globalFeed, /setTimelineCategory\(item\.value as GlobalFeedTimelineCategory\)/);
assert.match(globalFeed, /if \(item\.value === 'ALL'\) \{[\s\S]*return;/);
assert.match(globalFeed, /const timelineShown = useMemo\(\(\) => timelineRecords\.filter\(record => investigationLens\.matches\(/);
assert.match(globalFeed, /<GlobalFeedTimeline selectedEvidence=\{selectedEvidence\} records=\{timelineShown\}[\s\S]*?category=\{timelineCategory\}/);
assert.doesNotMatch(timeline, /GLOBAL_FEED_TIMELINE_CATEGORIES/);
assert.doesNotMatch(timeline, /setCategory/);
assert.match(timeline, /category: GlobalFeedTimelineCategory/);
assert.match(timeline, /category === 'ALL' \|\| normalizedTopic\(record\) === category/);
// One search (19 Dec 2026): the header's search narrows the chronology, so the Timeline has no field of its own.
assert.doesNotMatch(timeline, /<input/);
assert.match(globalFeed, /records=\{timelineShown\} query=\{localSearchQuery\}/);
assert.match(timeline, /global-timeline-controls/);
assert.doesNotMatch(timeline, /News Timeline/);
assert.match(timeline, /'day' \| 'source' \| 'category'/);
assert.match(timeline, /\.sort\(\(left, right\) => timestampOf\(right\.article\) - timestampOf\(left\.article\)\)/);
assert.match(timeline, /articleTopicSlugs\(article\.articleTopics\)/);
assert.match(timeline, /articleTopicDisplayAssignments\(article\.articleTopics\)/);
assert.match(timeline, /formatArticleTopicTag\(assignment\.slug\)/);
assert.doesNotMatch(timeline, /article\.tags\.slice\(/);
// Match the network function, not the suffix of cancelReaderPrefetch().
assert.doesNotMatch(timeline, /\bfetch\s*\(/);

// The old standalone Timeline is no longer a sidebar authority, but legacy window launches converge to Global Feed.
assert.doesNotMatch(presentation, /item\('timeline',\s*'Timeline'/);
assert.match(presentation, /featureId:\s*'global-feed'[\s\S]*'timeline'/);
assert.match(renderer, /type === 'timeline' \? 'global-feed' : type/);
assert.match(renderer, /case 'timeline': return \{ initialView: 'timeline',selectedEvidence:data\?\.evidenceNavigation\?\.context \}/);

// Live Wire must be a bounded split pane so list/detail scrolling is independent.
assert.match(globalFeed, /viewMode === 'wire'[\s\S]*overflow-hidden/);
assert.match(liveWire, /data-testid="global-feed-wire-list-scroll"/);
assert.match(liveWire, /data-testid="global-feed-wire-detail-scroll"/);
assert.match(liveWire, /lw grid h-full min-h-0 flex-1/);
// 21 Dec 2026: side by side, the frame is fixed and each part scrolls inside; stacked, the page itself scrolls.
const wireStyles = fs.readFileSync('src/features/global-feed/ui/liveWire.css', 'utf8');
assert.match(wireStyles, /@container lw \(min-width:[^)]+\)\{\s*\.lw\{[^}]*overflow:hidden\}/);
assert.match(wireStyles, /\.lw\{[^}]*overflow-y:auto\}/);
assert.match(liveWire, /overflow-y-auto overscroll-contain/);
assert.doesNotMatch(liveWire, /Coverage Assessment/);

// The brief is a read projection over source preview + canonical Reader analysis.
assert.match(progressive, /buildInstantNewsSummary/);
assert.match(progressive, /readerNewsSummaryCandidate/);
assert.match(progressive, /reader-analysis\/cache/);
assert.match(progressive, /Refresh saved analysis/);
assert.match(progressive, /Reader Analysis/);
assert.doesNotMatch(progressive, /requestQuickNewsSummary|getReaderAnalysisMarker|readerCacheEntry|generateContent/);
assert.doesNotMatch(summaryMemory, /queueWorldMemoryIngest|UnifiedAI|quickSummaryCache|memoryObjects/);
assert.match(summaryMemory, /analysisVersionId/);
assert.match(summaryMemory, /canonicalRevisionId/);
assert.match(memoryAudit, /CRITICAL_CACHE_ONLY_FILES/);

// The unused browser marker writer is retired; canonical analysis owns recovery.
assert.doesNotMatch(newsStore, /rememberReaderAnalysisMarker/);

// Re-ingesting the same source ID is replacement semantics, not cumulative graph residue.
assert.match(memoryStore, /DELETE FROM intel_world_memory_object_sources WHERE source_id = \?/);
assert.match(memoryStore, /DELETE FROM intel_world_memory_relation_sources WHERE source_id = \?/);
assert.match(memoryStore, /deleted_reason = 'source_replaced'/);

// Cache-only topic hydration cannot silently navigate Global Feed.
const setGlobalNewsStart = newsStore.indexOf('setGlobalNews: (news, topic, _options)');
const setGlobalFeedPageStart = newsStore.indexOf('setGlobalFeedPage:', setGlobalNewsStart);
const setGlobalNewsBlock = newsStore.slice(setGlobalNewsStart, setGlobalFeedPageStart);
assert.ok(setGlobalNewsBlock.length > 0);
assert.doesNotMatch(setGlobalNewsBlock, /currentTopic\s*:/);
const pagedNavigationBlock = newsStore.slice(setGlobalFeedPageStart, newsStore.indexOf('setCommandCenterNews:', setGlobalFeedPageStart));
assert.match(pagedNavigationBlock, /currentTopic:\s*meta\.background \? state\.currentTopic : topic/);

console.log('Global Feed Timeline and progressive news-summary contracts passed.');
