import { expect, test, type Page } from '@playwright/test';
import { openLiveFeed } from './liveFeed';
import { captionEndsOnCompleteWord } from '../../src/features/global-feed/runtime/for-you/completeLineClamp';

const longTag = `bounded-${'international-coverage-'.repeat(12)}tag`;
const fixtureArticles = [
  {
    id: 'fixture-card-international',
    title: 'South Africa climate technology update',
    link: 'https://fixture.invalid/articles/international',
    url: 'https://fixture.invalid/articles/international',
    pubDate: '2026-09-08T12:00:00.000Z',
    source: 'Synthetic News Desk',
    sourceId: 'synthetic-news',
    contentSnippet: 'A deterministic intercepted-news fixture for card visual regression coverage. Detailed reporting remains visible when the card row has vertical room, while the final complete line stays cleanly bounded without exposing a clipped fragment underneath. Additional neutral context extends beyond the visible limit so the browser must clamp at a complete fourth line.',
    image: '/synthetic-card.svg',
    category: 'WORLD',
    tags: ['#Café Política', '東京市場', longTag],
    provider: 'configured-feed',
    biasRating: 'center',
    factualityRating: 'high',
    owner: 'Synthetic Desk',
  },
  {
    id: 'fixture-card-fallback',
    title: "Democrats 'overwhelmingly' opposed to current Israeli regime, California governor says",
    link: 'https://fixture.invalid/articles/fallback',
    url: 'https://fixture.invalid/articles/fallback',
    pubDate: '2026-09-08T11:00:00.000Z',
    source: 'Synthetic News Desk',
    sourceId: 'synthetic-news',
    contentSnippet: 'President Trump and California governor Gavin Newsom discussed Netanyahu and Gaza.',
    image: '',
    category: 'World',
    provider: 'configured-feed',
    biasRating: 'center',
    factualityRating: 'mostly-factual',
  },
  {
    id: 'fixture-card-static',
    title: 'World diplomacy update',
    link: 'https://fixture.invalid/articles/static',
    url: 'https://fixture.invalid/articles/static',
    pubDate: '2026-09-08T10:00:00.000Z',
    source: 'Synthetic News Desk',
    sourceId: 'synthetic-news',
    contentSnippet: 'A second deterministic card keeps the grid populated at narrow widths.',
    image: '',
    category: 'World',
    tags: [],
    provider: 'configured-feed',
    biasRating: 'center',
    factualityRating: 'unknown',
  },
  {
    id: 'fixture-card-partial',
    title: 'AI systems update',
    link: 'https://fixture.invalid/articles/partial',
    url: 'https://fixture.invalid/articles/partial',
    pubDate: '2026-09-08T08:00:00.000Z',
    source: 'Synthetic News Desk',
    sourceId: 'synthetic-news',
    contentSnippet: 'This article exercises the compact display alias without changing its canonical topic identity.',
    image: '',
    category: 'Technology',
    provider: 'configured-feed',
    biasRating: 'center',
    factualityRating: 'mostly-factual',
  },
  {
    id: 'fixture-card-punctuation-fallback',
    title: 'Cybersecurity incident update',
    link: 'https://fixture.invalid/articles/punctuation-fallback',
    url: 'https://fixture.invalid/articles/punctuation-fallback',
    pubDate: '2026-09-08T09:00:00.000Z',
    source: 'Synthetic News Desk',
    sourceId: 'synthetic-news',
    contentSnippet: 'Punctuation-only legacy tags do not become unsupported card topics.',
    image: '',
    category: 'Security',
    tags: ['!!!'],
    provider: 'configured-feed',
    biasRating: 'center',
    factualityRating: 'unknown',
  },
];

async function installInterceptedNewsFixture(page: Page, articles = fixtureArticles) {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
      await route.abort();
      return;
    }
    if (url.pathname === '/synthetic-card.svg') {
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="700" viewBox="0 0 1200 700"><rect width="1200" height="700" fill="#1c6b87"/><circle cx="900" cy="180" r="180" fill="#8d5cff"/><path d="M0 590 300 330 560 520 820 260 1200 600V700H0Z" fill="#07111f" opacity=".72"/></svg>',
      });
      return;
    }
    if (url.pathname === '/api/news/feed') {
      await route.fulfill({
        contentType: 'application/json',
        headers: { etag: 'synthetic-global-feed-v1' },
        body: JSON.stringify({
          articles,
          generatedAt: '2026-09-08T12:00:00.000Z',
          pagination: { page: 0, pageSize: 36, hasMore: false, nextPage: null },
        }),
      });
      return;
    }
    if (url.pathname === '/api/news/sources') {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ sources: [] }) });
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      // Keep reader/background requests synthetic too. No server API request,
      // paid provider, or write can escape this fixture.
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Outside isolated card fixture' }) });
      return;
    }
    await route.continue();
  });
}

async function cardMetrics(page: Page) {
  return page.locator('.global-article-card').first().evaluate((card) => {
    const visual = card.querySelector<HTMLElement>('.global-article-visual');
    const image = card.querySelector<HTMLImageElement>('.global-article-image');
    const tags = card.querySelector<HTMLElement>('.global-article-tags');
    const caption = card.querySelector<HTMLElement>('.global-article-caption');
    const tagRects = [...card.querySelectorAll<HTMLElement>('.global-article-tag')].map((tag) => {
      const rect = tag.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    const tagsRect = tags?.getBoundingClientRect();
    const cardStyle = getComputedStyle(card);
    const imageStyle = image ? getComputedStyle(image) : null;
    const visualBefore = visual ? getComputedStyle(visual, '::before') : null;
    const visualAfter = visual ? getComputedStyle(visual, '::after') : null;
    const captionStyle = caption ? getComputedStyle(caption) : null;
    return {
      cardWidth: card.getBoundingClientRect().width,
      cardScrollWidth: card.scrollWidth,
      cardClientWidth: card.clientWidth,
      visualWidth: visual?.getBoundingClientRect().width || 0,
      visualHeight: visual?.getBoundingClientRect().height || 0,
      cardFilter: cardStyle.filter,
      imageOpacity: imageStyle?.opacity || null,
      imageFilter: imageStyle?.filter || null,
      visualBeforeContent: visualBefore?.content || null,
      visualAfterContent: visualAfter?.content || null,
      visualBeforeBackground: visualBefore?.backgroundImage || null,
      visualAfterBackground: visualAfter?.backgroundImage || null,
      tagsLeft: tagsRect?.left || 0,
      tagsRight: tagsRect?.right || 0,
      tagsWidth: tagsRect?.width || 0,
      tagRects,
      captionClientHeight: caption?.clientHeight || 0,
      captionScrollHeight: caption?.scrollHeight || 0,
      captionText: caption?.textContent || '',
      captionInnerText: caption?.innerText || '',
      captionOverflowWrap: captionStyle?.overflowWrap || '',
      captionWordBreak: captionStyle?.wordBreak || '',
      captionLineHeight: Number.parseFloat(captionStyle?.lineHeight || '0'),
    };
  });
}

async function expectCardToFit(page: Page, label: string) {
  // Viewport changes animate the Sidebar width for 300 ms. Assert the settled
  // card, not an intermediate 120px layout during that existing transition.
  await expect.poll(async () => {
    const current = await cardMetrics(page);
    return current.cardScrollWidth <= current.cardClientWidth + 1;
  }, { message: label }).toBe(true);
  const metrics = await cardMetrics(page);
  expect(metrics.cardWidth, label).toBeGreaterThan(0);
  expect(metrics.visualWidth, label).toBeGreaterThan(0);
  expect(metrics.visualHeight, label).toBeGreaterThan(0);
  expect(metrics.cardScrollWidth, label).toBeLessThanOrEqual(metrics.cardClientWidth + 1);
  expect(metrics.tagsWidth, label).toBeGreaterThan(0);
  for (const rect of metrics.tagRects) {
    const boundsLabel = `${label}: ${JSON.stringify({ tagsLeft: metrics.tagsLeft, tagsRight: metrics.tagsRight, rect })}`;
    expect(rect.left, boundsLabel).toBeGreaterThanOrEqual(metrics.tagsLeft - 2);
    expect(rect.right, boundsLabel).toBeLessThanOrEqual(metrics.tagsRight + 2);
  }
  await expect.poll(async () => {
    const current = await cardMetrics(page);
    return current.captionScrollHeight <= current.captionClientHeight + 1
      && captionEndsOnCompleteWord(current.captionText, fixtureArticles[0].contentSnippet);
  }, { message: `${label}: complete caption after resize` }).toBe(true);
}

async function expectConsistentCardGeometry(page: Page) {
  const cards = page.locator('.global-article-card');
  await expect.poll(() => cards.evaluateAll(elements => {
    const heights = elements.map(card => card.getBoundingClientRect().height);
    return Math.max(...heights) - Math.min(...heights);
  })).toBeLessThanOrEqual(1);
  // Owner, 23 Dec 2026: photo and headline lead; then two rows. The topics and the date, quiet; the publisher over its
  // rating, with the coverage button beside them (below them on the narrowest card).
  const footerGeometry = await cards.evaluateAll(elements => elements.map(card => {
    const at = (selector: string) => card.querySelector(selector)!.getBoundingClientRect();
    const topics = at('.global-article-meta-row'), source = at('.global-article-publisher-badge'), rating = at('.global-article-rating'), bias = at('.global-article-bias');
    const date = at('time'), coverage = at('.coverage-button'), style = getComputedStyle(card), wide = card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) >= 340;
    const middle = (rect: DOMRect) => (rect.top + rect.bottom) / 2;
    return {
      topicsAbovePublisher: source.top - topics.bottom,
      ratingUnderName: rating.top - source.bottom,
      sharedLeftEdge: Math.abs(rating.left - source.left),
      bodyFits: card.scrollHeight <= card.clientHeight + 1,
      wideLinesAligned: !wide || Math.abs(middle(coverage) - (source.top + rating.bottom) / 2) <= 2,
      order: date.bottom <= source.top && Math.abs(date.right - coverage.right) <= 1 && (wide ? bias.right <= coverage.left : coverage.top >= rating.bottom),
    };
  }));
  for (const footer of footerGeometry) {
    expect(footer.topicsAbovePublisher).toBeGreaterThanOrEqual(12);
    expect(footer.ratingUnderName).toBeGreaterThanOrEqual(-1);
    expect(footer.ratingUnderName).toBeLessThanOrEqual(3);
    expect(footer.sharedLeftEdge).toBeLessThanOrEqual(1);
    expect(footer.bodyFits).toBe(true);
    expect(footer.wideLinesAligned).toBe(true);
    expect(footer.order).toBe(true);
  }
  await expect(cards.locator('.global-source-mark,.global-article-static-visual')).toHaveCount(0);
}

async function positionCardScreenshot(page: Page) {
  const feedScroll = page.locator('.global-feed-scroll');
  await feedScroll.evaluate((element) => element.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  // The stable card owns scroll geometry; its image may be parked offscreen.
  await page.locator('.global-article-card').first().scrollIntoViewIfNeeded();
  await expect(page.locator('.global-article-card').first().locator('img.global-article-image')).toBeVisible();
}

test('Global Feed cards preserve natural imagery, bounded tags, and native open behavior', async ({ page }) => {
  await installInterceptedNewsFixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openLiveFeed(page);
  // This visual fixture deliberately mixes World, Technology and Cyber stories.
  await page.locator('.global-topic-tabs').getByRole('button', { name: 'All', exact: true }).click();

  const cards = page.locator('.global-article-card');
  await expect(cards).toHaveCount(fixtureArticles.length);
  await expect(cards.first().getByRole('heading', { name: fixtureArticles[0].title })).toBeVisible();
  await expect(cards.first().locator('.global-article-origin').getByLabel('Publisher: Synthetic News Desk',{exact:true})).toBeVisible();
  await expect(cards.first().locator('.global-article-origin').getByLabel(/^Source bias: center$/i)).toBeVisible();
  await expect(cards.first().locator('.global-article-visual .global-article-publisher-badge')).toHaveCount(0);
  await page.locator('.global-feed-shell').evaluate((shell) => {
    // Exercise the base card hover rule; the production performance class is
    // intentionally removed from this synthetic DOM only.
    shell.classList.remove('global-feed-performance');
  });
  await expect(page.locator('.global-article-tag').filter({ hasText: '#SOUTH-AFRICA' })).toBeVisible();
  await expect(page.locator('.global-article-tag').filter({ hasText: '#CLIMATE' })).toBeVisible();
  await expect(cards.nth(1).locator('.global-article-tag')).toHaveCount(3);
  await expect(cards.nth(1).locator('.global-article-tag')).toHaveText(['#California', '#Politics', '#Gavin-Newsom']);
  await expect(cards.nth(2).locator('.global-article-tag')).toHaveCount(1);
  await expect(cards.nth(2).locator('.global-article-tag')).toHaveText(['#Diplomacy']);
  await expect(cards.nth(2).locator('.global-article-tag', { hasText: '#WORLD' })).toHaveCount(0);
  await expect(cards.nth(2).locator('.global-article-tag', { hasText: '#NEWS' })).toHaveCount(0);
  await expect(cards.nth(4).locator('.global-article-tag')).toHaveCount(1);
  await expect(cards.nth(4).locator('.global-article-tag')).toHaveText(['#Cybersecurity']);
  await expect(cards.first().locator('.global-article-tag')).toHaveCount(3);
  await expect(cards.first().locator('.global-article-tag').nth(2)).toHaveText('#Technology');
  await expect(cards.nth(3).locator('.global-article-tag')).toHaveCount(1);
  await expect(cards.nth(3).locator('.global-article-tag')).toHaveText(['#AI']);
  await expect(cards.nth(3).locator('.global-article-tag', { hasText: '—' })).toHaveCount(0);
  const topicChipStyles = await cards.first().locator('.global-article-tag').evaluateAll((chips) => chips.map((chip) => {
    const rect = chip.getBoundingClientRect();
    const style = getComputedStyle(chip);
    return { width: rect.width, display: style.display, justifyContent: style.justifyContent };
  }));
  expect(topicChipStyles.every((chip) => chip.display === 'flex' && chip.justifyContent === 'center')).toBe(true);
  expect(new Set(topicChipStyles.map((chip) => Math.round(chip.width))).size).toBeGreaterThan(1);
  await expectCardToFit(page, 'desktop');
  await expectConsistentCardGeometry(page);
  await expect.poll(async () => {
    const metrics = await cardMetrics(page);
    if (!(metrics.captionClientHeight > 0)) return 'no-height';
    if (metrics.captionScrollHeight > metrics.captionClientHeight + 1) {
      return `overflow:${metrics.captionScrollHeight}>${metrics.captionClientHeight}`;
    }
    if (metrics.captionText.includes('lin...') || metrics.captionInnerText.includes('lin...')) {
      return 'mid-word';
    }
    return 'fit';
  }).toBe('fit');
  const captionMetrics = await cardMetrics(page);
  // Whole sentences only (owner, 4 Dec 2026): the caption shows the complete sentences that fit, so it may use fewer
  // than all of its lines, but it is never empty when the first sentence fits and never ends inside a sentence.
  expect(captionMetrics.captionClientHeight).toBeGreaterThan(captionMetrics.captionLineHeight * 0.9);
  expect(captionMetrics.captionText.trim()).toMatch(/[.!?]$/);
  expect(captionMetrics.captionClientHeight).toBeLessThanOrEqual(captionMetrics.captionLineHeight * 8 + 4);
  expect(captionMetrics.captionScrollHeight).toBeLessThanOrEqual(captionMetrics.captionClientHeight + 1);
  expect(captionMetrics.captionOverflowWrap).not.toBe('anywhere');
  expect(captionMetrics.captionWordBreak).toBe('normal');
  expect(captionMetrics.captionText.endsWith('lin...')).toBe(false);
  expect(captionMetrics.captionText.includes('lin...')).toBe(false);
  expect(captionMetrics.captionInnerText.includes('lin...')).toBe(false);
  const captionSource = fixtureArticles[0].contentSnippet;
  expect(captionEndsOnCompleteWord(captionMetrics.captionText, captionSource)).toBe(true);
  expect(captionEndsOnCompleteWord(captionMetrics.captionInnerText, captionSource)).toBe(true);
  const displayedCaption = captionMetrics.captionText.replace(/\s+/gu, ' ').trim().replace(/…$/, '').replace(/\.{3}$/u, '');
  const displayedInner = captionMetrics.captionInnerText.replace(/\s+/gu, ' ').trim().replace(/…$/, '').replace(/\.{3}$/u, '');
  expect(captionSource.startsWith(displayedCaption) || displayedCaption === captionSource).toBe(true);
  expect(captionSource.startsWith(displayedInner) || displayedInner === captionSource).toBe(true);
  if (displayedCaption !== captionSource) {
    const next = captionSource.slice(displayedCaption.length, displayedCaption.length + 1);
    expect(!next || /\s/.test(next)).toBe(true);
  }

  const visualOverlayChildren = cards.first().locator('.global-article-visual > .absolute.inset-0');
  await expect(visualOverlayChildren).toHaveCount(0);
  await expect.poll(async () => (await cardMetrics(page)).imageOpacity).toBe('1');
  let metrics = await cardMetrics(page);
  expect(metrics.cardFilter).toBe('none');
  expect(metrics.imageOpacity).toBe('1');
  expect(metrics.imageFilter).toBe('none');
  expect(metrics.visualBeforeContent).toBe('none');
  expect(metrics.visualAfterContent).toBe('none');
  expect(metrics.visualBeforeBackground).toBe('none');
  expect(metrics.visualAfterBackground).toBe('none');

  await cards.first().hover();
  await expect.poll(async () => (await cardMetrics(page)).cardFilter).toBe('none');
  await expect.poll(async () => (await cardMetrics(page)).imageOpacity).toBe('1');
  metrics = await cardMetrics(page);
  expect(metrics.imageOpacity).toBe('1');
  expect(metrics.imageFilter).toBe('none');
  expect(metrics.visualBeforeContent).toBe('none');
  expect(metrics.visualAfterContent).toBe('none');

  await expect(cards.locator('.lucide-ellipsis,.lucide-share-2')).toHaveCount(0);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(value:string)=>{(window as any).copiedCardUrl=value;}}}));
  await cards.first().getByRole('button',{name:'Copy article link',exact:true}).click();
  expect(await page.evaluate(()=>(window as any).copiedCardUrl)).toBe(fixtureArticles[0].link);
  await expect(page.getByRole('dialog',{name:'Article Reader'})).toHaveCount(0);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined}));
  await cards.first().getByRole('button',{name:'Copy article link',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Article Reader'})).toHaveCount(0);

  // A click on the card opens that article; the story's other reports have their own action (owner, 20 Dec 2026).
  await expect(cards.first().getByRole('button', { name: 'View coverage', exact: true })).toHaveCount(1);
  const reader = page.getByRole('dialog', { name: 'Article Reader' });
  await expect(reader).toHaveCount(0);

  const openButton = cards.first().getByRole('button', { name: `Read: ${fixtureArticles[0].title}`, exact: true });
  await openButton.focus();
  await page.keyboard.press('Enter');
  await expect(reader).toBeVisible();
  await reader.getByRole('button', { name: 'Close Article Reader' }).click();

  await positionCardScreenshot(page);
  await page.screenshot({ path: '/tmp/gods-eye-global-feed-card-visuals/global-feed-card-desktop.png', fullPage: true });
  await cards.first().screenshot({ path: '/tmp/gods-eye-global-feed-card-visuals/global-feed-card-detail.png' });

  // A 1152px reduced CSS viewport approximates 1440px at 125% browser zoom;
  // Playwright does not emulate browser zoom here.
  await page.setViewportSize({ width: 1152, height: 900 });
  await expectCardToFit(page, '125%-equivalent reduced CSS viewport');
  await expectConsistentCardGeometry(page);
  await positionCardScreenshot(page);
  await page.screenshot({ path: '/tmp/gods-eye-global-feed-card-visuals/global-feed-card-zoom.png', fullPage: true });

  await page.setViewportSize({ width: 420, height: 900 });
  await expectCardToFit(page, 'narrow');
  await expectConsistentCardGeometry(page);
  await expect(page.locator('.global-article-tag').filter({ hasText: '#SOUTH-AFRICA' })).toBeVisible();
  await expect(page.locator('.global-article-tag').filter({ hasText: '#CLIMATE' })).toBeVisible();

  // Capture only the two final synthetic review artifacts requested by the parent.
  await positionCardScreenshot(page);
  await page.screenshot({ path: '/tmp/gods-eye-global-feed-card-visuals/global-feed-card-narrow.png', fullPage: true });
});

test('Different photo headlines and captions keep aligned cards in the live performance grid and research dock', async ({ page }) => {
  const articles = fixtureArticles.slice(0, 3).map(article => ({ ...article, image: '/synthetic-card.svg' }));
  await installInterceptedNewsFixture(page, articles);
  await page.setViewportSize({ width: 1920, height: 1100 });
  await openLiveFeed(page);
  await page.locator('.global-topic-tabs').getByRole('button', { name: 'All', exact: true }).click();
  const cards = page.locator('.global-article-card');
  await expect(cards).toHaveCount(3);
  await expect(cards.last().locator('img')).toBeVisible();
  await expectConsistentCardGeometry(page);
  await page.screenshot({ path: '/tmp/gods-eye-global-feed-card-visuals/equal-photo-cards.png' });
  await page.getByRole('button', { name: 'Ask Feed about Global News', exact: true }).click();
  await expect(page.locator('.ask-feed-pane-slot[data-open="true"]')).toBeVisible();
  await expect(page.locator('.ask-feed-research')).toBeVisible();
  await expectConsistentCardGeometry(page);
  await expectCardToFit(page, 'docked research');
  await page.screenshot({ path: '/tmp/gods-eye-global-feed-card-visuals/equal-photo-cards-dock.png' });
});

test('A full page of skipped cards does not impose a stale tall placeholder on visible compact cards', async ({ page }) => {
  const articles = Array.from({ length: 36 }, (_, index) => ({
    ...fixtureArticles[index % 3],
    id: `compact-page-${index}`,
    link: `https://fixture.invalid/articles/compact-${index}`,
    url: `https://fixture.invalid/articles/compact-${index}`,
    image: '/synthetic-card.svg',
  }));
  await installInterceptedNewsFixture(page, articles);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openLiveFeed(page);
  await page.locator('.global-topic-tabs').getByRole('button', { name: 'All', exact: true }).click();
  const cards = page.locator('.global-article-card');
  await expect(cards).toHaveCount(36);
  await expect(cards.first().locator('img')).toBeVisible();
  const height = () => cards.first().evaluate(card => card.getBoundingClientRect().height);
  await expect.poll(height).toBeLessThan(510);
  await page.getByRole('button', { name: 'Ask Feed about Global News', exact: true }).click();
  await expect(page.locator('.ask-feed-research')).toBeVisible();
  // Narrower text/topics can need more rows; neither host should inherit the
  // old 520px skipped-content estimate as a minimum for every visible card.
  await expect.poll(height).toBeLessThan(510);
  await expectCardToFit(page, 'full-page docked research');
  const heights = await cards.evaluateAll(items => items.map(card => card.getBoundingClientRect().height));
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: '/tmp/gods-eye-global-feed-card-visuals/compact-full-page-dock.png' });
});
