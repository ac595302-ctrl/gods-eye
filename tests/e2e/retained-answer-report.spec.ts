import { expect, test } from '@playwright/test';

// A report from an Intel Search analysis kept in Unified Memory keeps its visuals (owner, 17 Dec 2026: "in the report
// stuff, if it's from unified memory, it doesn't get any of the visuals from Intel Search"). SYNTHETIC records on the
// isolated test server: the analysis record and its source are made through the app's own route; only the analysis's
// kept answer body and its picture are answered here, as the research store would. No model runs.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('Make a report turns a retained Intel Search answer into a report with its visual, picture and sources', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/dashboard/files');
  const made = async (data: Record<string, unknown>) => { const response = await page.request.post('/api/world-memory/objects', { data }); expect(response.ok(), await response.text()).toBe(true); return (await response.json()).object as { id: string }; };
  const source = await made({ kind: 'entity', subtype: 'organization', sensitivity: 'internal', displayLabel: 'Harbour authority weekly calls' });
  const analysisId = 'wmobj_research_' + 'b'.repeat(32);
  await made({ id: analysisId, kind: 'claim', subtype: 'research_analysis', sensitivity: 'internal', epistemicClass: 'model_inference', displayLabel: 'How busy was the harbour in December?', description: 'Calls rose in the second week.', metadata: { answerBody: 'research-answer' } });
  const timeline = { version: 1, kind: 'timeline', title: 'Port calls by week', items: [
    { id: 'w1', label: 'Week one: 12 calls', date: '2026-12-01', detail: 'Harbour count.', citationIds: ['C1'] },
    { id: 'w2', label: 'Week two: 17 calls', date: '2026-12-08', detail: 'Second count.', citationIds: ['C1'] }] };
  const picture = `/api/connectors/research/retained-answer/${analysisId}/image/0`;
  await page.route('**/api/connectors/research/retained-answer/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === picture) return route.fulfill({ contentType: 'image/png', body: PNG });
    if (path !== `/api/connectors/research/retained-answer/${analysisId}`) return route.fulfill({ status: 404, json: { error: 'This record keeps no answer body.' } });
    return route.fulfill({ json: { answer: '## Harbour calls\n\nCalls rose in the second week [C1].\n\n```godseye-ui\n' + JSON.stringify(timeline) + '\n```', pictures: [`![Harbour at dawn](${picture})`],
      citations: [{ citation: 'C1', id: source.id, version: '1', coverage: 'full' }], visuals: [{ id: 'visual-0', kind: 'artifact', language: 'godseye-ui', caption: 'Port calls by week' }],
      view: null, capturedAt: '2026-12-17T10:00:00Z', engine: 'Codex', model: 'gpt-6.3-astra' } });
  });

  await expect.poll(async () => ((await (await page.request.get('/api/world-memory/objects?' + new URLSearchParams({ query: 'How busy was the harbour', limit: '10' }))).json()).objects || []).some((object: { id: string }) => object.id === analysisId), { timeout: 20000 }).toBe(true);
  // Analyses are listed under All records.
  await page.getByRole('button', { name: 'All records', exact: true }).click();
  await page.getByLabel('Search your library').fill('How busy was the harbour');
  const library = page.getByTestId('canonical-library');
  await library.getByRole('button', { name: /How busy was the harbour in December/ }).first().click({ timeout: 25000 });
  const kept = library.getByRole('region', { name: 'Answer with its visuals' });
  await expect(kept.getByRole('region', { name: 'Port calls by week', exact: true })).toBeVisible({ timeout: 20000 });
  await kept.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('synthetic-retained-answer-record.png') });
  await kept.getByRole('button', { name: 'Make a report', exact: true }).click();
  await expect(kept.getByRole('status')).toContainText('It is open in Report Studio.');

  // The report opens in Report Studio with the visual as written, the picture and the sources as Memory records.
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gods-eye:report-studio:v1') || '{}').state?.reports?.[0]);
  expect(saved.title).toBe('How busy was the harbour in December?');
  expect(saved.answer).toContain('```godseye-ui');
  expect(saved.answer).toContain(picture);
  expect(saved.citations.map((item: { id: string; remoteId: string; provider: string }) => [item.id, item.remoteId, item.provider])).toEqual([['C1', source.id, 'memory'], ['C2', analysisId, 'memory']]);
  await expect(page.getByText(/from the Intel Search analysis kept in Unified Memory/).first()).toBeVisible({ timeout: 20000 });
  const visual = page.locator('.studio-report-body').getByRole('region', { name: 'Port calls by week', exact: true });
  await visual.scrollIntoViewIfNeeded();
  await expect(visual).toBeVisible();
  await expect(visual.getByRole('button', { name: /Open source C1:/ }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('synthetic-retained-answer-report.png') });
  expect(errors).toEqual([]);
});
