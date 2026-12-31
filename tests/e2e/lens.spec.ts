import { expect, test, type Page, type Route } from '@playwright/test';

// Lens in the browser with its server answers stubbed (synthetic fixture): no provider, model or Memory write is used.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const ID = '12345678-1234-1234-1234-123456789abc';
const picture = { imageId: ID, name: 'tower.png', mimeType: 'image/png', bytes: PNG.length, sha256: 'a'.repeat(64), width: 0, height: 0, hash: '', metadata: {}, labels: [], subjects: [], codes: [], people: 0, reader: true };
const looked = { ...picture, width: 400, height: 300, hash: '0'.repeat(16), metadata: { make: 'Canon', model: 'EOS', taken: '2024:05:01 10:00:00' }, labels: [{ label: 'structure', confidence: 0.8 }], subjects: [{ box: [0.2, 0.1, 0.5, 0.8], kind: 'subject', confidence: 0.9, instance: 1 }] };
const thumb = (letter: string) => letter.repeat(40);
const references = [
  { id: 'commons:1', source: 'commons', title: 'A similar tower', url: 'https://commons.example/1', imageUrl: 'https://img.example/1.jpg', thumb: thumb('b'), licence: 'CC BY-SA 4.0', author: 'Ana', label: 'Eiffel Tower' },
  { id: 'wikipedia:1', source: 'wikipedia', title: 'Eiffel Tower', detail: 'Tower in Paris', url: 'https://wiki.example/eiffel', imageUrl: 'https://img.example/2.jpg', thumb: thumb('c'), lat: 48.8583, lng: 2.2945, label: 'Eiffel Tower' },
  { id: 'openverse:1', source: 'openverse', title: 'Something else', url: 'https://openverse.example/1', imageUrl: 'https://img.example/3.jpg', thumb: thumb('d'), label: 'Eiffel Tower' },
];
interface Calls { posted: string[]; lookUps: any[] }
async function stub(page: Page): Promise<Calls> {
  const calls: Calls = { posted: [], lookUps: [] };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  page.on('request', request => { if (request.method() === 'POST' && request.url().includes('/api/lens/')) calls.posted.push(new URL(request.url()).pathname.replace(`/api/lens/pictures/${ID}`, '')); });
  await page.route('**/api/lens/status', route => json(route, { reader: true, webDetection: false, brave: false }));
  await page.route('**/api/lens/pictures?*', route => json(route, picture, 201));
  await page.route(`**/api/lens/pictures/${ID}/look`, route => json(route, looked));
  await page.route(`**/api/lens/pictures/${ID}/text`, route => json(route, { text: [{ text: 'TOUR EIFFEL', confidence: 0.9, box: [0.1, 0.9, 0.2, 0.05] }, { text: '~i', confidence: 0.2, box: [0, 0, 0.1, 0.1] }] }));
  await page.route(`**/api/lens/pictures/${ID}/memory`, route => json(route, { matches: [], state: 'off', same: null, compared: { compared: 12, total: 12, reading: false } }));
  await page.route(`**/api/lens/pictures/${ID}/references`, route => json(route, { matches: references, failed: [{ source: 'Brave Images', reason: 'busy' }] }));
  await page.route(`**/api/lens/pictures/${ID}/measure`, route => json(route, { distances: { [thumb('b')]: { distance: 0.6 }, [thumb('c')]: { distance: 0.42 }, [thumb('d')]: { distance: 1.2 } } }));
  await page.route(`**/api/lens/pictures/${ID}/content**`, route => route.fulfill({ contentType: 'image/png', body: PNG }));
  await page.route('**/api/lens/thumbs/**', route => route.fulfill({ contentType: 'image/png', body: PNG }));
  await page.route('**/api/connectors/research/engines?engine=codex', route => json(route, { engines: [{ id: 'codex', name: 'Codex', installed: true, authenticated: true, models: [{ id: 'gpt-luna', name: 'GPT Luna', efforts: ['low', 'medium'], defaultEffort: 'medium' }] }] }));
  await page.route(`**/api/lens/pictures/${ID}/look-up`, async route => {
    calls.lookUps.push(route.request().postDataJSON());
    const reading = { summary: 'A lattice tower.', subjects: [{ box: [0.2, 0.1, 0.5, 0.8], label: 'Eiffel Tower', kind: 'landmark', certainty: 'sure', why: 'The lattice and the arches.', alternatives: ['Tokyo Tower'], queries: ['Eiffel Tower Paris'] }], text: [], place: { candidates: [{ name: 'Paris, France', lat: 48.8583, lng: 2.2945, radiusKm: 1, certainty: 'sure', evidence: ['The tower itself.'] }], cues: [] }, when: null, caution: '' };
    const events = [{ type: 'stage', stage: 'reading' }, { type: 'reading', reading, model: 'GPT Luna' }, { type: 'stage', stage: 'searching' }, { type: 'search', query: 'Search · Eiffel Tower' },
      { type: 'web', answer: 'The tower is in Paris [https://wiki.example/Eiffel_(tower).jpg].', matches: [{ id: 'ai:0', source: 'ai-search', title: 'Paris guide', url: 'https://guide.example/paris', detail: 'Same tower', relation: 'same subject' }] }, { type: 'done' }];
    await route.fulfill({ contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event)).join('\n') + '\n' });
  });
  return calls;
}
const open = async (page: Page) => {
  await page.goto('/dashboard/lens');
  await expect(page.getByRole('heading', { name: 'Look up any picture' })).toBeVisible();
  await page.locator('.lens-drop input[type=file]').setInputFiles({ name: 'tower.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.locator('.lens-frame')).toBeVisible();
};

test('opening Lens sends nothing and the old address leads here', async ({ page }) => {
  const calls = await stub(page);
  await page.goto('/dashboard/biometric');
  await expect(page.getByRole('heading', { name: 'Lens', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Look up any picture' })).toBeVisible();
  expect(calls.posted).toEqual([]);
  expect(calls.lookUps).toEqual([]);
});

test('Memory progress does not repeatedly compare the picture', async ({ page }) => {
  await page.clock.install();
  await stub(page);
  const bodies: any[] = []; let polls = 0;
  await page.route(`**/api/lens/pictures/${ID}/memory`, async route => {
    bodies.push(route.request().postDataJSON());
    const complete = bodies.length > 2;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ matches: complete ? [{ id: 'kept:one', source: 'memory', title: 'Found later', detail: 'Saved picture', distance: 0.4 }] : [], state: 'local', same: null, compared: { compared: complete ? 12 : 2, total: 12, reading: !complete } }) });
  });
  await page.route('**/api/lens/memory/progress', async route => {
    polls++;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ compared: Math.min(12, 2 + polls * 4), total: 12, reading: polls < 3 }) });
  });
  await open(page);
  await expect.poll(() => bodies.length).toBe(1);
  for (let i = 1; i <= 3; i++) {
    await page.clock.fastForward(4000);
    await expect.poll(() => polls).toBe(i);
    if (i < 3) expect(bodies).toHaveLength(1);
  }
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[1].refresh).toBeUndefined();
  await page.clock.fastForward(4000);
  await expect.poll(() => bodies.length).toBe(3);
  expect(bodies[2]).toMatchObject({ refresh: false });
  await expect(page.getByText('Found later').first()).toBeVisible();
});

test('Memory progress waits while Lens is not mounted and resumes on return', async ({ page }) => {
  await page.clock.install();
  await stub(page);
  let polls = 0;
  await page.route(`**/api/lens/pictures/${ID}/memory`, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ matches: [], state: 'local', same: null, compared: { compared: 2, total: 12, reading: true } }) }));
  await page.route('**/api/lens/memory/progress', route => { polls++; return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ compared: 3, total: 12, reading: true }) }); });
  await open(page);
  await expect(page.getByText('The rest are being read.', { exact: false })).toBeVisible();
  await page.getByTestId('sidebar-nav-notepad').click();
  await expect(page.locator('.lens-page')).toHaveCount(0);
  await page.clock.fastForward(12_000);
  expect(polls).toBe(0);
  await page.getByTestId('sidebar-nav-lens').click();
  await expect(page.locator('.lens-page')).toBeVisible();
  await page.clock.fastForward(4_000);
  await expect.poll(() => polls).toBe(1);
});

test('the whole picture is chosen, a subject is one press away, candidates are ranked by measured likeness, and one can be picked or ruled out', async ({ page }) => {
  const calls = await stub(page);
  await open(page);
  const parts = page.getByRole('group', { name: 'Regions of this picture' });
  await expect(parts.getByRole('button', { name: 'Whole picture' })).toHaveAttribute('aria-pressed', 'true');
  // Nothing matches: said plainly, with what was compared.
  await expect(page.getByRole('heading', { name: 'Nothing in your Memory looks like this' })).toBeVisible();
  await expect(page.getByText('Compared with 12 pictures on this computer. Your picture was not sent.')).toBeVisible();
  await parts.getByRole('button', { name: 'Subject 1' }).click();
  await expect(page.locator('.lens-region[aria-pressed=true]')).toHaveCount(1);
  expect(calls.posted.filter(path => path === '/references' || path === '/look-up')).toEqual([]);
  await page.getByLabel('Find reference pictures for').fill('Eiffel Tower');
  await page.getByRole('button', { name: 'Find pictures' }).click();
  await expect(page.locator('.lens-grid').first().locator('.lens-card strong')).toHaveText(['Eiffel Tower', 'A similar tower']);
  await expect(page.getByText('Not available just now: Brave Images.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show 1 that look different or were ruled out' })).toBeVisible();
  await page.getByRole('button', { name: 'Compare with A similar tower, Commons' }).click();
  const compare = page.getByRole('dialog', { name: 'Compare with A similar tower' });
  await expect(compare).toContainText('Close (distance 0.60)');
  await expect(compare).toContainText('CC BY-SA 4.0');
  await compare.getByRole('button', { name: 'Not this' }).click();
  await compare.getByRole('button', { name: 'Back to results' }).click();
  await page.locator('.lens-card', { hasText: 'Eiffel Tower' }).first().hover();
  await page.getByRole('button', { name: 'This is it: Eiffel Tower' }).click();
  await expect(page.locator('.lens-chosen')).toContainText('You chose this from Wikipedia · Very close · Subject 1');
  await page.getByRole('tab', { name: /^Where/ }).click();
  await expect(page.locator('.lens-place')).toContainText('You chose “Eiffel Tower” from Wikipedia, which records this position.');
});

test('a look-up runs only when asked, shows its reading, and its proposals need a decision', async ({ page }) => {
  const calls = await stub(page);
  await open(page);
  await page.getByLabel('What you already know about this picture').fill('Holiday photo');
  await expect(page.getByRole('tab', { name: 'What it is: Not looked up yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Look it up' }).click();
  const panel = page.locator('.lens-panel');
  await expect(panel).toContainText('A lattice tower.');
  expect(calls.lookUps).toHaveLength(1);
  expect(calls.lookUps[0]).toMatchObject({ model: 'gpt-luna', effort: 'medium', web: true, note: 'Holiday photo' });
  await expect(panel).toContainText('The names are proposals until you agree');
  await expect(panel.locator('.lens-answer a')).toHaveAttribute('href', 'https://wiki.example/Eiffel_(tower).jpg');
  await expect(page.locator('.lens-chosen')).toHaveCount(0);
  // The named part stands first, beside its own crop, with its reason and what else it may be.
  const lead = panel.locator('.lens-lead');
  await expect(lead.getByRole('heading', { name: 'Eiffel Tower' })).toBeVisible();
  await expect(lead).toContainText('Clear signs'); await expect(lead).toContainText('The lattice and the arches.'); await expect(lead.getByRole('button', { name: /Tokyo Tower/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'What it is: Eiffel Tower' })).toHaveAttribute('aria-selected', 'true');
  await lead.getByRole('button', { name: 'That is it' }).click();
  await expect(lead.getByRole('button', { name: 'You agreed' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.lens-chosen')).toContainText('Read by the model, accepted by you');
  await page.getByRole('tab', { name: /Matches/ }).click();
  await expect(page.locator('.lens-card', { hasText: 'Paris guide' })).toBeVisible();
  await page.getByRole('tab', { name: /^Where/ }).click();
  const place = page.locator('.lens-place');
  await expect(place.getByRole('heading', { name: 'Paris, France' })).toBeVisible(); await expect(place).toContainText('The tower itself.');
  await expect(place.getByRole('button', { name: 'This is the place' })).toHaveAttribute('aria-pressed', 'false');
  await place.getByRole('button', { name: 'This is the place' }).click();
  await expect(page.getByRole('tab', { name: 'Where: Paris' })).toBeVisible();
});

test('tabs work from the keyboard, words and file facts are readable, and a narrow window keeps every control', async ({ page }) => {
  await stub(page);
  await open(page);
  await page.getByRole('tab', { name: /Matches/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'File: EOS' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.lens-file')).toContainText('Canon');
  await page.getByRole('tab', { name: /Words/ }).click();
  await expect(page.getByRole('button', { name: 'TOUR EIFFEL', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show 1 unclear fragment' })).toBeVisible();
  await page.setViewportSize({ width: 760, height: 900 });
  for (const name of ['New picture', 'Use it', 'Save to Memory', 'Look it up']) await expect(page.getByRole('button', { name })).toBeVisible();
  expect(await page.locator('.lens-page').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.getByRole('button', { name: 'Use it' }).click();
  await expect(page.getByRole('menu', { name: 'Use it' }).getByRole('menuitem', { name: 'Ask Intel Search' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('group', { name: 'Regions of this picture' }).getByRole('button', { name: 'Search the web' }).click();
  await expect(page.getByRole('menu', { name: 'Search the web' })).toContainText('add a Google Vision key in Settings');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('leaving Lens and returning keeps the picture, and a new picture starts clean', async ({ page }) => {
  await stub(page);
  await open(page);
  await page.getByLabel('Find reference pictures for').fill('Eiffel Tower');
  await page.getByRole('button', { name: 'Find pictures' }).click();
  await expect(page.locator('.lens-card').first()).toBeVisible();
  await page.getByTestId('sidebar-nav-notepad').click();
  await expect(page.locator('.lens-page')).toHaveCount(0);
  await page.getByTestId('sidebar-nav-lens').click();
  await expect(page.locator('.lens-card').first()).toBeVisible();
  await page.getByRole('button', { name: 'New picture' }).click();
  await page.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page.getByRole('heading', { name: 'Look up any picture' })).toBeVisible();
});

test('pictures sent together: the first opens, any other opens on demand, and removed ones leave the set', async ({ page }, info) => {
  const calls = await stub(page);
  const opened: string[] = [];
  await page.route('**/api/lens/pictures/open', route => { opened.push(route.request().postDataJSON().url); return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(picture) }); });
  await page.route('https://images.example.test/**', route => route.fulfill({ contentType: 'image/png', body: PNG }));
  await page.setViewportSize({ width: 1240, height: 820 });
  await page.goto('/tests/e2e/fixtures/lens-tray.html');
  const tray = page.getByRole('region', { name: 'Sent pictures' });
  await expect(tray.getByText('3 pictures')).toBeVisible();
  await expect.poll(() => opened).toEqual(['https://images.example.test/flood-1.jpg']);
  await expect(tray.getByRole('button', { name: 'Look at picture 1 of 3' })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: info.outputPath('lens-tray.png') });
  await tray.getByRole('button', { name: 'Remove picture 2 from the set' }).click({ force: true });
  await expect(tray.getByText('2 pictures')).toBeVisible();
  await tray.getByRole('button', { name: 'Look at picture 2 of 2' }).click();
  await expect.poll(() => opened).toEqual(['https://images.example.test/flood-1.jpg', 'https://images.example.test/flood-3.jpg']);
  expect(calls.lookUps).toHaveLength(0);
  await tray.getByRole('button', { name: 'Clear set' }).click();
  await expect(tray).toHaveCount(0);
  await expect(page.locator('.lens-frame')).toBeVisible();
});

test('a sent picture that cannot be opened gives way to the next one, and Lens stops at the first that opens', async ({ page }) => {
  await stub(page);
  const opened: string[] = [];
  await page.route('**/api/lens/pictures/open', route => {
    const url = route.request().postDataJSON().url as string; opened.push(url);
    return url.endsWith('flood-1.jpg') ? route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'The publisher did not return this picture.' }) })
      : route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(picture) });
  });
  await page.route('https://images.example.test/**', route => route.fulfill({ contentType: 'image/png', body: PNG }));
  await page.setViewportSize({ width: 1240, height: 820 });
  await page.goto('/tests/e2e/fixtures/lens-tray.html');
  const tray = page.getByRole('region', { name: 'Sent pictures' });
  await expect(tray.getByRole('button', { name: 'Look at picture 2 of 3' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.lens-frame')).toBeVisible();
  await page.waitForTimeout(300);
  expect(opened).toEqual(['https://images.example.test/flood-1.jpg', 'https://images.example.test/flood-2.jpg']);
});

/** The desktop app's guest views, played by plain boxes: `answer` says when each site is ready. Nothing reaches a site. */
const fakeSites = (page: Page) => page.addInitScript(() => {
  const w = window as any, make = document.createElement.bind(document); let next = 40; w.sentTo = []; w.settle = {};
  document.createElement = ((name: string, options?: any) => {
    if (name !== 'webview') return make(name, options);
    const view: any = make('div'), id = ++next; let url = 'about:blank';
    Object.assign(view, { getWebContentsId: () => id, setZoomFactor() {}, canGoBack: () => false, goBack() {}, getURL: () => url, go(to: string) { url = to; view.textContent = `Synthetic results page of ${view.dataset.site}`; view.style.cssText = 'padding:26px;color:#e8e8e8;background:#121212;font-size:15px'; view.dispatchEvent(new Event('did-navigate')); } });
    (w.views ||= {})[id] = view; setTimeout(() => view.dispatchEvent(new Event('dom-ready')), 10); return view;
  }) as typeof document.createElement;
  w.desktopPictureSearch = { search: (guest: number, site: string, bytes: ArrayBuffer) => new Promise(resolve => { w.sentTo.push([site, bytes.byteLength > 100]); w.settle[site] = (shown: boolean, url: string) => { w.views[guest].go(url); resolve({ shown }); }; }) };
});
const settle = (page: Page, site: string, shown: boolean, url: string) => page.evaluate(([name, ok, to]) => (window as any).settle[name as string](ok, to), [site, shown, url] as const);
for (const look of ['blue', 'dark'] as const) test(`one press checks all three sites, each shows its progress, and unsaved work asks before it goes (${look})`, async ({ page }, info) => {
  page.setDefaultTimeout(8_000); const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await stub(page); await fakeSites(page); await page.setViewportSize({ width: 1440, height: 900 }); await open(page);
  if (look === 'dark') await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
  // What the Memory has stands in the right panel, first.
  const findings = page.getByRole('region', { name: 'Findings' }); await expect(findings.getByRole('heading', { name: 'Nothing in your Memory looks like this' })).toBeVisible(); await expect(findings).toContainText('Your picture was not sent.');
  await page.screenshot({ path: info.outputPath(`${look}-1-memory.png`) });
  await findings.getByRole('tab', { name: 'On the web: Not searched yet' }).click(); expect(await page.evaluate(() => (window as any).sentTo)).toEqual([]); await page.screenshot({ path: info.outputPath(`${look}-2-start.png`) });
  await findings.getByRole('button', { name: 'Check all three' }).click(); await expect.poll(() => page.evaluate(() => (window as any).sentTo.map((item: any) => item.join(' ')).sort())).toEqual(['bing true', 'google true', 'yandex true']);
  const sites = findings.getByRole('group', { name: 'Site' }), checking = findings.locator('.lens-web-checking'); await expect(checking.getByRole('listitem')).toHaveCount(3); await page.waitForTimeout(500); await page.screenshot({ path: info.outputPath(`${look}-3-checking.png`) });
  // The first page that is ready shows; a later one does not take its place.
  await settle(page, 'bing', true, 'https://www.bing.com/search?q=x&bcid=1'); await expect(sites.getByRole('button', { name: 'Bing' })).toHaveAttribute('aria-pressed', 'true'); await expect(checking).toHaveCount(0);
  await settle(page, 'google', false, 'https://www.google.com/sorry/index'); await expect(sites.getByRole('button', { name: 'Google' })).toHaveAttribute('title', 'Asks you something'); await expect(sites.getByRole('button', { name: 'Bing' })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: info.outputPath(`${look}-4-ready.png`) });
  await sites.getByRole('button', { name: 'Google' }).click(); await expect(findings).toContainText('Google asks you something first.'); await sites.getByRole('button', { name: 'Yandex' }).click(); await expect(checking).toBeVisible();
  await settle(page, 'yandex', true, 'https://yandex.com/images/search?cbir_id=1'); await expect(checking).toHaveCount(0); expect(await page.evaluate(() => (window as any).sentTo.length)).toBe(3);
  // The three answers to "New picture" with unsaved work, and a press outside.
  const fresh = page.getByRole('button', { name: 'New picture' }), ask = page.getByRole('dialog', { name: 'This picture is not saved' }), start = page.getByRole('heading', { name: 'Look up any picture' });
  await fresh.click(); await expect(ask).toBeVisible(); await page.waitForTimeout(200); await page.screenshot({ path: info.outputPath(`${look}-5-ask.png`) });
  await page.mouse.click(12, 880); await expect(ask).toHaveCount(0); await expect(page.locator('.lens-frame')).toBeVisible();
  await fresh.click(); await ask.getByRole('button', { name: 'Cancel' }).click(); await expect(page.locator('.lens-frame')).toBeVisible();
  await fresh.click(); await ask.getByRole('button', { name: 'Leave without saving' }).click(); await expect(start).toBeVisible(); expect(errors).toEqual([]);
});
