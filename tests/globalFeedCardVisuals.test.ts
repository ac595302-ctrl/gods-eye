import assert from 'node:assert/strict';
import fs from 'node:fs';
import { formatArticleTopicTag } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

const globalFeed = fs.readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
const globalCss = fs.readFileSync('src/index.css', 'utf8');

const hoverCardStart = globalCss.indexOf('  .global-article-card:hover {');
const hoverCardRule = globalCss.slice(hoverCardStart, globalCss.indexOf('}', hoverCardStart) + 1);
const tagRule = globalCss.slice(
  globalCss.indexOf('  .global-article-tag {'),
  globalCss.indexOf('}',globalCss.indexOf('  .global-article-tag {'))+1,
);
const captionRule = globalCss.slice(
  globalCss.indexOf('  .global-article-caption {'),
  globalCss.indexOf('}',globalCss.indexOf('  .global-article-caption {'))+1,
);

// 22 Dec 2026: a story stands on the feed's own surface. Under the pointer it gets a quiet light and does not move, and no
// color filter reaches the card or the natural image pixels.
assert.ok(hoverCardStart > 0);
assert.match(hoverCardRule, /background-color: /);
assert.doesNotMatch(hoverCardRule, /transform:|box-shadow:/);
assert.doesNotMatch(hoverCardRule, /filter:/);
assert.match(globalCss, /\.global-article-image \{[\s\S]*?filter: none;[\s\S]*?opacity: 1;/);

// The larger visual is image-first: no visual pseudo-overlay or JSX overlay
// remains, while the static fallback continues to work when image data is absent.
assert.doesNotMatch(globalCss, /\.global-article-(?:visual|card)::(?:before|after)/);
assert.doesNotMatch(globalFeed, /bg-gradient-to-t from-\[#030711\]/);
assert.doesNotMatch(globalFeed, /global-article-hover-shine/);
assert.match(globalFeed, /data-visual=\{shouldRenderImage \? 'image' : 'static'\}/);

assert.equal(formatArticleTopicTag('#Café Política'), '#Café-Política');
assert.equal(formatArticleTopicTag('東京市場'), '#東京市場');
assert.equal(formatArticleTopicTag('artificial-intelligence'), '#AI');
assert.equal(formatArticleTopicTag('!!!'), '');
assert.match(globalFeed, /formatArticleTopicTag\(topic\.slug\)/);
assert.match(globalFeed, /articleTopicDisplayAssignments\(article\.articleTopics\)/);
assert.doesNotMatch(globalFeed, /classifyArticleTopics/);
assert.match(globalFeed, /articleTopics: normalizeArticleTopicResult\(enriched\.articleTopics/);
assert.match(globalFeed, /withCanonicalCardTopics/);
assert.doesNotMatch(globalFeed, /\[0, 1, 2\]\.map/);
assert.doesNotMatch(globalFeed, /supported topics identified/);
assert.doesNotMatch(globalFeed, /No supported topics identified/);
assert.doesNotMatch(globalFeed, /article\.category \|\| 'Global'/);
// No cut-off text (owner, 4 Dec 2026): tags and publisher names show in full.
assert.match(globalCss, /\.global-article-tag > span \{[^}]*overflow-wrap: break-word;/);
assert.match(tagRule, /white-space: nowrap;/);
assert.doesNotMatch(globalFeed, /is-missing/);
assert.match(globalFeed, /getArticlePublisherDisplayName/);
assert.match(globalFeed, /originalContentSnippet \|\| article\.contentSnippet/);
assert.doesNotMatch(globalFeed, /originalSnippet/);
assert.doesNotMatch(globalFeed, /global-article-owner/);
assert.match(tagRule, /width: max-content;/);
assert.match(tagRule, /justify-content: center;/);
const metaRowRule = globalCss.slice(
  globalCss.indexOf('  .global-article-meta-row {'),
  globalCss.indexOf('  .global-article-tags {'),
);
assert.match(metaRowRule, /display: grid;/);
assert.match(metaRowRule, /align-items: start;/);
assert.match(metaRowRule, /grid-template-columns: minmax\(0, 1fr\) auto/);
assert.match(globalCss, /\.global-article-tags \{[\s\S]*display: flex;[\s\S]*flex-wrap: wrap;/);
assert.match(globalCss, /\.global-article-tags \{[\s\S]*min-width: 0;/);
assert.match(globalCss, /\.global-article-rating \{[\s\S]*align-items: center;/);
assert.match(globalFeed, /global-article-rating/);
assert.match(globalCss, /\.global-article-publisher-badge[^{]*\{[^}]*overflow-wrap: break-word;/);
assert.doesNotMatch(globalFeed, /global-article-caption line-clamp-2/);
const newsStore = fs.readFileSync('src/store/useNewsStore.ts', 'utf8');
assert.match(newsStore, /MAX_LIVE_SNIPPET_LENGTH = 1_200/);
assert.match(newsStore, /MAX_PERSISTED_SNIPPET_LENGTH = 360/);
assert.match(newsStore, /contentSnippet: trimTextToCompleteSentences\(article\.contentSnippet, snippetLength\)/);
assert.match(newsStore, /originalContentSnippet: trimTextToCompleteSentences\(article\.originalContentSnippet, snippetLength\)/);
assert.match(newsStore, /contentSnippet: trimTextToCompleteSentences\(article\.translation\.contentSnippet, snippetLength\)/);
assert.match(newsStore, /trimArticle\(article, MAX_LIVE_SNIPPET_LENGTH\)/);
assert.doesNotMatch(newsStore, /contentSnippet: trimText\(article\.contentSnippet/);
assert.match(globalFeed, /clampTextToCompleteSentences/);
assert.match(captionRule, /overflow: hidden;/);
assert.doesNotMatch(captionRule, /-webkit-line-clamp:/);
assert.doesNotMatch(captionRule, /overflow-wrap:\s*anywhere/);
assert.match(captionRule, /overflow-wrap:\s*normal/);
assert.match(captionRule, /text-overflow:\s*clip/);
assert.match(captionRule, /flex:\s*none/);
assert.match(globalFeed, /createCaptionFitChecker/);
assert.doesNotMatch(captionRule, /min-height:\s*[1-9]/);

const articleCardStart = globalFeed.indexOf('const ArticleCard = React.memo');
const articleCardEnd = globalFeed.indexOf('\n});', articleCardStart);
assert.ok(articleCardStart >= 0 && articleCardEnd > articleCardStart);
const articleCard = globalFeed.slice(articleCardStart, articleCardEnd);
assert.doesNotMatch(articleCard, /role="button"|onKeyDown=/);
assert.match(articleCard, /<CoverageButton article=\{article\}/);

console.log('Global Feed card visual contracts passed.');
