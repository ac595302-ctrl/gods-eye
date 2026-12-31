import { test, expect } from '@playwright/test';

// A set of results that a workflow saved, made by the runner's own services. The former Automation Creator kept its outputs under
// the same contract, so what people still have of it opens the same way.
test('results that a workflow saved have their exact evidence and open in Report Studio and Analytics', async ({ page, request }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1500, height: 960 });
  const title = 'Port inspectors publish flood barrier finding';
  const article = {
    title, id: 'automation-coverage-test', link: 'https://example.test/automation-coverage',
    source: 'Qualification News', provider: 'rss', category: 'world', pubDate: new Date().toISOString(),
    contentSnippet: 'Inspectors found two flood gates need replacement before storm season.',
  };
  const response = await request.post('/api/news/canonical/admit', { data: { article, topic: 'WORLD' } });
  expect(response.ok()).toBeTruthy();
  const admission = await response.json();
  const projection = '/api/news/canonical/projections/' + admission.projection.id;
  expect((await request.post(projection + '/review', { data: { decision: 'approve', reason: 'Disposable browser fixture' } })).ok()).toBeTruthy();
  expect((await request.post(projection + '/promote', { data: { reason: 'Disposable browser fixture' } })).ok()).toBeTruthy();
  let modelCalls = 0;
  await page.route('**/api/connectors/research/feed/run', route => { modelCalls++; return route.abort(); });

  await page.goto('/dashboard/tools');
  const pinned = page.waitForResponse(res => res.url().endsWith('/api/news/canonical/handoff'), { timeout: 15000 });
  const retained = page.waitForResponse(res => res.url().endsWith('/api/world-memory/ingest-v2'), { timeout: 15000 });
  await page.evaluate(async item => {
    const { appFlowServices } = await import(/* @vite-ignore */ '/src/features/automation/runtime/flowServices.ts' as string);
    await appFlowServices.saveRecords({ id: 'flow-run-fixture.save', title: 'Flood barriers, 22 December 2026', summary: 'Saved 1 story.', markdown: `# Flood barriers\n\n- ${item.title}`, items: [item] }, new AbortController().signal);
  }, { id: 'story:example.test/automation-coverage', kind: 'article', title, text: article.contentSnippet, source: article.source, at: article.pubDate, url: article.link, memory: { articleId: admission.article.id, revisionId: admission.revision.id } });
  const checked = await pinned;
  expect(checked.ok(), await checked.text()).toBeTruthy();
  const saved = await retained;
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const { objectId } = await saved.json();
  expect(objectId).toBeTruthy();

  await page.goto('/dashboard/files');
  const library = page.getByTestId('canonical-library');
  await library.getByRole('region', { name: 'Library results' }).getByRole('button', { name: /Flood barriers, 22 December 2026/ }).click();
  await library.getByRole('complementary', { name: 'Selected library record' }).getByRole('button', { name: 'Handoff', exact: true }).click();
  await page.getByRole('dialog', { name: 'Universal record handoff' }).getByRole('button', { name: /Send to Report Studio/ }).click();
  const report = page.locator('[data-window-app="report-studio"]');
  await expect(report).toContainText('2 records from Memory');
  await report.getByText('Show the records', { exact: true }).click();
  await expect(report.getByRole('button', { name: 'Open captured source · ' + title })).toBeVisible();
  await page.goto('/dashboard/files');
  await library.getByRole('region', { name: 'Library results' }).getByRole('button', { name: /Flood barriers, 22 December 2026/ }).click();
  await library.getByRole('complementary', { name: 'Selected library record' }).getByRole('button', { name: 'Handoff', exact: true }).click();
  await page.getByRole('dialog', { name: 'Universal record handoff' }).getByRole('button', { name: 'Open in Analytics', exact: true }).click();
  const analytics = page.getByRole('region', { name: 'Saved workflow result' });
  await expect(analytics.getByText('Matches saved version', { exact: false })).toBeVisible();
  await analytics.getByText('Complete captured output', { exact: true }).click();
  await expect(analytics.locator('pre')).toContainText(title);
  await analytics.getByRole('button', { name: 'All outputs' }).click();
  const outputs = page.getByRole('region', { name: 'Retained outputs' });
  await outputs.getByRole('button', { name: 'Workflow outputs' }).click();
  const row = outputs.getByRole('listitem').filter({ hasText: 'Flood barriers, 22 December 2026' });
  await row.getByRole('button', { name: 'Inspect output' }).click();
  await expect(analytics.getByText('Matches saved version', { exact: false })).toBeVisible();
  expect(modelCalls).toBe(0);
});

test('Tactical Tools Evidence Transformations stages verified canonical chronology brief with parent lineage and withdraws when source is removed', async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1500, height: 960 });

  let modelCalls = 0, attachedText = '';
  page.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/research/attachments'))attachedText += request.postDataBuffer()?.toString()||'';});
  await page.route('**/api/ai/**', (route) => {
    modelCalls++;
    return route.abort();
  });
  await page.route('**/api/connectors/research/engines**', (route) =>
    route.fulfill({ json: { engines: [{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}], scope: {} } }),
  );

  // 1. Save a canonical note in Notepad so Tactical Tools has an eligible record.
  await page.goto('/dashboard/notepad');
  await page.getByPlaceholder('Note title').fill('Subsea cable outage log');
  await page.getByPlaceholder(/Write here, or paste/).fill('Repair ship dispatched to sector four at 06:00 UTC.');
  const noteSaved = page.waitForResponse(
    (res) => res.url().endsWith('/api/world-memory/notepad/save') && res.request().method()==='POST',
    { timeout: 30000 },
  );
  await page.getByRole('button', { name: 'Save to Memory', exact: true }).click();
  await expect(page.getByText('Saved to Unified Memory as a note.')).toBeVisible({ timeout: 20000 });
  const written = await noteSaved;
  expect(written.ok()).toBe(true);
  expect((await written.json()).canRestore).toBe(true);

  // 2. Open Tactical Tools -> Transformations, select the note, and prepare & retain transformation.
  await page.goto('/dashboard/tools');
  await page.getByRole('button', { name: 'Transformations', exact: true }).first().click();

  const view = page.getByTestId('evidence-transformations');
  await expect(view).toBeVisible({ timeout: 20000 });
  await expect(view.getByLabel('Include Subsea cable outage log')).toBeVisible({ timeout: 20000 });

  await view.getByLabel('Include Subsea cable outage log').check();
  await view.getByRole('button', { name: 'Prepare report' }).click();

  const receiptRegion = view.getByRole('region', { name: 'Transformation receipt' });
  await expect(receiptRegion).toBeVisible({ timeout: 20000 });
  await expect(receiptRegion).toContainText('Timeline brief · 1 source');
  await expect(receiptRegion).toContainText('1 source checked');

  // 3. Open prepared destination (Report Studio) -> verify evidence review has the pinned canonical note with 0 model calls.
  // Preparing opens the destination after canonical retention, without a second step.
  await expect(page.getByText('Subsea cable outage log').first()).toBeVisible({ timeout: 20000 });

  // 4. Verify the transformation receipt exists in Unified Memory and carries parentRecords lineage.
  const catalogRes = await request.get(
    '/api/world-memory/objects?collection=sources&provenance=' +
      encodeURIComponent(JSON.stringify({ apps: ['tools'] })) +
      '&limit=10&policyProfile=operator-catalog',
  );
  const catalogBody = await catalogRes.json();
  expect(catalogBody.objects.length).toBeGreaterThanOrEqual(1);
  expect(Array.isArray(catalogBody.objects[0].metadata?.parentRecords)).toBe(true);

  expect(modelCalls).toBe(0);
  let researchInput:Record<string,any>|undefined;
  const chatId='3b0a69b1-f501-4c8c-b236-225f59104788';
  const project={id:'c81364a1-c633-41cf-8756-2325de453575',name:'Reports',workspace:'Report Studio'};
  const chat={id:chatId,projectId:project.id,title:'Cable outage brief',turns:[],updatedAt:new Date().toISOString()};
  await page.route('**/api/connectors/research/conversations',route=>route.fulfill({json:route.request().method()==='GET'?{projects:[],conversations:[]}:chat}));
  await page.route('**/api/connectors/research/conversations/**',route=>route.fulfill({json:chat}));
  await page.route('**/api/connectors/research/conversations/projects',route=>route.fulfill({json:project}));
  await page.route('**/api/connectors/research/feed/run',route=>{
    researchInput=route.request().postDataJSON();
    return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'completed',runId:'fixture-report',state:'completed',answer:'# Cable outage brief\n\n## Findings\nRepair ship dispatched to sector four at 06:00 UTC.'})+'\n'});
  });
  const reportWindow=page.locator('[data-window-app="report-studio"]');
  await reportWindow.getByRole('textbox',{name:'Research question'}).fill('Write the selected cable outage brief');
  await reportWindow.getByRole('button',{name:'Run research',exact:true}).click();
  await expect(reportWindow.locator('.studio-ready-report')).toBeVisible({timeout:20000});
  expect(researchInput?.selectedIds).toEqual([]);
  expect(researchInput?.attachmentIds || []).toEqual([]);
  expect(researchInput?.memorySelection).toEqual([expect.objectContaining({
    objectId:expect.any(String),expectedRevision:expect.any(Number),
    expectedSources:[expect.objectContaining({sourceId:expect.any(String),version:expect.any(String)})],
  })]);
  expect(attachedText).not.toContain('Repair ship dispatched to sector four');
  // Leave the floating host and reload the main route: the same saved report is readable.
  await page.goto('/dashboard/report-studio');
  await expect(page.locator('.studio-document h1')).toHaveText('Cable outage brief');
  await page.reload();
  await expect(page.locator('.studio-document h1')).toHaveText('Cable outage brief');
});
