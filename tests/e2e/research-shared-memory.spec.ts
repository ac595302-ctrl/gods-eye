import { expect, test } from '@playwright/test';
const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'Synthetic shared evidence', workspace: 'Intel Search' };
const chat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Shared evidence fixture', turns: [], updatedAt: '2026-10-21T12:00:00Z' };
for (const surface of ['intel', 'feed', 'map']) test(`${surface} opens shared analysis, recorded evidence and the original source without another model run`, async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  let runs = 0; const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/map/context')) return route.fulfill({ json: { id: 'e8a0500b-adbc-48af-8e3c-d8e1a207bde1' } });
    if (pathname.endsWith('/memory/read')) {
      const { id, scope } = route.request().postDataJSON(); expect(scope).toEqual({});
      return route.fulfill({ json: { object: { id, displayLabel: id === 'analysis' ? 'Retained Harbor analysis' : 'Original Harbor evidence', description: id === 'analysis' ? 'Synthetic unreviewed analysis retained by another surface. The cause remains unconfirmed.' : 'Synthetic publisher excerpt: berth seven reopened after inspection.', reviewStatus: 'unreviewed', epistemicClass: id === 'analysis' ? 'model_inference' : 'observed_evidence', ...(id === 'source' ? { sourceUrl: 'https://example.test/harbor' } : {}) }, peers: [{ id: 'analysis', displayLabel: 'Retained Harbor analysis' }, { id: 'source', displayLabel: 'Original Harbor evidence' }], graphRevision: 7, truncated: false } });
    }
    if (pathname.endsWith('/feed/run')) {
      runs++; expect(route.request().postDataJSON().surface).toBe(surface);
      const answer = 'The retained analysis is provisional [C1].';
      return route.fulfill({ contentType: 'application/x-ndjson', body: [
        { type: 'citation', citation: { id: 'C1', provider: 'memory', remoteId: 'analysis', title: 'Retained Harbor analysis', author: 'Unified Memory · revision 7' } },
        { type: 'trace', trace: { id: 'retain', tool: 'unified_memory', state: 'completed', summary: 'Saved unreviewed analysis and 1 source references to shared Unified Memory', itemCount: 1 } },
        { type: 'completed', runId: 'synthetic-shared-memory', state: 'completed', answer },
      ].map(event => JSON.stringify(event)).join('\n') + '\n' });
    }
    if (pathname.endsWith('/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [project], conversations: [] } : chat });
    if (pathname.includes('/conversations/')) return route.fulfill({ json: chat });
    return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } }, text: '', enabled: false, tools: [], items: [], servers: [], automations: [] } });
  });
  await page.goto(surface === 'intel' ? '/tests/e2e/fixtures/intel-search.html' : '/tests/e2e/fixtures/feed-research.html' + (surface === 'map' ? '?map' : ''));
  if (surface === 'feed') await page.getByRole('button', { name: 'Toggle Ask Feed' }).click();
  if (surface === 'map') await page.getByRole('button', { name: 'Ask Map', exact: true }).click();
  const question = page.getByLabel('Research question', { exact: true });
  await question.fill('What did we retain about the Harbor inspection?');
  await page.getByRole('button', { name: 'Run research', exact: true }).click();
  await page.getByRole('button', { name: /^Open source \d+: Retained Harbor analysis$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Memory citation' });
  await expect(dialog).toContainText('cause remains unconfirmed');
  await dialog.getByRole('button', { name: 'Original Harbor evidence', exact: true }).click();
  await expect(dialog).toContainText('berth seven reopened');
  await dialog.getByRole('button', { name: 'Open original source', exact: true }).click();
  await expect.poll(() => page.evaluate(() => ((window as any).intelFixtureWindows?.() || (window as any).researchFixtureWindows()).some((item: any) => item.type === 'reader' && item.data?.link === 'https://example.test/harbor'))).toBe(true);
  await dialog.getByRole('button', { name: 'Back to cited record', exact: true }).click();
  await expect(dialog).toContainText('cause remains unconfirmed');
  await page.screenshot({ path: info.outputPath(`synthetic-${surface}-shared-memory-source-path.png`) });
  await dialog.getByRole('button', { name: 'Close memory citation', exact: true }).click();
  await question.fill('Unsent shared-evidence follow-up');
  expect(runs).toBe(1); expect(errors).toEqual([]);
});
for (const theme of ['blue', 'dark']) test(`an own note is named as the person's own in the sources (${theme})`, async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/feed/run')) return route.fulfill({ contentType: 'application/x-ndjson', body: [
      { type: 'trace', trace: { id: 'T1', tool: 'memory_search', state: 'completed', summary: 'Search memory: harbor plan · with your own records, because you ask “did I plan”', itemCount: 2 } },
      { type: 'citation', citation: { id: 'C1', provider: 'memory', remoteId: 'note', title: 'Harbor plan', author: 'Your own note · revision 3' } },
      { type: 'citation', citation: { id: 'C2', provider: 'memory', remoteId: 'wire', title: 'Berth seven reopens', author: 'Synthetic Fixture News · revision 3' } },
      { type: 'completed', runId: 'synthetic-own-note', state: 'completed', answer: 'You planned to use berth seven [C1]. It reopened on Tuesday [C2].' },
    ].map(event => JSON.stringify(event)).join('\n') + '\n' });
    if (pathname.endsWith('/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [project], conversations: [] } : chat });
    if (pathname.includes('/conversations/')) return route.fulfill({ json: chat });
    return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } }, text: '', enabled: false, tools: [], items: [], servers: [], automations: [] } });
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  if (theme === 'dark') await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
  await page.getByLabel('Research question', { exact: true }).fill('What did I plan for the harbor?');
  await page.getByRole('button', { name: 'Run research', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Open source \d+: Harbor plan$/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath(`synthetic-own-note-${theme}-answer.png`) });
  await page.getByRole('button', { name: 'Evidence, 2 sources', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Investigation state' });
  await panel.getByRole('tab', { name: /^Source evidence/ }).click();
  await expect(panel.getByText(/Your own note/).first()).toBeVisible();
  await expect(panel.getByText(/Synthetic Fixture News/).first()).toBeVisible();
  await page.waitForTimeout(400); // the panel fades in
  await page.screenshot({ path: info.outputPath(`synthetic-own-note-${theme}-sources.png`) });
});
