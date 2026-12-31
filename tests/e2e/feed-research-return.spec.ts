import { expect, test } from '@playwright/test';
import { openLiveFeed } from './liveFeed';
import type { SavedResearchConversation } from '../../src/shared/researchConversations';

const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };

for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) test(`Back to Feed releases expanded pane space (${viewport.width}px, ${reducedMotion})`, async ({ page }, info) => {
    await page.setViewportSize(viewport); await page.emulateMedia({ reducedMotion });
    await page.route('**/api/**', route => route.fulfill({ json: { ...engines, projects: [], conversations: [], text: '', enabled: false } }));
    await page.goto('/tests/e2e/fixtures/feed-research.html');
    const feed = page.locator('.global-feed-scroll'), slot = page.locator('.ask-feed-pane-slot');
    await page.getByRole('button', { name: 'Toggle Ask Feed' }).click();
    await page.getByRole('button', { name: 'Sources picker' }).click();
    await page.getByRole('button', { name: /Visible article/ }).click();
    await page.getByRole('button', { name: 'Close picker' }).click();
    const question = page.getByRole('textbox', { name: 'Research question' });
    await question.fill('Keep my question and story');
    for (let cycle = 0; cycle < 3; cycle++) {
      if (cycle === 0) await page.getByRole('button', { name: 'Expand research chat' }).click();
      await expect(slot).toHaveAttribute('data-expanded', 'true');
      await expect(feed).toBeHidden();
      await page.getByRole('button', { name: 'Back to feed', exact: true }).click();
      await expect(slot).toHaveAttribute('data-open', 'false');
      // Retained fullscreen preference must never reserve space when closed.
      await expect.poll(() => slot.evaluate(element => element.getBoundingClientRect().width)).toBeLessThan(1);
      await expect.poll(() => feed.evaluate(element => Math.abs(element.getBoundingClientRect().width - element.parentElement!.getBoundingClientRect().width))).toBeLessThan(1);
      await expect(page.getByText('Visible article card', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Toggle Ask Feed' }).click();
      await expect(question).toHaveValue('Keep my question and story');
      await expect(page.getByLabel('Attached news stories')).toContainText('Visible article');
    }
    await page.getByRole('button', { name: 'Dock research sidebar' }).click();
    await expect(slot).toHaveAttribute('data-expanded', 'false');
    await page.getByRole('button', { name: 'Back to feed', exact: true }).click();
    await expect.poll(() => slot.evaluate(element => element.getBoundingClientRect().width)).toBeLessThan(1);
    await page.screenshot({ path: info.outputPath('restored-feed.png') });
  });
}

test('populated Global Feed restores cards after fullscreen close and keeps the saved conversation', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'News', workspace: 'Global Feed' };
  const chat: SavedResearchConversation = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Preserved conversation', summary: '', turns: [], updatedAt: new Date().toISOString() };
  const articles = Array.from({ length: 20 }, (_, i) => ({ id: `fixture-story-${i}`, title: `Synthetic news story ${i}`, source: 'Fixture News', link: `https://example.test/story-${i}`, pubDate: new Date().toISOString(), image: '', contentSnippet: 'A synthetic report for the populated feed regression.', category: 'WORLD' }));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname === '/api/news/feed') return route.fulfill({ json: { articles, pagination: { page: 1, pageSize: 48, hasMore: false, nextPage: null }, generatedAt: new Date().toISOString() } });
    if (url.pathname === '/api/news/sources') return route.fulfill({ json: { sources: [] } });
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: engines });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: method === 'GET' ? { projects: [project], conversations: [chat] } : chat });
    if (url.pathname.includes('/research/conversations/')) return route.fulfill({ json: chat });
    if (url.pathname.endsWith('/research/feed/run')) {
      const request = route.request().postDataJSON();
      const answer = 'This synthetic conversation survives returning to the feed.';
      chat.turns.push({ id: request.requestKey, engine: 'codex', model: 'fixture', question: request.question, answer, state: 'completed', traces: [], citations: [] });
      return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'completed', runId: 'fixture', state: 'completed', answer }) + '\n' });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside isolated feed fixture' } });
    return route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 960 });
  await openLiveFeed(page);
  const grid = page.locator('.global-feed-card-window');
  await expect(grid.locator('.global-article-card')).toHaveCount(20);
  await page.getByRole('button', { name: 'Ask Feed about Global News', exact: true }).click();
  const panel = page.locator('#global-feed-research');
  await panel.getByRole('textbox', { name: 'Research question' }).fill('Remember this conversation');
  await panel.getByRole('button', { name: 'Run research' }).click();
  await expect(panel.locator('.research-outcome-completed')).toHaveText('Completed');
  await panel.getByRole('button', { name: 'Expand research chat' }).click();
  await expect(grid).toBeHidden();
  await page.getByRole('button', { name: 'Back to feed', exact: true }).click();
  await expect.poll(() => page.locator('.ask-feed-pane-slot').evaluate(element => element.getBoundingClientRect().width)).toBeLessThan(1);
  await expect(grid).toBeVisible();
  await expect(grid.locator('.global-article-card')).toHaveCount(20);
  await expect.poll(() => page.locator('.global-feed-scroll').evaluate(element => Math.abs(element.getBoundingClientRect().width - element.parentElement!.getBoundingClientRect().width))).toBeLessThan(1);
  await page.screenshot({ path: info.outputPath('populated-feed-restored.png') });
  await page.getByRole('button', { name: 'Ask Feed about Global News', exact: true }).click();
  await expect(panel.locator('.research-assistant-message')).toContainText('survives returning to the feed');
  await expect(panel.locator('.research-turn')).toHaveCount(1);
  // Closing via the feed header, not just Back to feed, obeys the same invariant.
  await page.getByRole('button', { name: 'Ask Feed about Global News', exact: true }).click();
  await expect.poll(() => page.locator('.ask-feed-pane-slot').evaluate(element => element.getBoundingClientRect().width)).toBeLessThan(1);
  await expect(grid).toBeVisible();
  expect(errors).toEqual([]);
});
