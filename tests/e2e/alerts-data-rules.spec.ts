import { expect, test, type Page } from '@playwright/test';

// Data rules in Alerts (F-407 A4) on the isolated fixture server, with SYNTHETIC port rows and no model run: a rule is
// written as a sentence about a live dataset, checked against the rows it already holds, saved as a use of the dataset,
// and a new version whose Rotterdam figure falls raises one alert that shows its rows and opens the dataset in Analytics.
const day = (n: number) => new Date(Date.UTC(2026, 10, 20 + n)).toISOString().slice(0, 10);
const nlrtm = [60, 62, 58, 61, 59, 63, 60, 62, 61, 60], sgsin = [90, 91, 89, 92, 90, 88, 91, 90, 89, 90];
const rows = (extra: string[] = []) => ['Port code,Date,Calls', ...nlrtm.map((calls, n) => `NLRTM,${day(n)},${calls}`), ...sgsin.map((calls, n) => `SGSIN,${day(n)},${calls}`), ...extra].join('\n') + '\n';

const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(600); await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: false }); };
const ok = async (response: { ok(): boolean; text(): Promise<string>; json(): Promise<any> }) => { expect(response.ok(), await response.text()).toBeTruthy(); return response.json(); };

// The fixture server is shared with the other specs: each dataset and rule made here is removed when the test ends.
const made: string[] = [];
const ruleName = 'Rotterdam calls fall (synthetic)';
test.afterEach(async ({ request }) => {
  const snapshot = await request.get('/api/alerts').then(response => response.json()).catch(() => null) as { datasetRules?: Array<{ id: string; name: string }> } | null;
  for (const rule of snapshot?.datasetRules?.filter(item => item.name === ruleName) ?? []) await request.delete(`/api/alerts/dataset-rules/${rule.id}`).catch(() => undefined);
  for (const id of made.splice(0)) await request.delete(`/api/datasets/${id}`).catch(() => undefined);
});

test('a data rule is checked, saved as a use of its dataset, and raises one alert with its rows when a figure falls', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/alerts');

  // The dataset, set up through the same routes the Live data screen uses; Date is its time column.
  const staged = await ok(await page.request.post('/api/datasets/originals?name=ports.csv', { headers: { 'Content-Type': 'application/octet-stream' }, data: Buffer.from(rows()) }));
  const preview = await ok(await page.request.post('/api/datasets/preview', { data: { original: staged.original.sha256 } }));
  const columns = (preview.preview.columns as Array<{ id: string; name: string }>).map(column => ({ ...column, confirmed: true, ...(column.name === 'Date' ? { role: 'time' } : column.name === 'Calls' ? { role: 'measure' } : {}) }));
  const created = await ok(await page.request.post('/api/datasets', { data: { name: 'Port calls (synthetic)', original: staged.original.sha256, read: preview.preview.read, columns, key: columns.filter(column => column.name !== 'Calls').map(column => column.id) } }));
  const id = created.dataset.id as string;
  made.push(id);
  await expect.poll(async () => (await ok(await page.request.get(`/api/datasets/${id}`))).dataset.acceptedRevision, { timeout: 20_000 }).toBe(1);

  const window = page.locator('.alerts-host');
  await window.getByRole('navigation', { name: 'Alerts sections' }).getByRole('button', { name: /^Rules/ }).click();
  const dataRules = window.getByRole('region', { name: 'Your rules' });
  await expect(dataRules.getByRole('heading', { name: 'Your rules' })).toBeVisible();
  await window.getByRole('button', { name: /^A number in my data changes/ }).click();
  const editor = window.getByRole('region', { name: 'New data rule' });
  await expect(editor.getByRole('heading', { name: 'New data rule' })).toBeVisible();
  await editor.getByRole('textbox', { name: /^Name/ }).fill(ruleName);
  await editor.getByRole('combobox', { name: /^Dataset/ }).selectOption({ label: 'Port calls (synthetic)' });
  // A change rule on the first number column is offered first; the sentence says exactly what is compared.
  await expect(editor.getByRole('radio', { name: 'A figure falls or rises against its recent average' })).toBeChecked();
  await expect(editor.getByRole('combobox', { name: /^Figure/ })).toHaveValue(columns.find(column => column.name === 'Calls')!.id);
  await editor.getByRole('spinbutton', { name: /^Its average over/ }).fill('7');
  await expect(editor.getByText('When “Calls” for a Port code falls more than 30 % below its 7-day average.', { exact: false })).toBeVisible();

  // The check reads the rows the dataset already holds: nothing in version 1 would have met it.
  await editor.getByRole('button', { name: 'Check the data' }).click();
  await expect(editor.getByRole('status').filter({ hasText: 'No row of version 1 would have met this rule.' })).toBeVisible({ timeout: 15_000 });
  await expect(editor.getByRole('status')).toContainText('too little earlier data to compare');
  await shot(page, info, '01-new-data-rule-checked');
  await editor.getByRole('button', { name: 'Save rule' }).click();
  const saved = window.getByRole('region', { name: `${ruleName} settings` });
  await expect(saved.getByText('Saved. Each new version of the dataset is checked as it arrives', { exact: false })).toBeVisible();
  await expect(dataRules.getByRole('button', { name: new RegExp('^' + ruleName.replace(/[()]/g, '\\$&')) })).toHaveAttribute('aria-current', 'true');

  // A new version: Rotterdam falls to 40 calls on 30 November, a third below its 7-day average.
  await ok(await page.request.post(`/api/datasets/${id}/revisions?name=ports.csv`, { headers: { 'Content-Type': 'application/octet-stream' }, data: Buffer.from(rows([`NLRTM,${day(10)},40`, `SGSIN,${day(10)},91`])) }));
  await window.getByRole('navigation', { name: 'Alerts sections' }).getByRole('button', { name: /^Inbox/ }).click();
  const row = window.getByRole('button', { name: /NLRTM: Calls 34\.3 % below its 7-day average/ });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText('Digest · Data');
  for (const words of ['1 row', 'Data rule', ruleName]) await expect(row).toContainText(words);
  await expect(row).toContainText('When “Calls” for a Port code falls more than 30 % below its 7-day average. Version 2 of Port calls (synthetic): 1 row of NLRTM met it.');
  await row.click();
  const detail = window.getByRole('article', { name: 'NLRTM: Calls 34.3 % below its 7-day average' });
  await expect(detail.getByText('Digest', { exact: true })).toBeVisible();
  await expect(detail.getByText(`Data rule · ${ruleName}`)).toBeVisible();
  await expect(detail.getByText(/score/)).toHaveCount(0);
  const rowsCard = detail.getByRole('region', { name: 'Rows' });
  await expect(rowsCard.getByText(`NLRTM on ${day(10)}: 40, 34.3 % below the 7-day average of 60.86 (7 earlier rows)`)).toBeVisible();
  await expect(detail.getByText('A data rule compares the figures the dataset holds', { exact: false })).toBeVisible();
  await shot(page, info, '02-data-alert-detail');
  await detail.getByRole('region', { name: 'Send or hand off' }).scrollIntoViewIfNeeded();
  await shot(page, info, '03-data-alert-actions');

  // The alert opens its dataset in Analytics, where the rule is listed as a use with the columns it reads.
  await rowsCard.getByRole('button', { name: 'Open Port calls (synthetic) in Analytics' }).click();
  const tabs = page.getByRole('button', { name: /^Used in/ });
  await expect(tabs).toBeVisible({ timeout: 20_000 });
  await tabs.click();
  const use = page.locator('.live-data-use-list li').filter({ hasText: `Alert: ${ruleName}` });
  await expect(use).toBeVisible();
  await expect(use).toContainText('Alerts · follows the latest version · reads Calls, Date, Port code');
  await expect(page.getByRole('button', { name: 'Add an alert' })).toBeVisible();
  await shot(page, info, '04-analytics-used-in');

  // A narrow window keeps the editor readable: fields wrap, no text is cut.
  await page.goto('/dashboard/alerts');
  await page.setViewportSize({ width: 760, height: 900 });
  await window.getByRole('navigation', { name: 'Alerts sections' }).getByRole('button', { name: /^Rules/ }).click();
  await window.getByRole('region', { name: 'Your rules' }).getByRole('button', { name: new RegExp('^' + ruleName.replace(/[()]/g, '\\$&')) }).click();
  await expect(window.getByRole('region', { name: `${ruleName} settings` }).getByRole('button', { name: 'Save changes' })).toBeVisible();
  await shot(page, info, '05-data-rule-narrow');
  expect(errors).toEqual([]);
});
