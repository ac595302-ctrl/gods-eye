import { expect, test, type Locator, type Page } from '@playwright/test';

// Filed facts from SEC filings (F-407 B3) on the isolated fixture server. The server reads SYNTHETIC company facts from
// tests/fixtures/sec (Synthetic Corp, CIK 0000000001) instead of SEC EDGAR, so nothing here reaches the network or runs
// a model. The Equity model template reads a filer by ticker, maps the facts table by itself (period interval and
// months included), sets up the dataset, its report and its health alert; the report charts years and quarters apart
// from the restated figures; the dataset says where it comes from and a check with no new filing makes no version. An
// amended 10-Q uploaded as a new version raises one restatement alert (F-407 B3b) that lists both changed figures.
const FACTS = 'Filed facts · Synthetic Corp (synthetic)';
const RESTATED = `A filed figure is restated · ${FACTS}`;

async function withdrawOwn(page: Page) {
  const { datasets } = await (await page.request.get('/api/datasets')).json() as { datasets: Array<{ id: string; name: string; status: string }> };
  for (const item of datasets.filter(entry => entry.name === FACTS && entry.status !== 'withdrawn')) {
    const response = await page.request.delete(`/api/datasets/${item.id}`);
    expect(response.ok(), await response.text()).toBeTruthy();
  }
}
test.afterEach(async ({ page }) => {
  // The template's alert rules on this dataset go with it.
  const snapshot = await page.request.get('/api/alerts').then(response => response.json()).catch(() => null) as { datasetRules?: Array<{ id: string; name: string }> } | null;
  for (const rule of snapshot?.datasetRules?.filter(item => item.name.endsWith(`· ${FACTS}`)) ?? []) await page.request.delete(`/api/alerts/dataset-rules/${rule.id}`).catch(() => undefined);
  await withdrawOwn(page);
});

const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(600); await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: false }); };
const chosenText = (select: Locator) => select.locator('option:checked');

test('the Equity model template reads a filer’s SEC facts by ticker, charts years and quarters apart, and a check with no new filing makes no version', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/analytics');
  await withdrawOwn(page);
  await page.getByRole('navigation', { name: 'Analytics workspace' }).getByRole('button', { name: 'Live data' }).click();
  const live = page.getByRole('main', { name: 'Live data' });
  await live.getByRole('button', { name: 'Start from a template' }).or(live.getByRole('button', { name: 'Templates' })).click();
  await live.getByRole('button', { name: 'Use the Equity model facts template' }).click();

  const facts = live.getByRole('article', { name: /Filed facts/ });
  // Only the table fed by filings offers them; the optional tables keep the ordinary choices.
  await expect(live.getByRole('button', { name: /^Read SEC filings/ })).toHaveCount(1);
  await facts.getByRole('button', { name: /^Read SEC filings/ }).click();
  const company = facts.getByLabel('Ticker or CIK');
  await expect(facts.getByRole('button', { name: 'Read filings' })).toBeDisabled();
  await expect(facts.getByText(/From SEC EDGAR company facts \(public\)\./)).toBeVisible();
  await shot(page, info, '01-filings-choice');

  // A ticker SEC does not list is refused with what to do instead; nothing is staged.
  await company.fill('ZZZZ');
  await facts.getByRole('button', { name: 'Read filings' }).click();
  await expect(facts.getByRole('alert')).toHaveText('SEC EDGAR lists no registrant with the ticker ZZZZ. Funds, indexes and non-US listings usually have none; a CIK works too.', { timeout: 20_000 });
  await shot(page, info, '02-filings-unknown-ticker');

  // Writing another ticker clears the refusal; a lower-case ticker is read as written in capitals.
  await company.fill('synth');
  await expect(facts.getByRole('alert')).toHaveCount(0);
  await facts.getByRole('button', { name: 'Read filings' }).click();
  await expect(facts.getByText('sec-company-facts-0000000001.csv · 14 rows · 16 columns')).toBeVisible({ timeout: 20_000 });
  await expect(facts.getByText('Each row is identified by Concept + Unit + Period + Accession number.')).toBeVisible();
  await expect(chosenText(facts.getByLabel('Column for Period', { exact: true }))).toHaveText('interval');
  await expect(chosenText(facts.getByLabel('Column for Months'))).toHaveText('months');
  await expect(chosenText(facts.getByLabel('Column for Filed'))).toHaveText('filed');
  await expect(facts.getByLabel('Dataset name')).toHaveValue(FACTS);
  const form = live.getByRole('complementary', { name: 'What it sets up' });
  await expect(form.getByText('Revenue as filed', { exact: true })).toBeVisible();
  await shot(page, info, '03-filings-mapped');

  const bar = live.locator('.live-data-template-bar');
  await bar.getByRole('button', { name: /^Set up 1 dataset/ }).click();
  await expect(live.getByRole('heading', { name: 'Equity model facts is set up' })).toBeVisible({ timeout: 30_000 });
  await expect(live.getByText(`Dataset “${FACTS}” created`)).toBeVisible();
  await expect(live.getByText('Report “Equity model facts” saved')).toBeVisible();
  await expect(live.getByText('2 alerts added')).toBeVisible();

  // The report charts twelve-month and three-month periods apart. FY2024 was restated (905, then 900): the year chart
  // shows the latest filing's figure; the 6-month and 9-month year-to-date figures are in neither chart.
  const byYear = page.getByRole('figure', { name: 'Revenue by year' });
  const byQuarter = page.getByRole('figure', { name: 'Revenue by quarter' });
  await expect(byYear).toBeVisible({ timeout: 30_000 });
  await expect(byYear.locator('figcaption')).toHaveText('3 of 14 rows match the filter · 4 outside Months 11 to 13 left out', { timeout: 20_000 });
  await expect(byQuarter.locator('figcaption')).toHaveText('2 of 14 rows match the filter · 5 outside Months 2 to 4 left out');
  await expect(page.getByRole('figure', { name: 'Net income by year' })).toBeVisible();
  await byYear.scrollIntoViewIfNeeded();
  await shot(page, info, '04-filings-report-charts');
  await byYear.getByRole('button', { name: 'Show values' }).click();
  await expect(byYear.getByRole('table')).toContainText('900');
  await expect(byYear.getByRole('table')).not.toContainText('905');
  await byYear.getByRole('button', { name: 'Hide values' }).click();
  await byQuarter.getByRole('button', { name: 'Show values' }).click();
  await expect(byQuarter.getByRole('table')).toContainText('270');
  await expect(byQuarter.getByRole('table')).not.toContainText('780');
  await byQuarter.getByRole('button', { name: 'Hide values' }).click();
  const latest = page.getByRole('figure', { name: 'Most recently filed figures' });
  await expect(latest.locator('tbody tr').first()).toContainText('0000000001-26-000030');
  // All seven columns fit; the rows below the table's height fade out at the bottom until the table is scrolled down.
  const box = latest.locator('.research-dataset-table');
  await expect(box).toHaveAttribute('data-fade-bottom', 'true');
  await expect(box).not.toHaveAttribute('data-fade-right', /.*/);
  await latest.scrollIntoViewIfNeeded();
  await shot(page, info, '05-filings-report-latest');
  await latest.locator('.research-dataset-table-scroll').evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(box).not.toHaveAttribute('data-fade-bottom', /.*/);

  // The dataset says where it comes from and which filing it read last; a check with no new filing changes nothing.
  // The saved report's Memory copy is sent 1.2 s after the save; a reload before then leaves it for explicit recovery.
  await page.waitForTimeout(2_500);
  await page.goto('/dashboard/analytics');
  await page.getByRole('navigation', { name: 'Analytics workspace' }).getByRole('button', { name: 'Live data' }).click();
  await live.getByRole('button', { name: `Open ${FACTS}` }).click();
  await expect(live.getByRole('heading', { name: FACTS, level: 2 })).toBeVisible();
  await live.getByRole('navigation', { name: `${FACTS} sections` }).getByRole('button', { name: 'Settings' }).click();
  await expect(live.getByText('SEC filings of Synthetic Corp (synthetic) (CIK 0000000001), SEC EDGAR company facts. Newest filing read: 0000000001-26-000030, filed 2026-10-30.')).toBeVisible({ timeout: 15_000 });
  await expect(chosenText(live.getByLabel('Check', { exact: true }))).toHaveText('Twice a day');
  await live.getByRole('button', { name: 'Check now' }).click();
  await expect(live.getByText('Checked: nothing changed.')).toBeVisible({ timeout: 20_000 });
  await shot(page, info, '06-filings-settings');

  // The schedule can be slowed; the source stays the same filer.
  await live.getByLabel('Check', { exact: true }).selectOption({ label: 'Every day' });
  await live.getByRole('button', { name: 'Save settings' }).click();
  await expect.poll(async () => {
    const { datasets } = await (await page.request.get('/api/datasets')).json() as { datasets: Array<{ id: string; name: string; status: string }> };
    const found = datasets.find(item => item.name === FACTS && item.status !== 'withdrawn');
    if (!found) return null;
    const { dataset } = await (await page.request.get(`/api/datasets/${found.id}`)).json() as { dataset: { source: { kind: string; cik?: string; everyMinutes?: number }; latestRevision: number } };
    return [dataset.source.kind, dataset.source.cik, dataset.source.everyMinutes, dataset.latestRevision];
  }, { timeout: 10_000 }).toEqual(['filings', '0000000001', 1440, 1]);

  // An amended 10-Q (the version 1 file with the quarter and the nine months filed again, 2 million higher) uploaded as a
  // new version: one alert for that filing, with both figures and the values they replace.
  const { datasets } = await (await page.request.get('/api/datasets')).json() as { datasets: Array<{ id: string; name: string; status: string }> };
  const id = datasets.find(item => item.name === FACTS && item.status !== 'withdrawn')!.id;
  const [head, ...lines] = (await (await page.request.get(`/api/datasets/${id}/revisions/1/original`)).text()).trim().split('\n');
  const at = (name: string) => head.split(',').indexOf(name);
  const amended = lines.map(line => line.split(',')).filter(cells => cells[at('concept')] === 'Revenues' && cells[at('accn')] === '0000000001-26-000030').map(cells => {
    const next = [...cells];
    next[at('value')] = String(Number(cells[at('value')]) + 2_000_000); next[at('form')] = '10-Q/A'; next[at('filed')] = '2026-11-20'; next[at('accn')] = '0000000001-26-000040';
    return next.join(',');
  });
  expect(amended).toHaveLength(2);
  const chooser = page.waitForEvent('filechooser');
  await live.getByRole('button', { name: 'Upload a new version' }).click();
  await (await chooser).setFiles({ name: 'sec-company-facts-0000000001.csv', mimeType: 'text/csv', buffer: Buffer.from([head, ...lines, ...amended].join('\n') + '\n') });
  await expect.poll(async () => (await (await page.request.get(`/api/datasets/${id}`)).json() as { dataset: { acceptedRevision: number } }).dataset.acceptedRevision, { timeout: 20_000 }).toBe(2);

  await page.goto('/dashboard/alerts');
  const alerts = page.locator('.alerts-host');
  await alerts.getByRole('navigation', { name: 'Alerts sections' }).getByRole('button', { name: /^Inbox/ }).click();
  const title = `${FACTS}: 2 figures reported again with a different value in Accession number 0000000001-26-000040`;
  // The inbox lists it under Interrupt (the overview beside it shows it again under Open interrupts).
  const row = alerts.getByLabel('Interrupt', { exact: true }).getByRole('button', { name: new RegExp(title.replace(/[()]/g, '\\$&')) });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText(`Interrupt · Data`);
  await expect(row).toContainText(`2 rows · Data rule · ${RESTATED}`);
  await row.click();
  const detail = alerts.getByRole('article', { name: title });
  const changed = detail.getByRole('region', { name: 'Rows' });
  // Each figure: what it is and both values, then the two filings under them.
  const figures = changed.locator('li');
  await expect(figures).toHaveCount(2);
  await expect(figures.nth(0).locator(':scope > span')).toHaveText('Revenues · USD · 2026-01-01/2026-09-30: 782,000,000, was 780,000,000 (+0.26 %)');
  await expect(figures.nth(0).locator('small')).toHaveText('0000000001-26-000040 on 2026-11-20, after 0000000001-26-000030 on 2026-10-30');
  await expect(figures.nth(1).locator(':scope > span')).toHaveText('Revenues · USD · 2026-07-01/2026-09-30: 272,000,000, was 270,000,000 (+0.74 %)');
  await expect(changed.getByText('The figures in Accession number 0000000001-26-000040 that differ from the report before, each with both values (version 2 of the dataset).')).toBeVisible();
  await shot(page, info, '07-restatement-alert');

  // The rule the template added reads as a sentence; its check finds the amendment and the restated year of the 10-K.
  await alerts.getByRole('navigation', { name: 'Alerts sections' }).getByRole('button', { name: /^Rules/ }).click();
  await alerts.getByRole('region', { name: 'Your rules' }).getByRole('button', { name: new RegExp('^' + RESTATED.replace(/[()]/g, '\\$&')) }).click();
  const editor = alerts.getByRole('region', { name: `${RESTATED} settings` });
  await expect(editor.getByRole('radio', { name: 'A figure is reported again with a different value' })).toBeChecked();
  await expect(chosenText(editor.getByRole('combobox', { name: /^Figure/ }))).toHaveText('Value');
  await expect(chosenText(editor.getByRole('combobox', { name: /^Reported in/ }))).toHaveText('Accession number');
  await expect(chosenText(editor.getByRole('combobox', { name: /^Newest by/ }))).toHaveText('Filed');
  await expect(editor.getByRole('spinbutton', { name: /^By more than/ })).toHaveValue('0');
  await expect(editor.getByText('When “Value” for a Concept and Unit and Period changes from one “Accession number” to the next, in order of “Filed”.', { exact: false })).toBeVisible();
  await editor.getByRole('button', { name: 'Check the data' }).click();
  const answer = editor.getByRole('status').filter({ hasText: 'differ from the report before' });
  await expect(answer).toContainText('3 figures in version 2 differ from the report before; one alert per Accession number, so 2 alerts.', { timeout: 15_000 });
  await expect(answer).toContainText('Figures with a “Filed” date in the 365 days up to 2026-11-20, the latest date in the data.');
  const restatedYear = answer.locator('li').filter({ hasText: '2024-01-01/2024-12-31' });
  await expect(restatedYear.locator(':scope > span')).toHaveText('Revenues · USD · 2024-01-01/2024-12-31: 900,000,000, was 905,000,000 (−0.55 %)');
  await expect(restatedYear.locator('small')).toHaveText('0000000001-26-000010 on 2026-02-20, after 0000000001-25-000010 on 2025-02-21');
  await shot(page, info, '08-restatement-rule-checked');
  await page.setViewportSize({ width: 760, height: 900 });
  await editor.getByRole('radio', { name: 'A figure is reported again with a different value' }).scrollIntoViewIfNeeded();
  await shot(page, info, '09-restatement-rule-narrow');
  expect(errors).toEqual([]);
});
