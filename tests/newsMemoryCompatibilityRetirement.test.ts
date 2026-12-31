import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path: string) => fs.readFileSync(path, 'utf8');

assert.equal(fs.existsSync('src/services/newsWorldMemoryProjection.ts'), false, 'legacy direct News-to-World-Memory helper must be removed');
assert.equal(fs.existsSync('tests/newsWorldMemoryProjection.test.ts'), false, 'legacy projection test must be retired with its helper');

const provisional = read('src/features/global-feed/runtime/sources-review/provisionalNewsKnowledge.ts');
assert.match(provisional, /buildProvisionalNewsKnowledge/);
assert.doesNotMatch(provisional, /WorldMemoryIngestRequest|buildReaderWorldMemoryPacket|projectArticleToWorldMemory/,
  'provisional snippet extraction must not construct a World Memory write packet');

const flashWire = read('src/features/external-apps/runtime/flashWireService.ts');
assert.match(flashWire, /provisionalNewsKnowledge/);
assert.doesNotMatch(flashWire, /store\/useEntityStore|store\/useBlackboardStore/,
  'Flash Wire intake must not create hidden Entity Store or Blackboard facts');
assert.match(flashWire, /server-issued canonical review receipt/);

const globalFeed = read('src/features/global-feed/ui/index.tsx');
assert.match(globalFeed, /MemoryReviewWorkspace/);
assert.match(read('src/features/global-feed/ui/MemoryReviewWorkspace.tsx'), /CanonicalNewsReviewPanel/);
assert.match(globalFeed, /memory-review/);
assert.doesNotMatch(globalFeed, /store\/useEntityStore/);
assert.doesNotMatch(globalFeed, /reviewCanonicalNewsProjection/,
  'article cards must open the operator queue instead of approving a revision inline');
assert.match(globalFeed, /setViewMode\('memory-review'\)/);
assert.match(globalFeed, /parseCanonicalNewsReviewDeepLink/);
assert.match(globalFeed, /writeCanonicalNewsReviewDeepLink/);

const reviewPanel = read('src/features/global-feed/ui/CanonicalNewsReviewPanel.tsx');
assert.match(reviewPanel, /decision: 'revoke', operatorLabel: getCanonicalNewsReviewOperatorLabel\(\), reason: reason\.trim\(\)/);
// 22 Dec 2026: adding and leaving out are answers of the shared decision stage; the server writes them through the same review and promotion.
const reviewHost = read('src/features/global-feed/ui/MemoryReviewWorkspace.tsx'), reviewStage = read('src/features/unified-memory/ui/review/ReviewStage.tsx'), reviewWriter = read('src/platform/memory/server/attention/reviewDecide.ts');
// The operator sees whether automatic feed delivery is on: the switch itself, in Review's settings.
assert.match(reviewHost, /SwitchRow title="Add loaded articles automatically" checked=\{props\.automaticProjectionEnabled\}/);
// An article can be kept as an evidence source alone; that creates no entity or relation links, and the stage says so.
assert.match(reviewStage, /Text only, no people or places/);
assert.match(reviewStage, /Only the text is kept\./);
assert.match(reviewWriter, /sourceOnly/);
assert.match(reviewPanel, /memory-review-load-error/);
assert.match(reviewPanel, /getCanonicalNewsReviewOperatorLabel/);
assert.doesNotMatch(reviewPanel, /getCanonicalNewsReviewActor\(\)/);

const store = read('src/platform/memory/server/intelRuntimeStore.ts');
assert.match(store, /getCanonicalNewsProjectionQueueSummary/);
assert.match(store, /decision === 'revoke'/);
assert.match(store, /canonical_news_projection_revoked/);

console.log('News memory compatibility retirement tests passed.');
