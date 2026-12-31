import assert from 'node:assert/strict';
import fs from 'node:fs';
import { reviewFocusOf } from '../src/shared/reviewDecisions';

// Native check on nov24z (25 Nov 2026): 'See the error' on a failed delivery opened Memory review on the Waiting list.
// The status crossed three hops and the exported Global Feed wrapper dropped it (optional props are not type errors),
// so each hop is checked here; whitespace-tolerant.
const squash = (file: string) => fs.readFileSync(file, 'utf8').replace(/\s+/g, '');
const attention = squash('src/features/unified-memory/ui/attention/attentionClient.ts');
// 22 Dec 2026: Review shows decisions, so the link names the decision that holds the item instead of a list's status.
assert.match(attention, /case'news-review':openReview\('news-review:'\+open\.status\)/, 'the attention link carries its status');
assert.match(attention, /initialReviewFocus:\{focus:key\?reviewFocusOf\(key\):null,at:Date\.now\(\)\}/, 'as the decision to show');
assert.equal(reviewFocusOf('news-review:failed'), 'kind:failed', "'See the error' shows the failed articles, not the queue");
assert.equal(reviewFocusOf('news-review:pending'), 'kind:articles');
const transfer = squash('src/platform/GlobalFeedTransfer.tsx');
// The list may grow (17 Dec 2026: initialWatchFocus); initialReviewStatus must stay in it.
assert.match(transfer, /\['initialView','initialTopic','initialSurface','initialReviewStatus'(?:,'[A-Za-z]+')*\]/, 'the window transfer forwards it');
assert.match(transfer, /initialReviewStatus:data\?\.initialReviewStatus/, 'and so does the standalone host');
const feed = squash('src/features/global-feed/ui/index.tsx');
assert.match(feed, /exportdefaultfunctionGlobalFeed\(\{[^}]*initialReviewStatus[^}]*\}:GlobalFeedProps\)/, 'the exported wrapper accepts it');
assert.match(feed, /<GlobalNewsFeed[^>]*initialReviewStatus=\{initialReviewStatus\}/, 'and passes it to the feed');
assert.match(feed, /initialReviewFocus=\{initialReviewFocus\}/);
assert.match(feed, /if\(initialView==='memory-review'&&initialReviewStatus\)setMemoryReviewTarget\(\{id:null,status:initialReviewStatus,focus:initialReviewFocus\?\.focus\|\|undefined\}\)/, 'the review opens on it');
console.log('Memory review link: an attention item\'s status reaches the review list through every hop.');
