import { test, expect } from '@playwright/test';

test('Analytics saved output projects a canonical calculation_receipt, opens exact version from Unified Files, cites in Report Studio, and enforces withdrawal/restore', async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1500, height: 960 });

  let modelCalls = 0;
  await page.route('**/api/ai/**', (route) => {
    modelCalls++;
    return route.abort();
  });
  await page.route('**/api/connectors/research/engines**', (route) =>
    route.fulfill({ json: { engines: [], scope: {} } }),
  );

  // 1. Create & extract a deterministic CSV table in Analytics, map & admit it to Unified Memory.
  const createdRes = await request.post('/api/analytics/sources', {
    data: { name: 'regional-ledger.csv', text: 'Region,Amount\nNorth,10\nSouth,-4\nNorth,7' },
  });
  expect(createdRes.ok()).toBe(true);
  const { source: initialSource } = await createdRes.json();

  await expect
    .poll(async () => {
      const detail = await (await request.get(`/api/analytics/sources/${initialSource.id}`)).json();
      return detail.source?.unitCount;
    })
    .toBe(3);

  const detailBefore = await (await request.get(`/api/analytics/sources/${initialSource.id}`)).json();
  const sourceRevision: string = detailBefore.source.sourceRevision;

  await request.post(`/api/analytics/sources/${initialSource.id}/map`, {
    data: { sourceRevision, column: 0, entityType: 'location' },
  });
  const mappedDetail = await (await request.get(`/api/analytics/sources/${initialSource.id}`)).json();
  await request.post(`/api/analytics/sources/${initialSource.id}/review`, {
    data: {
      sourceRevision,
      proposalRevision: mappedDetail.source.proposalRevision,
      decisions: mappedDetail.candidates.map((c: any) => ({ id: c.id, decision: 'accepted' })),
    },
  });
  const preview = await (await request.get(`/api/analytics/sources/${initialSource.id}/preview`)).json();
  const admitRes = await request.post(`/api/analytics/sources/${initialSource.id}/admit`, {
    data: {
      sourceRevision,
      proposalRevision: preview.source.proposalRevision,
      expectedGraphRevision: preview.expectedGraphRevision,
    },
  });
  expect(admitRes.ok()).toBe(true);

  // Add a second non-Analytics record so Unified Files displays the origin filter dropdown (origins.length > 1).
  await page.goto('/dashboard/notepad');
  await page.getByPlaceholder('Note title').fill('Peer comparison note');
  await page.getByPlaceholder(/Write here, or paste/).fill('Context note for origin filter.');
  const noteAccepted = page.waitForResponse(
    (response) => response.url().endsWith('/api/world-memory/notepad/save') && response.request().method() === 'POST',
    { timeout: 30000 },
  );
  await page.getByRole('button', { name: 'Save to Memory', exact: true }).click();
  await expect(page.getByText('Saved to Unified Memory as a note.')).toBeVisible({ timeout: 20000 });
  const savedNote = await noteAccepted;
  expect(savedNote.ok()).toBe(true);
  expect((await savedNote.json()).canRestore).toBe(true);

  // 2. Run a deterministic grouped sum and capture both Calculation and Comparison Chart outputs.
  const calcRes = await request.post(`/api/analytics/sources/${initialSource.id}/calculate`, {
    data: { sourceRevision, column: 1, operation: 'sum', scope: 'all', excludeInvalid: true, groupBy: 0 },
  });
  expect(calcRes.ok()).toBe(true);
  const { calculation } = await calcRes.json();

  const captureRes = await request.post(
    `/api/analytics/sources/${initialSource.id}/calculations/${calculation.id}/output`,
    { data: { chart: true } },
  );
  expect(captureRes.ok()).toBe(true);
  const { artifact: chartArtifact } = await captureRes.json();

  // 3. Open Unified Files, filter by Analytics origin, inspect the complete receipt.
  await page.goto('/dashboard/files');
  const library = page.getByTestId('canonical-library');
  await expect(library).toBeVisible({ timeout: 30000 });

  const originSelect = library.getByLabel('Filter by the app a record came from');
  await expect(originSelect).toBeVisible({ timeout: 20000 });
  await originSelect.selectOption('analytics');

  const chartRow = library.getByRole('button', { name: /Calculation receipt.*Chart · regional-ledger\.csv/ });
  await expect(chartRow).toBeVisible({ timeout: 20000 });
  await chartRow.click();

  const receiptRegion = library.getByRole('region', { name: 'Saved calculation receipt' });
  await expect(receiptRegion).toContainText('Comparison chart · sum(Amount) by Region');
  await expect(receiptRegion).toContainText('13');
  await expect(receiptRegion).toContainText('North');
  await expect(receiptRegion).toContainText('17');
  await expect(receiptRegion).toContainText('South');
  await expect(receiptRegion).toContainText('-4');

  // 4. Open exact Analytics output via verified locator.
  await receiptRegion.getByRole('button', { name: 'Open in Analytics', exact: true }).click();
  const historicalRegion = page.getByRole('region', { name: 'Historical derived output' });
  await expect(historicalRegion).toBeVisible({ timeout: 20000 });
  await expect(historicalRegion).toContainText('Chart · regional-ledger.csv');
  // The person reads when this version was saved; its exact name stands in the receipt.
  await expect(historicalRegion).toContainText(`Saved ${await page.evaluate((at) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }), chartArtifact.context.capturedAt)}`);
  const receiptVersion = historicalRegion.getByText(`Version ${chartArtifact.context.artifactRevision}`, { exact: true });
  await expect(receiptVersion).toBeHidden();
  await historicalRegion.getByText('How it was calculated', { exact: true }).click();
  await expect(receiptVersion).toBeVisible();
  await expect(historicalRegion.getByRole('heading', { name: 'The sources did not change' })).toBeVisible({ timeout: 15000 });

  // 5. Withdraw parent source -> verify old open link blocks when rechecked; restore -> verify exact version reopens.
  const withdrawRes = await request.post(`/api/analytics/sources/${initialSource.id}/withdraw`, {
    data: { sourceRevision },
  });
  expect(withdrawRes.ok()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect(historicalRegion.getByRole('alert')).toContainText('unavailable in Unified Memory');

  const restoreRes = await request.post(`/api/analytics/sources/${initialSource.id}/restore`, {
    data: { sourceRevision },
  });
  expect(restoreRes.ok()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect(historicalRegion.getByRole('heading', { name: 'The sources did not change' })).toBeVisible({ timeout: 15000 });

  // 6. Cite in Report Studio from Analytics output view -> verify complete captured output arrives with zero model calls.
  await historicalRegion.getByRole('button', { name: 'Cite in Report Studio', exact: true }).click();
  const capturedOutputs = page.getByRole('region', { name: 'Captured outputs' });
  await expect(capturedOutputs).toBeVisible({ timeout: 20000 });
  await expect(capturedOutputs).toContainText('Chart · regional-ledger.csv');
  await expect(capturedOutputs).toContainText('Complete historical result, recipe and input locations retained');

  expect(modelCalls).toBe(0);
});

test('Workflow output pages keep their real offsets and remove withdrawn results on inspection', async ({ page }, info) => {
  const offsets: number[] = [];
  await page.setViewportSize({width: 1152, height: 756});
  await page.route('**/api/analytics/workflow-outputs?**', route => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
    offsets.push(offset);
    const outputs = offset === 7 ? [] : [{
      objectId: 'synthetic-output-' + offset, revision: 1,
      title: offset === 0 ? 'Weekly port activity by district' : 'Shipping movements',
      updatedAt: '2026-10-01T12:00:00Z',
    }];
    return route.fulfill({json: {outputs, nextOffset: offset === 0 ? 7 : offset === 7 ? 12 : null}});
  });
  await page.goto('/dashboard/analytics');
  const workspace = page.getByRole('navigation', {name:'Analytics workspace'});
  await workspace.getByRole('button', {name:'Outputs', exact:true}).click();
  const list = page.getByRole('region',{name:'Retained outputs'});
  await list.getByRole('button',{name:'Workflow outputs'}).click();
  const next = list.getByRole('button',{name:'Next'});
  const previous = list.getByRole('button',{name:'Previous'});
  await expect(list).toContainText('Weekly port activity');
  await next.click();
  await expect(list).toContainText('No available workflow results');
  await expect(list).toContainText('Page 2');
  await next.click();
  await expect(list).toContainText('Shipping movements');
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(list).toContainText('No available workflow results');
  await previous.click();
  await expect(list).toContainText('Weekly port activity');
  expect(offsets).toEqual([0,7,12,7,0]);
  await page.screenshot({path:info.outputPath('workflow-browser.png')});
  await page.route('**/api/world-memory/handoff', async route => {
    const request = route.request().postDataJSON();
    expect(request.records).toEqual([{objectId:'synthetic-output-0',expectedRevision:1}]);
    await route.fulfill({status: 403, json:{error:'Access withdrawn'}});
  });
  await list.getByRole('button',{name:'Inspect output'}).click();
  await expect(list.getByRole('alert')).toBeVisible();
  await expect(list).not.toContainText('Weekly port activity');
  await expect(next).toBeEnabled();
});
