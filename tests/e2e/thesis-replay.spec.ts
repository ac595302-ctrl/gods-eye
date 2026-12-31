import { test, expect, type Request } from '@playwright/test';
// The thesis replay on the fixed public-data sample: what each dated view knew, what changed and why, numbers computed from
// the data known by each date, later sources hidden, the history kept after a reload, and no model or network spend. Real
// server on the fixture's own data folder. Measures the path: actions to each stage and time to the last view.
const MODEL = /\/api\/(intel|research|ask|codex|reader\/analy|predictions\/run|report-studio\/(draft|generate))/;
test('the sample replay shows each stage as of its date and keeps the history', async ({ page }, info) => {
  test.setTimeout(120000); await page.setViewportSize({ width: 1440, height: 940 });
  const model: string[] = []; page.on('request', (request: Request) => { if (MODEL.test(new URL(request.url()).pathname)) model.push(request.url()); });
  let actions = 0; const act = async (work: () => Promise<unknown>) => { actions++; await work(); };
  const started = Date.now();
  await page.goto('/dashboard/notepad');
  await act(() => page.getByTestId('sidebar-investigations').click());
  const panel = page.getByRole('region', { name: 'Investigation workspace' });
  await act(() => panel.getByRole('button', { name: /Open the sample replay/ }).click());
  await expect(panel.getByText('Latest view')).toBeVisible({ timeout: 20000 });
  await expect(panel.getByText(/EIA confirms the outage is material/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('thesis-panel-glance.png') });
  await act(() => panel.getByRole('button', { name: 'Open the timeline' }).click());
  const files = page.getByTestId('investigation-files'), thesis = files.getByRole('region', { name: 'Thesis' });
  await expect(thesis).toBeVisible({ timeout: 20000 });
  const stops = thesis.getByRole('navigation', { name: 'Views by date' }).getByRole('button');
  await expect(stops).toHaveCount(3);
  const latestAt = Date.now() - started;

  // The latest view: the July 25 note is after it and is called out; the calculation reads values through July 18.
  await expect(thesis.getByText('After this view')).toBeVisible();
  await expect(thesis.getByText(/to \$7\.65\/MMBtu on Jul 18, 2022 \(−17\.6%\)/)).toBeVisible();
  await expect(thesis.getByText(/\$5\.65\/MMBtu on Jul 6, 2022/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('thesis-stage-3.png') });
  await thesis.locator('figure.thesis-series').scrollIntoViewIfNeeded();
  await expect(thesis.locator('figure.thesis-series figcaption')).toContainText('later values are hidden');
  await page.screenshot({ path: info.outputPath('thesis-stage-3-claims-chart.png') });

  // Stage 1: only the June 9 EIA note is known; the operator's update and everything later are hidden.
  await act(() => stops.nth(0).click());
  const stage = thesis.getByRole('article');
  await expect(stage).toHaveAttribute('aria-label', /View as of Jun 9, 2022/);
  await expect(stage.getByText(/1 source known · 4 later hidden/)).toBeVisible();
  await expect(stage.getByText(/\(\+1\.6%\)/)).toBeVisible();
  await expect(stage.getByText('Reported; original not collected')).toBeVisible();
  await expect(files.getByText(/Showing the 1 item public by this view's date\. 4 later items are hidden\./)).toBeVisible();
  await expect(files.getByRole('button', { name: /Operator update on the June 8 incident/ })).toHaveCount(0);
  await expect(stage.getByText(/17%/)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('thesis-stage-1.png') });

  // Stage 2: the operator's longer estimate, what changed and why; the June 14 price drop is not yet known.
  await act(() => stops.nth(1).click());
  await expect(stage.getByText(/2 sources known · 3 later hidden/)).toBeVisible();
  const changes = stage.getByRole('region', { name: /What changed since Jun 9, 2022/ });
  await expect(changes.getByText(/moved the restart from at least three weeks to about 90 days/)).toBeVisible();
  await expect(changes.getByText('Now from the original source.')).toBeVisible();
  await expect(changes.getByText('What caused the fire?')).toBeVisible();
  await expect(stage.getByText(/to \$9\.00\/MMBtu on Jun 13, 2022 \(−3\.0%\)/)).toBeVisible();
  await expect(stage.getByText(/\$7\.68/)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('thesis-stage-2.png') });

  // A source number opens that source. The brief copies the stage as Markdown.
  await expect(stage.getByRole('button', { name: /^Source 2: Operator update/ }).first()).toBeVisible();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await act(() => thesis.getByText('Brief', { exact: true }).click());
  await act(() => thesis.getByRole('button', { name: /Copy as Markdown/ }).click());
  const brief = await page.evaluate(() => navigator.clipboard.readText());
  expect(brief).toMatch(/## What changed since/); expect(brief).toMatch(/3 later sources are left out/); expect(brief).not.toMatch(/17%/);

  // A view citing a later source is refused with the reason.
  await act(() => thesis.getByRole('button', { name: 'Record a view' }).click());
  const form = thesis.getByRole('form', { name: 'Record a view' });
  await form.getByLabel('As of').fill('2022-06-10T12:00');
  await expect(form.getByText(/1 of 5 collected items qualify/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('thesis-compose.png') });
  await form.getByRole('button', { name: 'Close without saving' }).click();

  // The history is in Unified Memory: a reload reads the same three views.
  await page.goto('/dashboard/files'); await page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'Investigations' }).click();
  const reopened = page.getByTestId('investigation-files');
  await reopened.getByRole('button', { name: /Sample: Freeport LNG outage/ }).click();
  await expect(reopened.getByRole('region', { name: 'Thesis' }).getByRole('navigation', { name: 'Views by date' }).getByRole('button')).toHaveCount(3, { timeout: 20000 });
  await page.screenshot({ path: info.outputPath('thesis-after-reload.png') });
  expect(model, 'the replay makes no model call').toEqual([]);
  const measure = { actionsToLatestView: 3, actionsTotal: actions, msToLatestView: latestAt, modelCalls: model.length };
  info.annotations.push({ type: 'measure', description: JSON.stringify(measure) }); console.log('thesis-replay measure ' + JSON.stringify(measure));
});

// Benchmark gap 9 (7 Dec 2026): a view opens in Report Studio as a Decision memo, with the brief and its numbered sources as
// the report's context. Opening sends nothing: the operator reads the request and generates.
test('a thesis view opens in Report Studio as a decision memo without a model run', async ({ page }, info) => {
  test.setTimeout(90000); await page.setViewportSize({ width: 1440, height: 940 });
  const sent: string[] = []; page.on('request', (request: Request) => { const path = new URL(request.url()).pathname; if (request.method() !== 'GET' && (MODEL.test(path) || /\/api\/research\//.test(path))) sent.push(request.method() + ' ' + path); });
  await page.goto('/dashboard/notepad');
  const panel = page.getByRole('region', { name: 'Investigation workspace' });
  // The sample is opened through its own route first (it reopens the same one when an earlier test in this run opened it),
  // so the panel lists it whatever ran before; the empty panel's sample button is covered by the replay test above.
  expect(await page.evaluate(async () => (await fetch('/api/investigations/samples/lng-outage-2022', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status)).toBeLessThan(300);
  await page.getByTestId('sidebar-investigations').click();
  await panel.getByRole('button', { name: /Sample: Freeport LNG outage/ }).first().click();
  await expect(panel.getByText('Latest view')).toBeVisible({ timeout: 20000 });
  await panel.getByRole('button', { name: 'Open the timeline' }).click();
  const thesis = page.getByTestId('investigation-files').getByRole('region', { name: 'Thesis' });
  await expect(thesis).toBeVisible({ timeout: 20000 });
  await thesis.getByText('Brief', { exact: true }).click();
  await thesis.getByRole('button', { name: /Open as a decision memo/ }).click();
  const studio = page.locator('[data-window-app="report-studio"]');
  await expect(studio).toBeVisible({ timeout: 20000 });
  await expect(studio.getByRole('radiogroup', { name: 'Kind of report' }).getByRole('radio', { name: /^Decision memo/ })).toBeChecked({ timeout: 20000 });
  await expect(studio.getByText(/Write a decision memo from this thesis view as of/).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('thesis-memo-report-studio.png') });
  await page.waitForTimeout(1500);
  expect(sent, 'opening the memo sends nothing to a model').toEqual([]);
});

// Benchmark gap 8: a data series enters the thesis from a table already in Analytics. The unit is stated, the source is
// named by its table, and a calculation can read it. No model call and no provider read (Analytics reads the retained
// original; the Stock Desk path is checked with a stand-in price read in tests/thesisSeries.test.ts).
test('a thesis imports a data series from an Analytics table', async ({ page }, info) => {
  test.setTimeout(120000); await page.setViewportSize({ width: 1440, height: 940 });
  const model: string[] = []; page.on('request', (request: Request) => { const path = new URL(request.url()).pathname; if (MODEL.test(path) || path === '/api/chart') model.push(request.url()); });
  await page.goto('/dashboard/notepad');
  const csv = 'Week,Working gas (Bcf),Region\n2022-06-03,"1,812",Lower 48\n2022-06-10,1904,Lower 48\n2022-06-17,1996,Lower 48\n2022-06-24,,Lower 48\n2022-07-01,2169,Lower 48\n';
  const source = await page.evaluate(async text => { const response = await fetch('/api/analytics/sources', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'synthetic-storage.csv', text }) }); return { status: response.status, body: await response.json() }; }, csv);
  expect(source.status, JSON.stringify(source.body)).toBe(202);
  await expect.poll(() => page.evaluate(async () => { const value = await (await fetch('/api/analytics/sources', { credentials: 'same-origin' })).json(); return value.sources.find((item: { name: string }) => item.name === 'synthetic-storage.csv')?.headers?.length || 0; }), { timeout: 20000 }).toBe(3);
  await page.getByTestId('sidebar-investigations').click();
  const panel = page.getByRole('region', { name: 'Investigation workspace' });
  // The sample opens once; after that it is listed.
  await panel.getByRole('button', { name: /Open the sample replay|Sample: Freeport LNG outage/ }).first().click();
  await panel.getByRole('button', { name: 'Open the timeline' }).click();
  const thesis = page.getByTestId('investigation-files').getByRole('region', { name: 'Thesis' });
  await thesis.getByRole('button', { name: 'Record a view' }).click();
  const form = thesis.getByRole('form', { name: 'Record a view' }), series = form.getByRole('group', { name: 'Add a data series' });
  await expect(form.getByRole('list', { name: 'Data series in this thesis' }).getByRole('listitem')).toHaveCount(1);
  await form.getByRole('button', { name: 'Add a data series' }).click();
  await series.getByLabel('From', { exact: true }).selectOption('analytics');
  await series.getByLabel('Table', { exact: true }).selectOption({ label: 'synthetic-storage.csv' });
  await series.getByLabel('Date column', { exact: true }).selectOption('Week'); await series.getByLabel('Value column', { exact: true }).selectOption('Working gas (Bcf)');
  await expect(series.getByRole('button', { name: 'Import series' })).toBeDisabled();
  await series.getByLabel('Unit', { exact: true }).fill('Bcf'); await series.getByLabel('A value counts from', { exact: true }).selectOption('7');
  await series.getByLabel('Name', { exact: true }).fill('Working gas in storage');
  await page.screenshot({ path: info.outputPath('thesis-series-import.png') });
  await series.getByRole('button', { name: 'Import series' }).click();
  const item = form.getByRole('list', { name: 'Data series in this thesis' }).getByRole('listitem').filter({ hasText: 'Working gas in storage' });
  await expect(item).toContainText('Bcf · 4 values, Jun 3, 2022 to Jul 1, 2022 · Analytics table');
  await expect(item).toContainText('Analytics table “synthetic-storage.csv”');
  // A calculation can read the new series as of the view's date: values count from 7 days after their dates.
  await form.getByLabel('As of').fill('2022-06-20T12:00');
  await form.getByRole('button', { name: 'Add a claim' }).click();
  const claim = form.locator('.thesis-draft-claim').last();
  await claim.getByLabel('Kind of claim').selectOption('calculation');
  await claim.getByLabel('Data series').selectOption({ label: 'Working gas in storage' });
  // Known by Jun 20: Jun 3 (public Jun 10) and Jun 10 (public Jun 17). 1812 to 1904 is +5.1%.
  await expect(claim.getByText(/1,812 Bcf on Jun 3, 2022 to 1,904 Bcf on Jun 10, 2022 \(\+5\.1%\)/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('thesis-series-calculation.png') });
  await form.getByRole('button', { name: 'Close without saving' }).click();
  expect(model, 'no model call or provider read').toEqual([]);
});

// Benchmark gap 6: exposure suggestions name the collected item, recorded Memory link or issuer business link they rest on. Nothing is read until
// the operator asks; an added suggestion starts as Unclear with its basis as the reason. The record read is a synthetic
// stand-in; the investigation and the view are saved by the fixture's real server. No model call.
test('a thesis suggests exposures from collected records and their recorded links', async ({ page }, info) => {
  test.setTimeout(120000); await page.setViewportSize({ width: 1440, height: 940 });
  const model: string[] = [], recordReads: string[] = [];
  page.on('request', (request: Request) => { if (MODEL.test(new URL(request.url()).pathname)) model.push(request.url()); });
  // Only the synthetic collected record is answered; reads of other records (the shared fixture store's, by other views)
  // go to the server and are not counted.
  await page.route('**/api/world-memory/records/synthetic-*', route => {
    recordReads.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: {
      relations: [{ sourceObjectId: 'synthetic-article-1', targetObjectId: 'synthetic-org-1', relationType: 'mentions' }, { sourceObjectId: 'synthetic-place-1', targetObjectId: 'synthetic-article-1', relationType: 'located_in', label: 'located in' }, { sourceObjectId: 'synthetic-article-1', targetObjectId: 'synthetic-topic-1', relationType: 'tagged_with' }],
      neighbours: [{ id: 'synthetic-org-1', kind: 'entity', subtype: 'organization', displayLabel: 'Gulf Refining Co' }, { id: 'synthetic-place-1', kind: 'location', subtype: 'city', displayLabel: 'Port Arthur' }, { id: 'synthetic-topic-1', kind: 'entity', subtype: 'topic', displayLabel: 'Energy' }],
    } });
  });
  // The collected instrument's issuer and its reported business links (F-331), as the Issuer card reads them (synthetic).
  const issuerReads: string[] = [];
  await page.route('**/api/market/issuer/relationships*', route => {
    issuerReads.push(new URL(route.request().url()).searchParams.get('symbol') || '');
    return route.fulfill({ json: { symbol: 'XOM', issuer: { objectId: 'synthetic-issuer-1', label: 'Synthetic Exxon Mobil Corp' }, candidates: [], links: [
      { group: 'suppliers', counterpart: { objectId: 'synthetic-supplier-1', label: 'Harbor Pipe Works', subtype: 'organization' }, statements: [{ relationId: 'r1', text: 'Harbor Pipe Works supplies Synthetic Exxon Mobil Corp', reviewed: false }] },
      { group: 'people', counterpart: { objectId: 'synthetic-person-1', label: 'Dana Reyes', subtype: 'person' }, statements: [{ relationId: 'r2', text: 'Dana Reyes leads it', reviewed: false }] },
    ] } });
  });
  // The synthetic story's record is not in the fixture's Memory, so the server marks it unavailable; the reply is changed
  // for this one item only (synthetic), as if its record were live.
  await page.route('**/api/investigations/*', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch(), body = await response.json();
    if (Array.isArray(body?.items)) body.items = body.items.map((kept: { item: { objectId?: string }; state?: string }) => kept.item.objectId === 'synthetic-article-1' ? { ...kept, state: undefined } : kept);
    return route.fulfill({ response, json: body });
  });
  await page.goto('/dashboard/notepad');
  const created = await page.evaluate(async () => {
    const response = await fetch('/api/investigations', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Synthetic exposure check', items: [
      { kind: 'market', title: 'Exxon Mobil', symbol: 'XOM', from: 'stock-desk' },
      { kind: 'story', title: 'Synthetic refinery outage report', url: 'https://example.test/refinery-outage', objectId: 'synthetic-article-1', from: 'global-feed' },
    ] }) });
    return { status: response.status, body: await response.json() };
  });
  expect(created.status, JSON.stringify(created.body)).toBeLessThan(300);
  // A new investigation has no view yet; its thesis is in the Library's investigation view.
  await page.goto('/dashboard/files'); await page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'Investigations' }).click();
  const files = page.getByTestId('investigation-files');
  await files.getByRole('button', { name: /Synthetic exposure check/ }).click();
  const thesis = files.getByRole('region', { name: 'Thesis' });
  await thesis.getByRole('button', { name: 'Record a view' }).click();
  const form = thesis.getByRole('form', { name: 'Record a view' });
  expect(recordReads, 'opening the composer reads nothing').toEqual([]);
  expect(issuerReads, 'opening the composer reads nothing').toEqual([]);
  await form.getByRole('button', { name: 'Suggest from collected records' }).click();
  const list = form.getByRole('list', { name: 'Suggested exposures' });
  await expect(list.getByRole('listitem')).toHaveCount(4);
  await expect(list.getByRole('listitem').nth(0)).toContainText('XOMCollected market instrument: Exxon Mobil');
  await expect(list.getByRole('listitem').nth(1)).toContainText('Gulf Refining CoRecorded link: mentions, in “Synthetic refinery outage report”');
  await expect(list.getByRole('listitem').nth(2)).toContainText('Port ArthurRecorded link: located in, in “Synthetic refinery outage report”');
  await expect(list.getByRole('listitem').nth(3)).toContainText('Harbor Pipe WorksReported supplier to Synthetic Exxon Mobil Corp (issuer of XOM), not reviewed');
  await expect(list).not.toContainText('Energy');
  await expect(list).not.toContainText('Dana Reyes');
  await expect(form).not.toContainText('could not be read');
  expect(recordReads).toEqual(['/api/world-memory/records/synthetic-article-1']);
  expect(issuerReads).toEqual(['XOM']);
  await page.screenshot({ path: info.outputPath('thesis-exposure-suggestions-synthetic.png') });
  await list.getByRole('button', { name: 'Add Gulf Refining Co as an exposure' }).click();
  const row = form.locator('.thesis-draft-exposure').last();
  await expect(row.getByLabel('Subject')).toHaveValue('Gulf Refining Co');
  await expect(row.getByLabel('Effect')).toHaveValue('unclear');
  await expect(row.getByLabel('Why')).toHaveValue('Recorded link: mentions, in “Synthetic refinery outage report”.');
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await row.getByLabel('Effect').selectOption('lowers');
  await form.getByLabel('View', { exact: true }).fill('Synthetic check: the outage lowers the refiner\'s near-term output.');
  await form.getByRole('button', { name: 'Save view' }).click();
  const exposure = thesis.getByRole('region', { name: 'Exposure' });
  await expect(exposure.getByRole('row', { name: /Gulf Refining Co/ })).toContainText('Lowers');
  await page.screenshot({ path: info.outputPath('thesis-exposure-saved-synthetic.png') });
  expect(model, 'no model call').toEqual([]);
});

// Tester run (7 Dec 2026): Show in Neural Map opened an empty map for an investigation of three feed stories, because the
// stories are kept by their address. The server now reads Memory's record of each story's article (tests/articleLinks), and
// the map opens those records. SYNTHETIC investigation; the record id is added to the reply here. No model runs.
test('an investigation of feed stories opens their Memory records on the map', async ({ page }) => {
  test.setTimeout(90000); await page.setViewportSize({ width: 1440, height: 940 });
  const model: string[] = [], graphIds: string[] = [];
  page.on('request', (request: Request) => { const url = new URL(request.url()); if (MODEL.test(url.pathname)) model.push(request.url()); if (url.pathname === '/api/world-memory/graph-v2') graphIds.push(url.searchParams.get('objectIds') || request.postData() || ''); });
  await page.route('**/api/investigations/*', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch(), body = await response.json();
    if (Array.isArray(body?.items)) body.items = body.items.map((kept: { item: { kind: string } }) => kept.item.kind === 'story' ? { ...kept, recordId: 'synthetic-story-record' } : kept);
    return route.fulfill({ response, json: body });
  });
  await page.goto('/dashboard/notepad');
  const created = await page.evaluate(async () => (await fetch('/api/investigations', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Synthetic story map check', items: [
    { kind: 'story', title: 'Synthetic port strike report', url: 'https://example.test/port-strike', from: 'global-feed' }] }) })).status);
  expect(created).toBeLessThan(300);
  await page.goto('/dashboard/files'); await page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'Investigations' }).click();
  const files = page.getByTestId('investigation-files');
  await files.getByRole('button', { name: /Synthetic story map check/ }).click();
  await files.getByRole('button', { name: 'Show in Neural Map' }).click();
  await expect(page.locator('[data-window-app="neural-map"]')).toBeVisible({ timeout: 20000 });
  await expect.poll(() => graphIds.join(' '), { timeout: 30000 }).toContain('synthetic-story-record');
  // The synthetic record is not in this Memory: the map says so instead of calling the investigation map empty.
  const map = page.locator('[data-window-app="neural-map"]');
  await expect(map.getByText('The chosen records were not found.', { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(map.getByText('This investigation map is empty and isolated.')).toHaveCount(0);
  expect(model).toEqual([]);
});

// Tester run (7 Dec 2026): a finance user found no way to be told when something new happens to an investigation. The
// investigation now drafts an alert rule (in Alerts) from its collected symbols and names; nothing is saved until Save.
// SYNTHETIC symbol SPRT. No model runs and no alert is created by opening the draft.
test('an investigation drafts a news alert from its collected symbols without saving it', async ({ page }, info) => {
  test.setTimeout(90000); await page.setViewportSize({ width: 1440, height: 940 });
  const model: string[] = [], saved: string[] = [];
  page.on('request', (request: Request) => { const path = new URL(request.url()).pathname; if (MODEL.test(path)) model.push(path); if (request.method() !== 'GET' && path.startsWith('/api/alerts/rules')) saved.push(path); });
  await page.goto('/dashboard/notepad');
  const created = await page.evaluate(async () => (await fetch('/api/investigations', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Synthetic port watch', items: [
    { kind: 'market', title: 'Synthetic Port Co', symbol: 'SPRT', from: 'stock-desk' }] }) })).status);
  expect(created).toBeLessThan(300);
  await page.goto('/dashboard/files'); await page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'Investigations' }).click();
  const files = page.getByTestId('investigation-files');
  await files.getByRole('button', { name: /Synthetic port watch/ }).click();
  await files.getByRole('button', { name: 'Watch', exact: true }).click();
  const watch = files.getByRole('dialog', { name: 'Watch Synthetic port watch' });
  // The market item is not a Memory record, so there is nothing to follow yet; the menu says why.
  await expect(watch.getByRole('button', { name: /Changes to collected records/ })).toBeDisabled();
  await expect(watch).toContainText('Nothing collected here is a Unified Memory record yet.');
  await watch.getByRole('button', { name: /New stories/ }).click();
  const draft = page.locator('[data-window-app="alerts"]').getByRole('region', { name: 'New rule' });
  await expect(draft).toBeVisible({ timeout: 30000 });
  await expect(draft.getByPlaceholder('For example, Port strikes')).toHaveValue('Synthetic port watch');
  await expect(draft.getByText('SPRT', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('investigation-alert-draft.png') });
  await page.waitForTimeout(800);
  expect(saved, 'opening the draft saves no alert').toEqual([]); expect(model).toEqual([]);
});

// Evidence watch (7 Dec 2026): Watch also follows the investigation's collected Memory records, so new links, reports and
// corrections show in Needs attention. SYNTHETIC record id; the follow routes are mocked, so no record is followed.
test('an investigation follows its collected records and can stop following them', async ({ page }, info) => {
  test.setTimeout(90000); await page.setViewportSize({ width: 1440, height: 940 });
  const model: string[] = [], writes: Array<{ id: string; follow: boolean }> = [];
  let followed = false;
  page.on('request', (request: Request) => { const path = new URL(request.url()).pathname; if (MODEL.test(path)) model.push(path); });
  await page.route('**/api/investigations/*', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch(), body = await response.json();
    if (Array.isArray(body?.items)) body.items = body.items.map((kept: { item: { kind: string } }) => kept.item.kind === 'story' ? { ...kept, recordId: 'synthetic-watch-record' } : kept);
    return route.fulfill({ response, json: body });
  });
  await page.route('**/api/world-memory/follows', route => route.fulfill({ json: { follows: followed ? [{ objectId: 'synthetic-watch-record', label: 'Synthetic harbor report', typeLabel: 'Article', kind: 'evidence', subtype: 'news_article', withdrawn: false, following: true }] : [] } }));
  // Only a POST changes following. Other views on the page may read a record's follow state (GET), which the shared
  // fixture store answers; those reads are not writes.
  await page.route('**/api/world-memory/records/*/follow', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[4]), follow = route.request().postDataJSON()?.follow === true;
    writes.push({ id, follow }); followed = follow;
    return route.fulfill({ json: { following: follow } });
  });
  await page.goto('/dashboard/notepad');
  const created = await page.evaluate(async () => (await fetch('/api/investigations', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Synthetic harbor follow', items: [
    { kind: 'story', title: 'Synthetic harbor report', url: 'https://example.test/harbor-follow', from: 'global-feed' }] }) })).status);
  expect(created).toBeLessThan(300);
  await page.goto('/dashboard/files'); await page.getByRole('navigation', { name: 'Library collection' }).getByRole('button', { name: 'Investigations' }).click();
  const files = page.getByTestId('investigation-files');
  await files.getByRole('button', { name: /Synthetic harbor follow/ }).click();
  await files.getByRole('button', { name: 'Watch', exact: true }).click();
  const watch = files.getByRole('dialog', { name: 'Watch Synthetic harbor follow' });
  const follow = watch.getByRole('button', { name: /Follow the collected record/ });
  await expect(follow).toBeEnabled();
  expect(writes, 'opening the menu follows nothing').toEqual([]);
  await follow.click();
  await expect(watch.getByRole('status')).toContainText('Following 1 collected record. New links, reports and corrections show in Needs attention, under Changed.');
  expect(writes).toEqual([{ id: 'synthetic-watch-record', follow: true }]);
  await page.screenshot({ path: info.outputPath('investigation-watch-follow.png') });
  await watch.getByRole('button', { name: /Stop following the collected records/ }).click();
  await expect(watch.getByRole('status')).toContainText('Stopped following the collected records. Nothing is removed from Memory.');
  expect(writes).toEqual([{ id: 'synthetic-watch-record', follow: true }, { id: 'synthetic-watch-record', follow: false }]);
  await page.keyboard.press('Escape');
  await expect(watch).toHaveCount(0);
  expect(model).toEqual([]);
});
