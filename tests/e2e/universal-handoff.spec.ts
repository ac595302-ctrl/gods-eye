import { test, expect } from '@playwright/test';

test('Unified Files multi-select universal handoff verifies grants across mixed record types, reconciles canonical IDs in Intel Search, and preserves return trail', async ({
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

  // 1. Save one note in Notepad.
  await page.goto('/dashboard/notepad');
  await page.getByPlaceholder('Note title').fill('Harbor crane log');
  await page.getByPlaceholder(/Write here, or paste/).fill('Crane four remained operational during high tide inspection.');
  const noteSaved = page.waitForResponse(
    (res) => res.url().endsWith('/api/world-memory/notepad/save') && res.request().method()==='POST',
    { timeout: 30000 },
  );
  await page.getByRole('button', { name: 'Save to Memory', exact: true }).click();
  await expect(page.getByText('Saved to Unified Memory as a note.')).toBeVisible({ timeout: 20000 });
  const written = await noteSaved;
  expect(written.ok()).toBe(true);
  expect((await written.json()).canRestore).toBe(true);

  // 2. Admit one Analytics CSV source and capture a calculation receipt so we have two distinct canonical record types.
  const srcRes = await request.post('/api/analytics/sources', {
    data: { name: 'berth-tonnage.csv', text: 'Berth,Tons\nAlpha,120\nBeta,80' },
  });
  const { source: createdSrc } = await srcRes.json();
  await expect
    .poll(async () => (await (await request.get(`/api/analytics/sources/${createdSrc.id}`)).json()).source?.unitCount)
    .toBe(2);
  const srcDetail = await (await request.get(`/api/analytics/sources/${createdSrc.id}`)).json();
  const rev = srcDetail.source.sourceRevision;
  await request.post(`/api/analytics/sources/${createdSrc.id}/map`, {
    data: { sourceRevision: rev, column: 0, entityType: 'location' },
  });
  const mapped = await (await request.get(`/api/analytics/sources/${createdSrc.id}`)).json();
  await request.post(`/api/analytics/sources/${createdSrc.id}/review`, {
    data: {
      sourceRevision: rev,
      proposalRevision: mapped.source.proposalRevision,
      decisions: mapped.candidates.map((c: any) => ({ id: c.id, decision: 'accepted' })),
    },
  });
  const preview = await (await request.get(`/api/analytics/sources/${createdSrc.id}/preview`)).json();
  await request.post(`/api/analytics/sources/${createdSrc.id}/admit`, {
    data: {
      sourceRevision: rev,
      proposalRevision: preview.source.proposalRevision,
      expectedGraphRevision: preview.expectedGraphRevision,
    },
  });
  const calcRes = await request.post(`/api/analytics/sources/${createdSrc.id}/calculate`, {
    data: { sourceRevision: rev, column: 1, operation: 'sum', scope: 'all', excludeInvalid: true },
  });
  const { calculation } = await calcRes.json();
  await request.post(`/api/analytics/sources/${createdSrc.id}/calculations/${calculation.id}/output`, {
    data: { chart: false },
  });

  // 3. Open Unified Files, enter multi-select mode, select both mixed-type records, and Send to Intel Search.
  await page.goto('/dashboard/files');
  const library = page.getByTestId('canonical-library');
  const results = library.getByRole('region', { name: 'Library results' });
  await expect(library).toBeVisible({ timeout: 30000 });
  await expect(results.getByRole('button', { name: /Harbor crane log/ })).toBeVisible({ timeout: 20000 });
  await expect(results.getByRole('button', { name: /Calculation · berth-tonnage\.csv/ })).toBeVisible({ timeout: 20000 });

  await library.getByRole('button', { name: 'Select', exact: true }).click();
  await library.getByLabel('Select Harbor crane log').check();
  await library.getByLabel('Select Calculation · berth-tonnage.csv').check();

  const batchBar = library.getByRole('region', { name: 'Selected library records' });
  await expect(batchBar).toContainText('2 selected');
  await batchBar.getByRole('button', { name: /Handoff selected \(2\)/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Universal record handoff' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /Send to Intel Search/ }).click();

  // 4. Verify Intel Search opens with verified canonical handoff notice, return trail, and unsent draft (0 model calls).
  await expect(page.getByText(/2 records are attached to your next question/)).toBeVisible({ timeout: 20000 });
  const trail = page.locator('.evidence-navigation-bar').first();
  await expect(trail).toContainText('2 records from Memory');

  await trail.getByText('Show the records').click();
  await expect(trail).toContainText('Harbor crane log');
  await expect(trail).toContainText('Calculation · berth-tonnage.csv');

  // 5. Verify unplaced World Map refusal via single-record Handoff menu in Unified Files.
  await page.goto('/dashboard/files');
  await expect(results.getByRole('button', { name: /Harbor crane log/ })).toBeVisible({ timeout: 20000 });
  await results.getByRole('button', { name: /Harbor crane log/ }).click();
  await library
    .getByRole('complementary', { name: 'Selected library record' })
    .getByRole('button', { name: 'Handoff', exact: true })
    .click();
  const singleDialog = page.getByRole('dialog', { name: 'Universal record handoff' });
  await singleDialog.getByRole('button', { name: /Open in World Map/ }).click();
  await expect(singleDialog.getByRole('alert')).toContainText('World Map never guesses locations');

  expect(modelCalls).toBe(0);
});
