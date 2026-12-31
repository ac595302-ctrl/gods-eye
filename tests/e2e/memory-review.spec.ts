import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });

const approvalEffect = {
  createsEvidenceSource: true,
  createsCatalogObjects: false,
  createsCatalogRelations: false,
  neuralMapRequiresPromotion: true,
};

type Status = 'pending' | 'projected' | 'skipped' | 'failed';

function makeItem(index: number, status: Status = 'pending') {
  const id = `proj-${index}`;
  const title = `Review fixture ${String(index).padStart(2, '0')}`;
  return {
    projection: {
      id,
      revisionId: `rev-${id}`,
      projectionPolicy: 'candidate_only',
      status,
      reviewStatus: status === 'projected' ? 'approved' : status === 'skipped' ? 'rejected' : 'pending',
      worldMemorySourceId: status === 'projected' ? `wm_src_${id}` : null,
      promotionBatchId: null,
      attemptCount: status === 'failed' ? 1 : 0,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: `2026-09-01T00:${String(index).padStart(2, '0')}:00.000Z`,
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
      content: status === 'failed' ? '' : `Body for ${title}`,
      publisher: 'Gothamist',
      imageUrl: '',
      language: 'en',
      contentHash: `hash-${id}`,
      metadata: {},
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
    bodyStored: true,
    biasRating: 'unknown',
    factualityRating: 'unknown',
    sourceRatingBasis: 'registered-source',
    sourceRatingStatus: 'unrated',
    relatedStories: [{ id: `story-${id}`, storyKey: `explicit:${id}`, label: title, topic: 'WORLD' }],
    relatedStoryCount: 1,
    observationCount: 1,
    observationProviders: ['rss'],
    approvalEffect,
  };
}

async function installReviewFixture(page: Page, options: { failList?: boolean } = {}) {
  const items = [
    ...Array.from({ length: 52 }, (_, index) => makeItem(index, 'projected')),
    makeItem(80, 'failed'),
    makeItem(90, 'pending'),
    makeItem(91, 'pending'),
  ];
  // The board as the server gives it (attention/reviewBoard.ts): what waits, as decisions.
  const decisions = () => (['failed', 'pending'] as const).flatMap((status) => {
    const waiting = [...byId.values()].filter((item) => item.projection.status === status);
    return waiting.length ? [{ key: status, kind: status === 'failed' ? 'failed' : 'articles', about: status === 'failed' ? 'The write stopped.' : 'Gothamist', items: waiting.map((item) => ({ ref: 'article:' + item.projection.id, text: item.revision.title, quotes: [item.revision.summary], url: item.normalizedUrl })) }] : [];
  });
  const byId = new Map(items.map((item) => [item.projection.id, item]));
  const events = new Map<string, Array<Record<string, unknown>>>();
  const summary = () => {
    const list = [...byId.values()];
    return {
      total: list.length,
      pending: list.filter((item) => item.projection.status === 'pending').length,
      projected: list.filter((item) => item.projection.status === 'projected').length,
      skipped: list.filter((item) => item.projection.status === 'skipped').length,
      failed: list.filter((item) => item.projection.status === 'failed').length,
      awaitingReview: list.filter((item) => item.projection.status === 'pending' && item.projection.reviewStatus === 'pending').length,
      approved: list.filter((item) => item.projection.reviewStatus === 'approved').length,
      rejected: list.filter((item) => item.projection.reviewStatus === 'rejected').length,
      oldestPendingAt: '2026-09-01T00:00:00.000Z',
      rollout: {
        mode: 'operator_review',
        automaticProjectionEnabled: false,
        legacyClientProjectionEnabled: false,
      },
    };
  };

  // Answers yes whenever the app asks first.
  await page.addLocatorHandler(page.locator('dialog.ge-ask'), async (dialog) => { await dialog.getByRole('button').last().click(); });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
      await route.abort();
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      await route.continue();
      return;
    }
    if (url.pathname === '/api/world-memory/review') {
      if (options.failList) { await route.fulfill({ status: 500, json: { error: 'queue unavailable' } }); return; }
      const board = decisions();
      await route.fulfill({ json: { decisions: board, records: board.reduce((sum, item) => sum + item.items.length, 0), behind: { statements: 0, articles: 0 }, later: 0, checkedAt: '2026-09-11T00:00:00.000Z' } });
      return;
    }
    if (url.pathname === '/api/world-memory/review/decisions') {
      const answers = route.request().postDataJSON().answers as Array<{ ref: string; answer: string }>;
      for (const { ref, answer } of answers) { const item = byId.get(ref.slice(8))!; item.projection.status = answer === 'yes' ? 'projected' : 'skipped'; item.projection.reviewStatus = answer === 'yes' ? 'approved' : 'rejected'; }
      await route.fulfill({ json: { outcomes: answers.map(({ ref, answer }) => ({ ref, ok: true, receipt: { ref, answer } })) } });
      return;
    }
    if (url.pathname === '/api/news/canonical/projections/summary') {
      await route.fulfill({ json: summary() });
      return;
    }
    const promoteMatch = url.pathname.match(/^\/api\/news\/canonical\/projections\/([^/]+)\/promote$/);
    if (promoteMatch) {
      const item = byId.get(decodeURIComponent(promoteMatch[1]));
      if (!item || item.projection.status !== 'projected') {
        await route.fulfill({ status: 409, json: { error: 'Only an approved, projected Canonical News revision can be promoted to Neural Map.' } });
        return;
      }
      item.projection.promotionBatchId = `wm_stage_${item.projection.id}`;
      const payload = {
        item,
        events: events.get(item.projection.id) || [],
        replayed: false,
        promotionBatchId: item.projection.promotionBatchId,
        objectCount: 5,
        relationCount: 4,
      };
      await route.fulfill({ status: 201, json: payload });
      return;
    }
    const reviewMatch = url.pathname.match(/^\/api\/news\/canonical\/projections\/([^/]+)\/review$/);
    if (reviewMatch) {
      const id = decodeURIComponent(reviewMatch[1]);
      const item = byId.get(id);
      const body = route.request().postDataJSON() as { decision?: string; operatorLabel?: string; reason?: string };
      if (!item) {
        await route.fulfill({ status: 404, json: { error: 'Canonical News projection was not found.' } });
        return;
      }
      if ((body.decision === 'reject' || body.decision === 'revoke') && !String(body.reason || '').trim()) {
        await route.fulfill({ status: 400, json: { error: 'A rejection reason is required.' } });
        return;
      }
      if (body.decision === 'approve') {
        item.projection.status = 'projected';
        item.projection.reviewStatus = 'approved';
        item.projection.worldMemorySourceId = `wm_src_${id}`;
      } else if (body.decision === 'reject' || body.decision === 'revoke') {
        item.projection.status = 'skipped';
        item.projection.reviewStatus = 'rejected';
        (item.projection as { reviewReason?: string }).reviewReason = body.reason;
      } else if (body.decision === 'retry') {
        item.projection.status = 'projected';
        item.projection.reviewStatus = 'approved';
        item.projection.worldMemorySourceId = `wm_src_${id}`;
      }
      const timeline = events.get(id) || [];
      timeline.push({
        id: `evt-${timeline.length + 1}`,
        projectionId: id,
        sequence: timeline.length + 1,
        eventType: body.decision === 'retry' ? 'retry_requested' : body.decision === 'approve' ? 'approved' : 'rejected',
        actor: 'local-owner',
        reason: body.reason || '',
        details: { operatorLabel: body.operatorLabel || '', surface: 'global-feed-memory-review' },
        createdAt: '2026-09-11T00:00:00.000Z',
      });
      events.set(id, timeline);
      await route.fulfill({
        status: 201,
        json: { item, events: timeline, decision: body.decision, replayed: false, worldMemorySourceId: item.projection.worldMemorySourceId },
      });
      return;
    }
    const detailMatch = url.pathname.match(/^\/api\/news\/canonical\/projections\/([^/]+)$/);
    if (detailMatch && route.request().method() === 'GET') {
      const item = byId.get(decodeURIComponent(detailMatch[1]));
      if (!item) {
        await route.fulfill({ status: 404, json: { error: 'Canonical News projection was not found.' } });
        return;
      }
      await route.fulfill({ json: { item, events: events.get(item.projection.id) || [] } });
      return;
    }
    if (url.pathname === '/api/news/canonical/projections') {
      if (options.failList) {
        await route.fulfill({ status: 500, json: { error: 'queue unavailable' } });
        return;
      }
      const status = (url.searchParams.get('status') || 'pending') as Status;
      const includeId = url.searchParams.get('includeId') || '';
      const cursor = url.searchParams.get('cursor') || '';
      const limit = Number(url.searchParams.get('limit') || 50);
      const filtered = [...byId.values()]
        .filter((item) => item.projection.status === status)
        .sort((left, right) => left.projection.updatedAt.localeCompare(right.projection.updatedAt) || left.projection.id.localeCompare(right.projection.id));
      const start = cursor ? filtered.findIndex((item) => item.projection.id === cursor) + 1 : 0;
      const slice = filtered.slice(Math.max(0, start), Math.max(0, start) + limit);
      const hasNext = start + limit < filtered.length;
      const projections = [...slice];
      if (includeId && !projections.some((item) => item.projection.id === includeId)) {
        const extra = filtered.find((item) => item.projection.id === includeId);
        if (extra) projections.unshift(extra);
      }
      await route.fulfill({
        json: {
          projections,
          total: filtered.length,
          visible: projections.length,
          hasNext,
          nextCursor: hasNext ? slice[slice.length - 1]?.projection.id : null,
          sort: url.searchParams.get('sort') || 'oldest',
        },
      });
      return;
    }
    await route.fulfill({ status: 503, json: { error: 'Outside isolated Memory Review fixture' } });
  });
}

const sections = (page: Page) => page.getByRole('navigation', { name: 'Memory Review sections' });

test('Memory Review paginates, deep-links, and keeps loaded receipts after actions', async ({ page }) => {
  await installReviewFixture(page);
  await page.goto('/dashboard/global-feed?memoryReview=proj-51&reviewStatus=projected');
  // The first opening on a cold test server compiles the page.
  await expect(page.getByRole('heading', { name: 'Review fixture 51' })).toBeVisible({ timeout: 20_000 });
  // The review desk intentionally fetches bounded 25-row pages. The selected
  // deep-link receipt is included alongside the first page without forcing the
  // browser to hydrate every preceding receipt.
  await expect(page.getByTestId('memory-review-loaded-count')).toContainText('Loaded 26 of 52');
  await expect(page.getByTestId('memory-review-loaded-count')).toContainText('more available');
  await expect(page.getByText(/Showing 1/)).toHaveCount(0);
  await expect(page.getByText(/unrated/i), 'an unrated publisher shows no rating').toHaveCount(0);
  await page.getByRole('button', { name: 'Load next page' }).click();
  await expect(page.getByTestId('memory-review-loaded-count')).toContainText('Loaded 51 of 52');
  await page.getByRole('button', { name: 'Load next page' }).click();
  await expect(page.getByTestId('memory-review-loaded-count')).toContainText('Loaded 52 of 52');

  const firstRow = page.getByRole('button', { name: /Review fixture 00/ });
  await firstRow.click();
  await expect(page.getByRole('heading', { name: 'Review fixture 00' })).toBeVisible();
  await firstRow.press('ArrowDown');
  await expect(page.getByRole('heading', { name: 'Review fixture 01' })).toBeVisible();

  await page.getByRole('button', { name: 'Link people and places' }).click();
  await expect(page.getByText('In Memory with its people and places')).toBeVisible();

  await page.getByRole('button', { name: 'Remove from Memory' }).click();
  await expect(page.getByRole('button', { name: 'Take it out of Memory' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Why it leaves Memory' }).fill('Duplicate local coverage.');
  await page.getByRole('button', { name: 'Take it out of Memory' }).click();
  await expect(page.getByRole('heading', { name: 'Review fixture 02' })).toBeVisible();
  await expect(page.getByTestId('memory-review-loaded-count')).toContainText('Loaded 51 of 51');
  await expect(page.getByRole('button', { name: /Review fixture 00/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Review fixture 01/, exact: false })).toHaveCount(0);

  await sections(page).getByRole('button', { name: 'Left out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review fixture 01' })).toBeVisible();
  await expect(page.getByText('Your note: Duplicate local coverage.')).toBeVisible();
});

test('what waits and what failed are decisions; the last answer closes the review', async ({ page }) => {
  await installReviewFixture(page);
  await page.goto('/dashboard/global-feed?memoryReview=proj-90&reviewStatus=pending');
  const review = page.getByRole('region', { name: 'Decisions' });
  // The link names an article that waits: its own decision is on screen, although the failed one comes first.
  await expect(review.getByRole('heading', { name: 'Add these 2 articles to Memory?' })).toBeVisible();
  await review.getByRole('button', { name: 'Leave all out' }).click();
  await expect(review.getByRole('heading', { name: 'This article could not be saved. Try again?' })).toBeVisible();
  await expect(review.getByText('The write stopped.')).toBeVisible();
  await review.getByRole('button', { name: 'Try again' }).click();
  await expect(review.getByRole('heading', { name: 'All done' })).toBeVisible();
  await expect(review.getByText('1 kept, 2 left out.')).toBeVisible();
});

test('Memory Review surfaces a queue load error', async ({ page }) => {
  await installReviewFixture(page, { failList: true });
  await page.goto('/dashboard/global-feed?memoryReview=proj-0&reviewStatus=projected');
  await expect(page.getByTestId('memory-review-load-error')).toHaveText('This list could not be loaded.');
  await expect(page.getByRole('alert').filter({ hasText: 'queue unavailable' })).toBeVisible();
  await sections(page).getByRole('button', { name: /^To decide/ }).click();
  await expect(page.getByTestId('memory-review-load-error')).toContainText('queue unavailable');
  await expect(page.getByTestId('memory-review-load-error').getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('Saved articles live inside Memory Review and preserve the decision and its ticks',async({page},info)=>{
  const article={id:'saved-memory-fixture',title:'Synthetic saved public report',source:'Synthetic archive desk',link:'https://example.test/saved-report',pubDate:'2026-10-19T12:00:00Z',contentSnippet:'Previously saved reporting retained on this device.',category:'WORLD'};
  await page.addInitScript(article=>localStorage.setItem('app-store',JSON.stringify({state:{storage:{articles:[{id:'saved-item',type:'article',timestamp:Date.now(),content:{article}}]}},version:0})),article);
  await installReviewFixture(page);
  await page.goto('/dashboard/global-feed?memoryReview=proj-90&reviewStatus=pending');
  const primary=page.getByRole('navigation',{name:'Global Feed sections'}),sections=page.getByRole('navigation',{name:'Memory Review sections'});
  await expect(primary.getByRole('button',{name:'Saved Articles',exact:true})).toHaveCount(0);
  await expect(primary.getByRole('button',{name:'Memory Review',exact:true})).toHaveCount(1);
  const review=page.getByRole('region',{name:'Decisions'});
  await expect(review.getByRole('heading',{name:'Add these 2 articles to Memory?'})).toBeVisible();
  await review.getByRole('checkbox',{name:'Review fixture 91'}).uncheck();
  await review.getByRole('button',{name:'Add a note'}).click();
  await review.getByRole('textbox',{name:"Note for the record's history"}).fill('Keep this unsent review note.');
  await sections.getByRole('button',{name:'Saved articles 1',exact:true}).click();
  await expect(page.getByRole('region',{name:'Saved articles',exact:true})).toContainText(article.title);
  await expect(page.locator('.global-article-card')).toHaveCount(1);
  await page.screenshot({path:info.outputPath('memory-review-saved-section.png')});
  await sections.getByRole('button',{name:/^To decide/}).click();
  await expect(review.getByRole('button',{name:'Add 1, leave out 1'})).toBeVisible();
  await expect(review.getByRole('textbox',{name:"Note for the record's history"})).toHaveValue('Keep this unsent review note.');
  await page.screenshot({path:info.outputPath('memory-review-decisions.png')});
});
