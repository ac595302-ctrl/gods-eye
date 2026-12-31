import assert from 'node:assert/strict';
import fs from 'node:fs';
import { splitBrief } from '../src/features/global-feed/ui/ProgressiveNewsBrief';

const globalFeed = fs.readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
const summaryMemory = fs.readFileSync('src/features/global-feed/runtime/sources-review/newsSummaryMemory.ts', 'utf8');
const progressiveBrief = fs.readFileSync('src/features/global-feed/ui/ProgressiveNewsBrief.tsx', 'utf8');
const timeline = fs.readFileSync('src/features/global-feed/ui/GlobalFeedTimeline.tsx', 'utf8');
const polish = fs.readFileSync('src/features/global-feed/ui/GlobalFeedPolish.css', 'utf8');
const header = fs.readFileSync('src/features/global-feed/ui/feedHeader.css', 'utf8');
const media = fs.readFileSync('src/features/global-feed/ui/newsMedia.css', 'utf8');
const sidebar = fs.readFileSync('src/components/layout/Sidebar.tsx', 'utf8');

// The brief reads committed, versioned Reader output and has no provider lane.
assert.match(summaryMemory, /readerNewsSummaryCandidate/);
assert.match(summaryMemory, /analysisVersionId/);
assert.doesNotMatch(summaryMemory, /generateContent|UnifiedAI|queueWorldMemoryIngest/);

// The story panel renders a readable lead + supporting sentence(s), not a developer payload.
assert.match(progressiveBrief, /News Brief/);
assert.match(progressiveBrief, /splitBrief/);
// The lead is a whole first sentence: abbreviations, initials and decimals do not end it, and no text is lost.
for (const [text, lead, rest] of [
  ['Picks for New England Patriots vs. Kansas City Chiefs in 2026. More follows.', 'Picks for New England Patriots vs. Kansas City Chiefs in 2026.', 'More follows.'],
  ['J. K. Rowling met U.S. officials on St. James St. today. Then she left.', 'J. K. Rowling met U.S. officials on St. James St. today.', 'Then she left.'],
  ['Rates rose 3.5 percent. Markets fell.', 'Rates rose 3.5 percent.', 'Markets fell.'],
  ['Is there a Plan B? "No." She left.', 'Is there a Plan B?', '"No." She left.'],
  ['The team chose Plan B. Fans objected.', 'The team chose Plan B. Fans objected.', ''],
]) assert.deepEqual(splitBrief(text), { lead, rest });
assert.match(progressiveBrief, /looksLikeSerializedBrief/);
assert.doesNotMatch(progressiveBrief, /score \{displayCandidate\.score\}/);
assert.match(progressiveBrief, /Key entities/);

// Timeline sits on the page; its entries are the sidebar-material cards. It does not own a second category-toggle skin.
assert.match(timeline, /import '\.\/GlobalFeedPolish\.css'/);
assert.match(timeline, /global-timeline-shell/);
assert.match(timeline, /global-timeline-entry/);
assert.doesNotMatch(timeline, /global-timeline-filter/);
assert.doesNotMatch(polish, /\.global-timeline-filter/);
assert.match(polish, /\.global-timeline-shell/);
assert.match(polish, /\.global-timeline-entry/);
// The header has one owner. Its second row: the topics keep their own width, the search takes what is left, the region
// keeps its words.
assert.doesNotMatch(polish, /global-search-control-grid|global-topic-tabs/);
assert.match(header, /\.global-search-control-grid\{[^}]*display:flex;flex-wrap:wrap/);
assert.match(header, /\.global-topic-tabs,\.feed-topics-slot\{flex:0 1 auto/);
assert.match(header, /\.feed-find\{[^}]*flex:1 1 /);
assert.match(header, /\.global-priority-control\{flex:none/);
assert.match(globalFeed, /viewMode === 'timeline' \? TIMELINE_TOPICS : feedItems/);

// Live Feed category swaps and returns stay input-cheap and still: cards and photos stand there in the first frame. Their
// fade played for the whole page on every return, which the owner saw as a flicker (22 Dec 2026).
assert.doesNotMatch(polish, /global-feed-(?:card|image)-enter/);
assert.doesNotMatch(polish, /\.global-feed-card-window > \.global-article-card[^}]*animation/);
assert.doesNotMatch(polish, /transition-behavior:\s*allow-discrete/);

// The headline's own button is the keyboard owner inside an article card.
// A container keydown handler would also handle Enter from its child button.
const articleCardStart = globalFeed.indexOf('const ArticleCard = React.memo');
const articleCardEnd = globalFeed.indexOf('\n});', articleCardStart);
assert.ok(articleCardStart >= 0 && articleCardEnd > articleCardStart);
const articleCard = globalFeed.slice(articleCardStart, articleCardEnd);
assert.doesNotMatch(articleCard, /role="button"|onKeyDown=/);
assert.match(articleCard, /onClick=\{\(\) => onOpen\(article\)\}/);
assert.match(articleCard, /onCoverage && <CoverageButton article=\{article\} onCoverage=\{onCoverage\} \/>/);
// The button stops the press there, so the article does not open as well.
assert.match(fs.readFileSync('src/features/global-feed/ui/CoverageButton.tsx', 'utf8'), /event\.stopPropagation\(\); onCoverage\(article\);/);
// The save mark shows for the pointer and for the keyboard, and stays on a saved story.
assert.match(articleCard, /className="global-card-save"/);
assert.match(media, /\.global-article-card:is\(:hover,:focus-within\) \.global-card-save[^{]*data-saved=true[^{]*\{opacity:1\}/);

// Sidebar title/logo stay mounted and cross-fade/transform in both directions while width animates.
// No blur in the fade: its drawing programs were compiled during the first moves, 100 ms each without a picture (24 Dec 2026).
assert.match(sidebar, /sidebar-logo [^`]*transition-\[opacity,transform\]/);
assert.match(sidebar, /transition-\[opacity,transform,color\]/);
assert.doesNotMatch(sidebar, /transition-\[[^\]]*filter|\bblur-/);
assert.match(sidebar, /GOD'S EYE/);
assert.doesNotMatch(sidebar, /collapsed \? 'hidden' : 'flex'/);
assert.doesNotMatch(sidebar, /collapsed \? 'block' : 'hidden'/);

// Emptying a search field closes the results it opened (both fields).
assert.match(globalFeed, /setFeedSearchInput\(value\); if \(!value\) setFeedSearch\(null\);/);
assert.match(globalFeed, /setLocalSearchQuery\(value\.trim\(\)\); if \(!value\) setFeedSearch\(null\);/);
assert.doesNotMatch(globalFeed, /onChange=\{setFeedSearchInput\}/);
// While stories are chosen the whole card is the target; the headline is the checkbox's accessible name.
assert.match(globalFeed, /className="feed-card-select"><input type="checkbox" aria-label=\{`Select article: \$\{article\.title\}`\}/);
// One "Unrated" per card, and Copy link answers on the button.
assert.match(articleCard, /biasWords\(article\.biasRating\) && <span className="global-article-bias"/);
assert.match(articleCard, /\|\| !biasWords\(article\.biasRating\)\) && <span className="global-article-factuality"/);
assert.match(articleCard, /copied \? <Check /);

console.log('Global Feed visual polish contracts passed.');
