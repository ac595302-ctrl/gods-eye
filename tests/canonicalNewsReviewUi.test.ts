import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import CanonicalNewsReviewPanel from '../src/features/global-feed/ui/CanonicalNewsReviewPanel';
import { intelRuntimeClient } from '../src/application/clients/intelRuntimeClient';
import {
  parseCanonicalNewsReviewDeepLink,
  writeCanonicalNewsReviewDeepLink,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsReviewDeepLink';
import {
  CANONICAL_NEWS_REVIEW_ACTOR_STORAGE_KEY,
  CANONICAL_NEWS_REVIEW_AUTHORITATIVE_ACTOR,
  CANONICAL_NEWS_REVIEW_SURFACE_ACTOR,
  getCanonicalNewsReviewActor,
  getCanonicalNewsReviewOperatorLabel,
  resolveCanonicalNewsReviewIdentity,
} from '../src/features/global-feed/runtime/sources-review/operatorIdentity';
import { classifyArticleTopics } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import { selectNextCanonicalNewsQueueItem } from '../src/features/global-feed/runtime/canonical-news/canonicalNewsStoryAuthority';
import { CANONICAL_NEWS_APPROVAL_EFFECT } from '../src/types/canonicalNews';
import type { ReviewDecision } from '../src/shared/reviewDecisions';
import { doneWords, reviewWords } from '../src/features/unified-memory/ui/review/reviewWords';
import type { CanonicalNewsProjectionDetail, CanonicalNewsProjectionQueueItem, CanonicalNewsProjectionQueuePage } from '../src/types/canonicalNews';

// 22 Dec 2026: Review is decisions first (MemoryReviewWorkspace, with the shared stage of Unified Memory); this panel is
// its two lists, In Memory and Left out. Each promise of the old queue is held where it lives now.
const panelSource = fs.readFileSync('src/features/global-feed/ui/CanonicalNewsReviewPanel.tsx', 'utf8');
const workspaceSource = fs.readFileSync('src/features/global-feed/ui/MemoryReviewWorkspace.tsx', 'utf8');
const stageSource = fs.readFileSync('src/features/unified-memory/ui/review/ReviewStage.tsx', 'utf8');
const boardSource = fs.readFileSync('src/features/unified-memory/ui/review/ReviewBoardView.tsx', 'utf8');
assert.match(workspaceSource, /aria-label="Memory Review sections"/);
for (const tab of ['decide', 'projected', 'skipped', 'saved']) assert.match(workspaceSource, new RegExp(`aria-pressed=\\{tab === '${tab}'\\}`));
assert.match(panelSource, /aria-current=\{selectedId === item.projection.id \? 'true' : undefined\}/);
for (const source of [panelSource, boardSource]) { assert.match(source, /role="status"/); assert.match(source, /aria-live="polite"/); }
assert.match(panelSource, /aria-label="Why it leaves Memory"/);
assert.match(stageSource, /aria-label="Note for the record's history"/);
// Plain wording (owner, 24 Nov 2026): the same decisions, named for what they do.
assert.match(stageSource, /Text only, no people or places/);
assert.match(workspaceSource, /aria-label="Refresh Memory Review"/);
assert.match(workspaceSource, /SwitchRow title="Add loaded articles automatically"/);
assert.match(workspaceSource, /That does not say they are true/);
assert.match(workspaceSource, /New articles wait here until you decide/);
assert.match(workspaceSource, /reconcileCurrentCanonicalNewsArticles\(60\)/);
for (const source of [panelSource, workspaceSource]) assert.doesNotMatch(source, />\s*Refresh\s*<\/button>/);
assert.match(panelSource, /memory-review-load-error/);
assert.match(boardSource, /memory-review-load-error/);
assert.match(panelSource, /memory-review-empty/);
assert.match(panelSource, /selectNextCanonicalNewsQueueItem/);
assert.match(panelSource, /queueSeq/);
assert.match(panelSource, /detailSeq/);
assert.match(panelSource, /The publisher's ratings in the app's source catalogue/);
assert.match(panelSource, /Only the headline and summary were saved for this article/);
assert.match(panelSource, /ArrowDown/);
assert.match(panelSource, /Load next page/);
assert.match(panelSource, /memory-review-loaded-count/);
assert.match(panelSource, /Loaded \{page\.projections\.length\} of \{page\.total\}/);
assert.match(panelSource, /Link people and places/);
assert.match(panelSource, /Put it back/);
assert.match(panelSource, /operatorLabel: getCanonicalNewsReviewOperatorLabel\(\)/);
assert.match(panelSource, /includeId: options\.append \? undefined/);
assert.doesNotMatch(panelSource, /Showing 1/);
for (const source of [panelSource, workspaceSource, stageSource, boardSource]) assert.doesNotMatch(source, /fabricate|lorem ipsum/i);
// What the answers say: joining Memory is never called true, and a link without a sentence says so.
{
  const decision = (kind: ReviewDecision['kind'], items = 3): ReviewDecision => ({ key: kind, kind, about: 'Gothamist', items: Array.from({ length: items }, (_, index) => ({ ref: `article:${index}`, text: `Item ${index}` })) });
  assert.equal(reviewWords(decision('articles')).yes, 'Yes, add all 3');
  assert.equal(reviewWords(decision('articles'), 1).yes, 'Add 2, leave out 1');
  assert.equal(reviewWords(decision('statements', 1)).question, 'Does the article say this?');
  assert.equal(reviewWords(decision('statements'), 1).yes, 'Keep 2, leave out 1');
  assert.match(reviewWords(decision('links')).effect, /No sentence came with it/);
  assert.equal(reviewWords(decision('impossible-links')).main, 'no');
  assert.equal(doneWords(decision('articles'), 'yes', 1), 'Added 2 articles from Gothamist, left out 1');
}

const indexSource = fs.readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
assert.match(indexSource, /parseCanonicalNewsReviewDeepLink\(window.location.search\)/);
assert.match(indexSource, /writeCanonicalNewsReviewDeepLink\(\{ id: projectionId, status \}\)/);
assert.match(indexSource, /admitCanonicalNewsArticles\(articles\.slice\(index, index \+ 60\)\.map\(withCanonicalCardTopics\), topic, controller\.signal\)/);
assert.match(indexSource, /automaticallyProjectCanonicalNewsArticles\(batch, topic, controller\.signal\)/);
assert.match(indexSource, /CANONICAL_NEWS_AUTOMATIC_RECONCILIATION_MAX_BATCHES/);
assert.match(indexSource, /reconcileCurrentCanonicalNewsArticles\([\s\S]{0,160}CANONICAL_NEWS_AUTOMATIC_PROJECTION_BATCH_SIZE[\s\S]{0,160}controller\.signal/);
assert.match(indexSource, /automaticReconciliationComplete/);
assert.match(indexSource, /if \(!automaticProjectionEnabled \|\| !automaticReconciliationComplete \|\| !personalizedPoolReady\) return/);
assert.match(indexSource, /CANONICAL_NEWS_AUTOMATIC_PROJECTION_BATCH_SIZE = 4/);
assert.match(indexSource, /automaticallyAttemptedRevisions/);
assert.doesNotMatch(indexSource, /title: 'Automatic memory delivery incomplete'/);
assert.match(indexSource, /cachedPersonalizedArticles/);
assert.doesNotMatch(indexSource, /activeFeedArticles\.slice\(0, 60\)/);
assert.match(indexSource, /id === 'memory-review'/);
assert.doesNotMatch(indexSource, /reviewCanonicalNewsProjection/);

assert.deepEqual(
  parseCanonicalNewsReviewDeepLink('?memoryReview=abc&reviewStatus=failed&memoryReviewQuery=gothamist&memoryReviewSort=newest'),
  { id: 'abc', status: 'failed', query: 'gothamist', sort: 'newest', wantsReview: true },
);
assert.equal(parseCanonicalNewsReviewDeepLink('').wantsReview, false);
assert.match(writeCanonicalNewsReviewDeepLink({ id: 'abc', status: 'failed', query: 'gothamist', sort: 'newest' }), /memoryReview=abc/);
assert.match(writeCanonicalNewsReviewDeepLink({ id: 'abc', status: 'failed', query: 'gothamist', sort: 'newest' }), /reviewStatus=failed/);

assert.equal(selectNextCanonicalNewsQueueItem(['a', 'b', 'c'], 'b', ['a', 'c']), 'c');
assert.equal(selectNextCanonicalNewsQueueItem(['a', 'b', 'c'], 'c', ['a', 'b']), 'b');
assert.equal(selectNextCanonicalNewsQueueItem(['a'], 'a', []), null);
assert.equal(selectNextCanonicalNewsQueueItem(['a', 'b'], 'a', ['a', 'b']), 'a');

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const storage = new Map<string, string>();
const fakeWindow = {
  localStorage: {
    getItem: (key: string) => storage.get(key) || null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  },
};
Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });
assert.equal(getCanonicalNewsReviewActor(), CANONICAL_NEWS_REVIEW_SURFACE_ACTOR);
assert.equal(getCanonicalNewsReviewOperatorLabel(), '');
storage.set(CANONICAL_NEWS_REVIEW_ACTOR_STORAGE_KEY, '  Operator Ada  ');
assert.equal(getCanonicalNewsReviewOperatorLabel(), 'Operator Ada');
assert.equal(resolveCanonicalNewsReviewIdentity({ actor: 'hacker' }).actor, CANONICAL_NEWS_REVIEW_AUTHORITATIVE_ACTOR);
assert.equal(getCanonicalNewsReviewActor(), 'Operator Ada');
if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
else delete (globalThis as { window?: unknown }).window;

const item = (id: string, title: string): CanonicalNewsProjectionQueueItem => ({
  projection: {
    id,
    revisionId: `rev-${id}`,
    projectionPolicy: 'candidate_only',
    status: 'pending',
    reviewStatus: 'pending',
    attemptCount: 0,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  },
  articleId: `article-${id}`,
  identityKey: `url:https://gothamist.com/${id}`,
  normalizedUrl: `https://gothamist.com/${id}`,
  revision: {
    id: `rev-${id}`,
    articleId: `article-${id}`,
    revisionNumber: 1,
    title,
    summary: `Summary for ${title}`,
    content: '',
    publisher: 'Gothamist',
    imageUrl: 'https://gothamist.com/image.jpg',
    language: 'en',
    contentHash: `hash-${id}`,
    metadata: {
      articleTopics: classifyArticleTopics({ title, snippet: `Summary for ${title}` }),
    },
    createdAt: '2026-09-01T00:00:00.000Z',
  },
  storyId: `story-${id}`,
  storyKey: `explicit:${id}`,
  storyLabel: title,
  topic: 'WORLD',
  publisherDisplayName: 'Gothamist',
  publisherResolution: 'registered-feed',
  rawSourceLabel: 'Gothamist',
  publisherDomain: 'gothamist.com',
  bodyStored: false,
  biasRating: 'unknown',
  factualityRating: 'unknown',
  sourceRatingBasis: 'registered-source',
  sourceRatingStatus: 'unrated',
  relatedStories: [{ id: `story-${id}`, storyKey: `explicit:${id}`, label: title, topic: 'WORLD' }],
  relatedStoryCount: 1,
  observationCount: 1,
  observationProviders: ['rss'],
  approvalEffect: CANONICAL_NEWS_APPROVAL_EFFECT,
});

const pageOf = (items: CanonicalNewsProjectionQueueItem[]): CanonicalNewsProjectionQueuePage => ({
  projections: items,
  total: items.length,
  visible: items.length,
  hasNext: false,
  nextCursor: null,
  sort: 'oldest',
});

const detailOf = (queueItem: CanonicalNewsProjectionQueueItem): CanonicalNewsProjectionDetail => ({
  item: queueItem,
  events: [],
});

const originalList = intelRuntimeClient.listCanonicalNewsProjectionQueue;
const originalSummary = intelRuntimeClient.getCanonicalNewsProjectionQueueSummary;
const originalDetail = intelRuntimeClient.getCanonicalNewsProjection;
const originalReview = intelRuntimeClient.reviewCanonicalNewsProjection;
const originalPromote = intelRuntimeClient.promoteCanonicalNewsProjection;
const originalReopen = intelRuntimeClient.reopenCanonicalNewsProjection;

const summary = {
  total: 1,
  pending: 1,
  projected: 0,
  skipped: 0,
  failed: 0,
  awaitingReview: 1,
  approved: 0,
  rejected: 0,
  oldestPendingAt: '2026-09-01T00:00:00.000Z',
  rollout: {
    mode: 'operator_review' as const,
    automaticProjectionEnabled: false as const,
    legacyClientProjectionEnabled: false as const,
  },
};

const waiting = item('proj-1', 'NYC Mayor announces new subway funding');
const queued: CanonicalNewsProjectionQueueItem = { ...waiting, projection: { ...waiting.projection, status: 'skipped', reviewStatus: 'rejected', reviewReason: 'Not needed' } };
let lastQueueInput: { includeId?: string } | undefined;
let listImpl: () => Promise<CanonicalNewsProjectionQueuePage> = async () => pageOf([queued]);
intelRuntimeClient.listCanonicalNewsProjectionQueue = async (input) => {
  lastQueueInput = input;
  return listImpl();
};
intelRuntimeClient.getCanonicalNewsProjectionQueueSummary = async () => summary;
intelRuntimeClient.getCanonicalNewsProjection = async (id: string) => detailOf({
  ...queued,
  projection: { ...queued.projection, id },
  revision: { ...queued.revision, content: '' },
});

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/?memoryReview=proj-1&reviewStatus=skipped' });
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
dom.window.history.replaceState = () => undefined;
const { createRoot } = await import('react-dom/client');
const { clearMemoryReviewCache } = await import('../src/features/global-feed/ui/memoryReviewCache');
const container = dom.window.document.getElementById('root')!;
const root = createRoot(container);

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

try {
  await act(async () => {
    root.render(React.createElement(CanonicalNewsReviewPanel, { key: 'loaded', status: 'skipped', initialProjectionId: 'proj-1' }));
  });
  await flush();
  assert.match(container.textContent || '', /NYC Mayor announces new subway funding/);
  assert.match(container.textContent || '', /Left out of Memory/);
  assert.match(container.textContent || '', /Your note: Not needed/);
  assert.match(container.textContent || '', /Gothamist/);
  assert.match(container.textContent || '', /gothamist.com/);
  // An unrated publisher shows no rating chip rather than an "Unrated" label.
  assert.doesNotMatch(container.textContent || '', /Political skew|Source quality/);
  assert.match(container.textContent || '', /Only the headline and summary were saved for this article/);
  assert.match(container.textContent || '', /Loaded 1 of 1/);
  assert.equal(lastQueueInput?.includeId, 'proj-1');
  assert.equal(container.querySelector('[data-testid="memory-review-loaded-count"]')?.textContent?.includes('Loaded 1 of 1'), true);
  assert.doesNotMatch(container.textContent || '', /UNRATED/);
  assert.ok([...container.querySelectorAll('button')].some((button) => button.textContent === 'Put it back'));
  assert.equal(container.querySelector('[data-testid="memory-review-empty"]'), null);

  const approvedItem = {
    ...queued,
    projection: {
      ...queued.projection,
      status: 'projected' as const,
      reviewStatus: 'approved' as const,
      worldMemorySourceId: 'wm_src_approved',
    },
  };
  // In Memory: its people and places are linked on a yes, and it leaves Memory only with a reason.
  let promoteCalls = 0;
  const removals: any[] = [];
  const press = async (label: string) => {
    const button = [...container.querySelectorAll('button')].find((entry) => entry.textContent === label);
    assert.ok(button, `"${label}" is offered`);
    await act(async () => { button.click(); for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); });
  };
  intelRuntimeClient.reviewCanonicalNewsProjection = async (id: string, input: any) => { removals.push({ id, ...input }); return { ...detailOf(queued), replayed: false } as any; };
  intelRuntimeClient.promoteCanonicalNewsProjection = async () => {
    promoteCalls += 1;
    return {
      ...detailOf({ ...approvedItem, projection: { ...approvedItem.projection, promotionBatchId: 'batch-1' } }),
      replayed: false,
      promotionBatchId: 'batch-1',
      objectCount: 4,
      relationCount: 3,
    } as any;
  };
  listImpl = async () => pageOf([approvedItem]);
  intelRuntimeClient.getCanonicalNewsProjection = async () => detailOf(approvedItem);
  await act(async () => { root.render(React.createElement(CanonicalNewsReviewPanel, { key: 'in-memory', status: 'projected', initialProjectionId: 'proj-1' })); });
  await flush();
  assert.match(container.textContent || '', /In Memory as text only/);
  let asked = '';
  dom.window.confirm = (question?: string) => { asked = question || ''; return true; };
  await press('Link people and places');
  assert.match(asked, /Add the people and places it names\?/, 'new records are made only on a yes');
  assert.equal(promoteCalls, 1);
  assert.match(container.textContent || '', /In Memory with its people and places/);
  await press('Remove from Memory');
  const takeOut = [...container.querySelectorAll('button')].find((entry) => entry.textContent === 'Take it out of Memory')!;
  assert.equal(takeOut.disabled, true, 'a removal needs a reason');
  await press('Duplicate');
  await press('Take it out of Memory');
  assert.deepEqual(removals.map(({ id, decision, reason }) => ({ id, decision, reason })), [{ id: 'proj-1', decision: 'revoke', reason: 'Duplicate' }]);

  // Left out: it can wait for a decision again.
  const reopened: string[] = [], moved: string[] = [];
  intelRuntimeClient.reopenCanonicalNewsProjection = async (id: string) => { reopened.push(id); return detailOf(waiting); };
  listImpl = async () => pageOf([queued]);
  intelRuntimeClient.getCanonicalNewsProjection = async () => detailOf(queued);
  await act(async () => { root.render(React.createElement(CanonicalNewsReviewPanel, { key: 'left-out', status: 'skipped', refreshToken: 1, onMoved: (words: string) => moved.push(words) })); });
  await flush();
  await press('Put it back');
  assert.deepEqual(reopened, ['proj-1']);
  assert.deepEqual(moved, ['It waits for your decision again']);
  assert.ok(container.querySelector('[data-testid="memory-review-empty"]'), 'the article left this list');

  listImpl = async () => pageOf([]);
  await act(async () => {
    root.render(React.createElement(CanonicalNewsReviewPanel, { key: 'empty', status: 'skipped', refreshToken: 2 }));
  });
  await flush();
  assert.equal(container.querySelector('[data-testid="memory-review-empty"]')?.textContent, 'Nothing was left out.');

  listImpl = async () => { throw new Error('queue unavailable'); };
  await act(async () => {
    root.render(React.createElement(CanonicalNewsReviewPanel, { key: 'error', status: 'skipped', refreshToken: 3 }));
  });
  await flush();
  const loadError = container.querySelector('[data-testid="memory-review-load-error"]');
  assert.equal(loadError?.textContent, 'This list could not be loaded.');
  assert.match(container.querySelector('[role="alert"]')?.textContent || '', /queue unavailable/);

  const projected = {
    ...queued,
    projection: {
      ...queued.projection,
      id: 'proj-projected',
      status: 'projected' as const,
      reviewStatus: 'approved' as const,
      worldMemorySourceId: 'wm_src_fixture',
    },
  };
  listImpl = async () => pageOf([projected]);
  intelRuntimeClient.getCanonicalNewsProjection = async () => detailOf(projected);
  await act(async () => {
    root.render(React.createElement(CanonicalNewsReviewPanel, {
      key: 'projected',
      initialProjectionId: 'proj-projected',
      status: 'projected',
      refreshToken: 4,
    }));
  });
  await flush();
  assert.match(container.textContent || '', /Link people and places/);
  assert.match(container.textContent || '', /Remove from Memory/);

  // Coming back shows the rows already read; the list is read again only when that status changed.
  clearMemoryReviewCache();
  let listReads = 0;
  let summaryReads = 0;
  let counter = 5;
  intelRuntimeClient.listCanonicalNewsProjectionQueue = async () => { listReads += 1; return { ...pageOf([queued]), revision: counter }; };
  intelRuntimeClient.getCanonicalNewsProjectionQueueSummary = async () => { summaryReads += 1; return { ...summary, revisions: { pending: 0, projected: 1, skipped: counter, failed: 0 } }; };
  const visit = async (key: string) => {
    await act(async () => { root.render(null); });
    await act(async () => { root.render(React.createElement(CanonicalNewsReviewPanel, { key, status: 'skipped' })); });
    const atOnce = container.textContent || '';
    await flush();
    return atOnce;
  };
  await visit('first');
  assert.equal(listReads, 1);
  const returned = await visit('return');
  assert.match(returned, /NYC Mayor announces new subway funding/, 'held rows show before any reply');
  assert.doesNotMatch(container.innerHTML, /ge-skeleton|Loading the review queue/);
  assert.equal(listReads, 1, 'an unchanged status is not read again');
  assert.equal(summaryReads, 2);
  counter = 6;
  await visit('changed');
  assert.equal(listReads, 2, 'a changed status is read again');
} finally {
  await act(async () => { root.unmount(); });
  intelRuntimeClient.listCanonicalNewsProjectionQueue = originalList;
  intelRuntimeClient.getCanonicalNewsProjectionQueueSummary = originalSummary;
  intelRuntimeClient.getCanonicalNewsProjection = originalDetail;
  intelRuntimeClient.reviewCanonicalNewsProjection = originalReview;
  intelRuntimeClient.promoteCanonicalNewsProjection = originalPromote;
  intelRuntimeClient.reopenCanonicalNewsProjection = originalReopen;
  for (const key of keys) {
    const descriptor = previous.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
}

console.log('Canonical news review UI tests passed.');
