import { expect, test, type Locator, type Page } from '@playwright/test';

// Live data templates (F-407 Phase B) on the isolated fixture server, with SYNTHETIC files: the gallery, a blank workbook,
// a file laid out like the public PortWatch daily ports table matched to the port template (with the operator changing a
// match), "Set up" making the dataset, the first report and the alerts, then the disruption brief reusing that dataset
// with a company exposure file and its Neural Map suggestion previewed. Nothing here runs a model.
const day = (n: number) => new Date(Date.UTC(2026, 9, 1) + n * 86_400_000).toISOString().slice(0, 10);
const portwatch = () => {
  const lines = ['date,portid,portname,country,n_container,n_tanker,n_dry_bulk,n_total,import,export,ObjectId'];
  let id = 0;
  for (let n = 0; n < 35; n++) {
    // Synthetic: harbour A 40 calls a day, 20 on the last day (−50 % against its 28-day average); harbour B 50, then 55.
    const a = n === 34 ? 20 : 40, b = n === 34 ? 55 : 50;
    lines.push(`${day(n)},port9001,Example Harbour A,Testland,${a / 2},${a / 4},${a / 4},${a},1000,900,${++id}`);
    lines.push(`${day(n)},port9002,Example Harbour B,Testland,${b / 2},${b / 5},${(b * 3) / 10},${b},2000,1500,${++id}`);
  }
  return { name: 'ports-daily.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n') + '\n') };
};
const exposure = { name: 'exposure.csv', mimeType: 'text/csv', buffer: Buffer.from(['Company,Ticker,LOCODE,Share (%),Evidence,As of',
  'Synthetic Freight Corp,SYNF,NLRTM,18,Annual report 2025 page 12 (synthetic),2026-06-30',
  'Example Goods Ltd,EXGL,SGSIN,9,Investor day slides (synthetic),2026-05-15'].join('\n') + '\n') };

const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(600); await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: false }); };
const chosenText = (select: Locator) => select.locator('option:checked');

test('a template sets up a live dataset from a PortWatch-style file, with its report and alerts, and a second template reuses it', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/analytics');
  await page.getByRole('navigation', { name: 'Analytics workspace' }).getByRole('button', { name: 'Live data' }).click();
  const live = page.getByRole('main', { name: 'Live data' });
  // The fixture server is shared: another spec may have left datasets, and then the list (with its Templates button) shows.
  await live.getByRole('button', { name: 'Start from a template' }).or(live.getByRole('button', { name: 'Templates' })).click();

  const gallery = live.getByRole('list', { name: 'Templates' });
  // Count the cards themselves: each card's preview lists its report sections too.
  await expect(gallery.locator(':scope > li')).toHaveCount(4);
  // Each card shows what the template makes: its first report and the sections in it, drawn from the template only.
  const port = gallery.getByRole('figure', { name: 'What Port activity monitor makes' });
  await expect(port.getByText('Port calls over time')).toBeVisible();
  await expect(port.getByLabel('Line chart').first()).toBeVisible();
  await expect(gallery.getByRole('heading', { name: 'Port activity monitor' })).toBeVisible();
  await expect(gallery.getByRole('heading', { name: 'Retail parking-lot counts' })).toBeVisible();
  // The card names the columns the maps read instead of promising a layer every file cannot give.
  await expect(gallery.getByText('Neural Map nodes from Port code · World Map points from a latitude and a longitude, or from Port locations by port code')).toBeVisible();
  await shot(page, info, '01-template-gallery');

  await live.getByRole('button', { name: 'Use the Port activity monitor template' }).click();
  const calls = live.getByRole('article', { name: /Daily port calls/ });
  const transits = live.getByRole('article', { name: /Chokepoint transits/ });
  await expect(calls.getByText('Needed', { exact: true })).toBeVisible();
  await expect(transits.getByRole('button', { name: 'Add this table' })).toBeVisible();
  const form = live.getByRole('complementary', { name: 'What it sets up' });
  const bar = live.locator('.live-data-template-bar');
  await expect(bar.getByRole('button', { name: /^Set up/ })).toBeDisabled();
  await expect(bar.getByText('Choose a file or a dataset for each table you use.')).toBeVisible();
  // Before any file is matched, the report sections are listed without a "left out" note on each.
  await expect(form.getByText('Each section is written when the columns it reads are matched.')).toBeVisible();
  await expect(form.getByText(/left out/)).toHaveCount(0);
  // A browser window cannot watch a file; it says so on the choice instead of offering a dead button.
  await expect(calls.getByRole('button', { name: /Watch a file/ })).toBeDisabled();
  await shot(page, info, '02-template-setup');

  // The blank workbook downloads in the browser, named after the template and table.
  const [download] = await Promise.all([page.waitForEvent('download'), calls.getByRole('button', { name: /Download a blank workbook/ }).click()]);
  expect(download.suggestedFilename()).toBe('Port activity monitor - Daily port calls (blank).xlsx');

  await calls.locator('input[type=file]').first().setInputFiles(portwatch());
  await expect(calls.getByText('ports-daily.csv · 70 rows · 11 columns')).toBeVisible({ timeout: 20_000 });
  await expect(chosenText(calls.getByLabel('Column for Port calls'))).toHaveText('n_total');
  await expect(chosenText(calls.getByLabel('Column for Port ID'))).toHaveText('portid');
  await expect(chosenText(calls.getByLabel('Column for Port code'))).toHaveText('Not in this file');
  await expect(calls.getByText('Each row is identified by Port ID + Date.')).toBeVisible();
  await expect(calls.getByText('Also kept as they are: country, ObjectId.')).toBeVisible();
  await expect(calls.getByText('First value: 40').first()).toBeVisible();

  // What Set up makes: the report sections, the alerts that can run, and what the maps still need.
  await expect(form.getByRole('checkbox', { name: /Write the “Port activity brief”/ })).toBeChecked();
  await expect(form.getByText('Chokepoints · left out: its columns or table are not set up')).toBeVisible();
  await expect(form.getByRole('checkbox', { name: /port calls fall 30 % below the 28-day average/ })).toBeChecked();
  await expect(form.getByRole('checkbox', { name: /chokepoint transits fall 30 %/ })).toBeDisabled();
  await expect(form.getByText('Needs the Chokepoint transits table.')).toBeVisible();
  await expect(form.getByText('Needs a Port code column, or a Port locations table that gives it.')).toBeVisible();
  await expect(form.getByText('Needs a latitude and a longitude column, or a Port locations table that gives them.')).toBeVisible();

  // The operator changes a match: without the import column, the Trade estimates section is left out; choosing it again adds it back.
  await calls.getByLabel('Column for Import volume').selectOption({ label: 'Not in this file' });
  await expect(form.getByText('Trade estimates · left out: its columns or table are not set up')).toBeVisible();
  await expect(chosenText(calls.getByLabel('Column for Port calls'))).toHaveText('n_total', { timeout: 2_000 });
  await calls.getByLabel('Column for Import volume').selectOption({ label: 'import' });
  await expect(form.getByText('Trade estimates', { exact: true })).toBeVisible();
  await calls.getByLabel('Dataset name').fill('Daily port calls (synthetic)');
  await shot(page, info, '03-template-mapping');

  await bar.getByRole('button', { name: 'Set up 1 dataset and the report' }).click();
  await expect(live.getByRole('heading', { name: 'Port activity monitor is set up' })).toBeVisible({ timeout: 30_000 });
  await expect(live.getByText('Dataset “Daily port calls (synthetic)” created')).toBeVisible();
  await expect(live.getByText('Report “Port activity brief” saved')).toBeVisible();
  await expect(live.getByText('2 alerts added')).toBeVisible();
  await expect(live.getByText('Neural Map needs a Port code column, or a Port locations table that gives it.')).toBeVisible();

  // Report Studio opened the saved report; its comparison reads the dataset (harbour A fell by half).
  const report = page.locator('.studio-report-reading').first();
  await expect(report.getByRole('heading', { name: 'What changed' })).toBeVisible({ timeout: 30_000 });
  await expect(report.getByText('port9001').first()).toBeVisible({ timeout: 30_000 });
  await shot(page, info, '04-template-report');

  // The alert rules exist for the dataset, sent to no channel.
  const state = await (await page.request.get('/api/alerts')).json() as { datasetRules: Array<{ name: string; sendTo: unknown[] }> };
  const names = state.datasetRules.map(rule => rule.name);
  expect(names).toContain('Port calls fall · Daily port calls (synthetic)');
  expect(names).toContain('Port data needs attention · Daily port calls (synthetic)');
  expect(state.datasetRules.filter(rule => rule.name.endsWith('· Daily port calls (synthetic)')).every(rule => rule.sendTo.length === 0)).toBe(true);
  // The dataset says which template made it.
  const listed = await (await page.request.get('/api/datasets')).json() as { datasets: Array<{ name: string; template?: string }> };
  expect(listed.datasets.find(item => item.name === 'Daily port calls (synthetic)')?.template).toBe('port-activity.v1');

  // ---------- the disruption brief: an exposure file, plus the port dataset just made ----------
  // The saved report's Memory copy is sent 1.2 s after the save; a reload before then leaves it for explicit recovery.
  await page.waitForTimeout(2_500);
  await page.goto('/dashboard/analytics');
  await page.getByRole('navigation', { name: 'Analytics workspace' }).getByRole('button', { name: 'Live data' }).click();
  await live.getByRole('button', { name: 'Templates' }).click();
  await live.getByRole('button', { name: 'Use the Supply-chain disruption brief template' }).click();
  const exposurePart = live.getByRole('article', { name: /Company exposure/ });
  const portsPart = live.getByRole('article', { name: /Daily port calls/ });
  await exposurePart.locator('input[type=file]').first().setInputFiles(exposure);
  await expect(exposurePart.getByText('Each row is identified by Company + Port code.')).toBeVisible({ timeout: 20_000 });
  await portsPart.getByRole('button', { name: /A dataset you have/ }).click();
  await portsPart.getByLabel('Dataset for Daily port calls').selectOption({ label: 'Daily port calls (synthetic) · made from the Port activity monitor template' });
  await expect(portsPart.getByText('The dataset is used as it is: its columns, checks and versions do not change.')).toBeVisible({ timeout: 20_000 });
  await expect(chosenText(portsPart.getByLabel('Column for Port calls'))).toHaveText('Port calls');
  await live.getByRole('complementary', { name: 'What it sets up' }).getByRole('checkbox', { name: /Write the/ }).uncheck();
  await live.getByRole('complementary', { name: 'What it sets up' }).getByRole('checkbox', { name: /an exposed port falls 30 %/ }).uncheck();
  await shot(page, info, '05-brief-setup');
  await live.locator('.live-data-template-bar').getByRole('button', { name: 'Set up 1 dataset' }).click();
  await expect(live.getByRole('heading', { name: 'Supply-chain disruption brief is set up' })).toBeVisible({ timeout: 30_000 });
  await expect(live.getByText('Uses “Daily port calls (synthetic)”')).toBeVisible();
  await shot(page, info, '06-brief-done');

  // Neural Map: the suggestion opens as an unsaved draft in the dataset; the preview reads it before anything is added.
  await live.getByRole('button', { name: 'Preview on Neural Map' }).click();
  await expect(live.getByText('The Supply-chain disruption brief template suggests these columns.', { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(live.getByRole('checkbox', { name: /Company/ }).first()).toBeChecked();
  await live.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(live.locator('.live-data-graph-preview')).toBeVisible({ timeout: 20_000 });
  await shot(page, info, '07-brief-graph-preview');

  // A narrow window: the template gallery stacks its cards.
  await page.setViewportSize({ width: 760, height: 900 });
  await live.getByRole('button', { name: 'All live data' }).click();
  await live.getByRole('button', { name: 'Templates' }).click();
  await expect(gallery.locator(':scope > li')).toHaveCount(4);
  await shot(page, info, '08-gallery-narrow');
  expect(errors).toEqual([]);

  // The fixture server is shared with the other dataset specs: withdraw the datasets this one made and delete its alert rules.
  const cleaned = await page.evaluate(async () => {
    const { datasets } = await (await fetch('/api/datasets')).json() as { datasets: Array<{ id: string; name: string; template?: string; status: string }> };
    const made = datasets.filter(item => item.template && item.status !== 'withdrawn');
    for (const dataset of made) if (!(await fetch(`/api/datasets/${encodeURIComponent(dataset.id)}`, { method: 'DELETE' })).ok) throw Error(`could not withdraw ${dataset.name}`);
    const { datasetRules } = await (await fetch('/api/alerts')).json() as { datasetRules: Array<{ id: string; name: string }> };
    const rules = datasetRules.filter(rule => made.some(dataset => rule.name.endsWith(`· ${dataset.name}`)));
    for (const rule of rules) if (!(await fetch(`/api/alerts/dataset-rules/${encodeURIComponent(rule.id)}`, { method: 'DELETE' })).ok) throw Error(`could not delete ${rule.name}`);
    return { datasets: made.length, rules: rules.length };
  });
  expect(cleaned.datasets).toBe(2);
  expect(cleaned.rules).toBeGreaterThanOrEqual(2);
});
