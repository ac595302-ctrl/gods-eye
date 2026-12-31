import { test, expect } from '@playwright/test';
// A name with no person record but mentioned in an article: People finds nothing, says so, and one click searches all
// records for the same words. SYNTHETIC records; routed API on the isolated fixture page.
test('an empty People search offers the same words across all records', async ({ page }, info) => {
  const article = { id: 'article-1', kind: 'evidence', subtype: 'article', displayLabel: 'Port authority names Ana Ruiz as director', description: 'Synthetic article.', aliases: [], identifiers: {}, metadata: {}, epistemicClass: 'raw_observation', reviewStatus: 'unreviewed', sensitivity: 'public', updatedAt: '2026-11-30T12:00:00Z' };
  const reads: string[] = [];
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/world-memory/objects') {
      const collection = url.searchParams.get('collection') || '', query = url.searchParams.get('query') || '';
      reads.push(collection + ':' + query);
      return route.fulfill({ json: { objects: collection === 'people' ? [] : query ? [article] : [], hasMore: false } });
    }
    if (url.pathname === '/api/world-memory/library/reconcile') return route.fulfill({ json: { objects: [], hasMore: false } });
    if (url.pathname.includes('/world-memory/records/')) return route.fulfill({ json: { object: article, sources: [], chunks: [], relations: [], neighbours: [], sourceHasMore: false, chunkHasMore: false, relationHasMore: false, selectedSource: null, analysis: null } });
    return route.fulfill({ json: {} });
  });
  await page.goto('/tests/e2e/fixtures/unified-library.html');
  await page.getByRole('button', { name: 'People & organizations', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search your library' }).or(page.getByRole('textbox', { name: 'Search your library' })).first().fill('Ana Ruiz');
  const empty = page.locator('.unified-library-empty').filter({ hasText: 'No matching records' });
  await expect(empty).toContainText('Nothing in People & organizations matches. Other records may mention it.');
  await expect(page.locator('.unified-search-popover:visible'), 'no empty suggestion box under the field').toHaveCount(0);
  await page.screenshot({ path: info.outputPath('synthetic-library-empty-people.png') });
  await empty.getByRole('button', { name: 'Search all records for “Ana Ruiz”' }).click();
  await expect(page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'All records', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(article.displayLabel).first()).toBeVisible();
  expect(reads.at(-1)).toBe('all:Ana Ruiz');
});
