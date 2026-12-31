import { mockIntelPlugins, exerciseIntelPlugins } from './helpers/intelPlugins';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// The real Launcher route with the local service mocked: synthetic, not a native capture.
const shots = process.env.LAUNCHER_SHOTS;
const mockService = async (page: Page, state = { engines: 0, logins: 0, cancels: 0, keyReads: 0, saved: [] as unknown[] }) => {
  let openai = false;
  const keys = () => [
    { key: 'OPENAI_API_KEY', group: 'models', label: 'OpenAI', configured: openai },
    { key: 'GEMINI_API_KEY', group: 'models', label: 'Gemini', configured: true },
    { key: 'EXA_API_KEY', group: 'search', label: 'Exa', configured: false },
    { key: 'FINNHUB_API_KEY', group: 'market', label: 'Finnhub', configured: true },
  ];
  await page.route('**/api/config/keys', route => {
    if (route.request().method() === 'POST') { state.saved.push(route.request().postDataJSON()); openai = true; return route.fulfill({ json: { ok: true, updated: ['OPENAI_API_KEY'] } }); }
    state.keyReads++;
    return route.fulfill({ json: { keys: keys() } });
  });
  await page.route('**/api/connectors/research/engines**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/login/cancel')) { state.cancels++; return route.fulfill({ json: { status: 'cancelled' } }); }
    if (url.pathname.endsWith('/login')) { state.logins++; return route.fulfill({ json: { status: 'pending', code: 'ABCD-EFGH' } }); }
    state.engines++;
    return route.fulfill({ json: { engines: url.searchParams.get('engine') === 'codex'
      ? [{ id: 'codex', installed: true, authenticated: true, accountLabel: 'Synthetic account', models: Array.from({ length: 6 }, (_, id) => ({ id })) }]
      : [{ id: 'opencode', installed: true, authenticated: false, models: [] }] } });
  });
  return state;
};
const stubDesktop = () => {
  (window as any).desktopSetup = { finish: async () => { (window as any).__finished = true; return { ok: true }; }, preferences: async () => ({ version: 1, zoom: 0.9 }), setZoom: async (zoom: number) => ({ version: 1, zoom }) };
};

const settled = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => undefined))));

test('Setup slides over the artwork, is write-only for keys and starts nothing on open', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.addInitScript(stubDesktop);
  const service = await mockService(page);
  await page.goto('/launcher');
  await expect(page.locator('input[name=OPENAI_API_KEY]').first()).toBeAttached();
  expect(service.keyReads, 'rows are ready before any click, because inserting them during the motion stalled it').toBeGreaterThan(0);
  const pane = page.locator('#setup-pane');
  await expect(pane).toBeHidden();
  await page.getByRole('button', { name: /Setup/ }).click();
  await expect(pane).toBeVisible();
  await settled(page);
  await expect(page.getByRole('button', { name: 'Close setup' })).toBeFocused();
  // One glass surface: at rest it spans Setup and the card, with no second panel.
  const surface = (await page.locator('.setup-surface').boundingBox())!, wholeCard = (await page.locator('.details').boundingBox())!, setupBox = (await pane.boundingBox())!;
  expect(Math.abs(surface.x - setupBox.x)).toBeLessThan(1);
  expect(Math.abs(surface.x + surface.width - (wholeCard.x + wholeCard.width))).toBeLessThan(1);
  // It extends out of the card's left edge: touching, and the same height.
  const panel = (await pane.boundingBox())!, card = (await page.locator('.details').boundingBox())!;
  expect(Math.abs(panel.x + panel.width - card.x)).toBeLessThan(1);
  expect(Math.abs(panel.y - card.y)).toBeLessThan(1);
  expect(Math.abs(panel.height - card.height)).toBeLessThan(1);
  expect(panel.x).toBeGreaterThanOrEqual(0);
  const fonts = await page.evaluate(() => [document.querySelector('h1')!, document.querySelector('.setup-pane h2')!].map(node => { const style = getComputedStyle(node); return [style.fontFamily, style.fontSize, style.fontWeight, style.letterSpacing, style.textTransform]; }));
  expect(fonts[1]).toEqual(fonts[0]);
  // Expanded, the two cards are centered on the screen.
  const viewport = page.viewportSize()!;
  expect(Math.abs((panel.x + card.x + card.width) / 2 - viewport.width / 2)).toBeLessThan(2);
  await expect(page.locator('.check-progress')).toContainText('You can launch now');
  await expect(page.locator('.check-head small').filter({hasText:'Needed'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Launch God/})).toBeEnabled();
  // Setup opens on its checklist, which reads both engines' status once and signs in to nothing.
  await expect(page.getByRole('tab', { name: 'Checklist' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => service.engines).toBe(2);
  expect(service.logins).toBe(0);
  await page.getByRole('tab', { name: 'API keys' }).click();

  const field = page.locator('input[name=OPENAI_API_KEY]');
  await expect(field).toHaveAttribute('type', 'password');
  await expect(page.locator('input[name=GEMINI_API_KEY]')).toHaveAttribute('placeholder', 'Type to replace');
  await expect(page.locator('input[name=GEMINI_API_KEY]')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Save keys' })).toBeDisabled();
  if (shots) await page.screenshot({ path: path.join(shots, 'setup-keys-synthetic.png') });

  // A focused field keeps its background and shows no ring.
  const idle = await field.evaluate(node => { const style = getComputedStyle(node); return [style.backgroundColor, style.borderColor, style.boxShadow, style.outlineStyle]; });
  await field.focus();
  await page.waitForTimeout(50);
  expect(await field.evaluate(node => { const style = getComputedStyle(node); return [style.backgroundColor, style.borderColor, style.boxShadow, style.outlineStyle]; })).toEqual(idle);

  await field.fill('sk-synthetic-value');
  await page.getByRole('button', { name: 'Save keys' }).click();
  await expect(page.locator('#keys-status')).toHaveText('Saved 1 key.');
  await expect(page.locator('input[name=OPENAI_API_KEY]')).toHaveValue('');
  await expect(page.locator('input[name=OPENAI_API_KEY]')).toHaveAttribute('placeholder', 'Type to replace');
  expect(await page.content()).not.toContain('sk-synthetic-value');

  await page.locator('#key-filter').fill('finn');
  await expect(page.locator('#panel-keys').getByText('Finnhub')).toBeVisible();
  await expect(page.locator('input[name=OPENAI_API_KEY]')).toBeHidden();
  await page.locator('#key-filter').fill('');

  await page.getByRole('tab', { name: 'Engines' }).click();
  await expect(page.getByText(/Signed in as Synthetic account · 6 models/)).toBeVisible();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Code: ABCD-EFGH')).toBeVisible();
  if (shots) await page.screenshot({ path: path.join(shots, 'setup-engines-synthetic.png') });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

  await page.getByRole('tab', { name: 'General' }).click();
  await expect(page.getByLabel('Display size')).toHaveValue('0.9');
  if (shots) await page.screenshot({ path: path.join(shots, 'setup-general-synthetic.png') });

  // Text typed but not saved is gone when the pane closes.
  await page.getByRole('tab', { name: 'API keys' }).click();
  await page.locator('input[name=GEMINI_API_KEY]').fill('typed-not-saved');
  await page.keyboard.press('Escape');
  await expect(pane).toBeHidden();
  await expect(page.getByRole('button', { name: /Setup/ })).toBeFocused();
  await page.getByRole('button', { name: /Setup/ }).click();
  await expect(pane).toBeVisible();
  await page.locator('#open-setup').click();
  await expect(pane, 'the Setup button also closes it').toBeHidden();
  expect(await page.locator('input[name=GEMINI_API_KEY]').inputValue()).toBe('');
  await settled(page);
  if (shots) await page.screenshot({ path: path.join(shots, 'launcher-idle-synthetic.png') });
});

test('the real left edge travels, the content rides it, and closing returns to one card', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.addInitScript(stubDesktop);
  await mockService(page);
  await page.goto('/launcher');
  const before = (await page.locator('.setup-surface').boundingBox())!, card = (await page.locator('.details').boundingBox())!;
  expect(Math.abs(before.x - card.x), 'closed, the surface is exactly the card').toBeLessThan(1);
  const seek = (ms: number) => page.evaluate(time => document.getAnimations().forEach(animation => { animation.pause(); animation.currentTime = time; }), ms);
  const positions = async () => page.evaluate(() => ({
    edge: document.querySelector('.setup-surface')!.getBoundingClientRect().left,
    content: document.getElementById('setup-pane')!.getBoundingClientRect().left,
    scroll: document.querySelector('.setup-pane-reveal')!.scrollLeft,
    focused: document.activeElement?.id,
  }));
  await page.evaluate(() => document.getElementById('open-setup')!.click());
  const edges: number[] = [];
  for (const ms of [40, 100, 160]) {
    await seek(ms);
    const now = await positions();
    edges.push(now.edge);
    expect(now.focused, 'keyboard focus moved in').toBe('close-setup');
    expect(now.scroll, 'moving focus must not scroll the reveal and cancel the motion').toBe(0);
    const gap = now.content - now.edge;
    expect(gap, `content rides the edge at ${ms} ms`).toBeGreaterThanOrEqual(-1);
    expect(gap, `content rides the edge at ${ms} ms`).toBeLessThan(28);
  }
  expect(edges[0]).toBeLessThan(before.x);
  expect(edges[1]).toBeLessThan(edges[0]);
  expect(edges[2]).toBeLessThan(edges[1]);
  await page.evaluate(() => document.getAnimations().forEach(animation => animation.finish()));
  await page.keyboard.press('Escape');
  await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => undefined))));
  const after = (await page.locator('.setup-surface').boundingBox())!;
  expect(Math.abs(after.x - card.x), 'closing returns to exactly the card').toBeLessThan(1);
  await expect(page.locator('.setup-lens'), 'the costly filter is off at rest').toBeHidden();
});

test('reduced motion opens Setup at once with no travel or effects', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.addInitScript(stubDesktop);
  await mockService(page);
  await page.goto('/launcher');
  await page.getByRole('button', { name: /Setup/ }).click();
  expect(await page.evaluate(() => document.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
  await expect(page.locator('#setup-pane')).toBeVisible();
  await expect(page.locator('.setup-lens')).toBeHidden();
});

test('Setup stays usable in a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 760 });
  await page.addInitScript(stubDesktop);
  await mockService(page);
  await page.goto('/launcher');
  await page.getByRole('button', { name: /Setup/ }).click();
  await expect(page.locator('#setup-pane')).toBeVisible();
  await settled(page);
  const box = await page.locator('#setup-pane').boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(480);
  const narrowCard = (await page.locator('.details').boundingBox())!;
  expect(Math.abs(box!.width - narrowCard.width), 'Setup takes the card\'s place when there is no room beside it').toBeLessThan(1);
  if (shots) await page.screenshot({ path: path.join(shots, 'setup-narrow-synthetic.png') });
});

test('Launch opens the main menu inside the same page, and scrollbars are hidden everywhere', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.addInitScript(stubDesktop);
  await mockService(page);
  await page.goto('/launcher');
  await page.evaluate(() => { (window as any).__samePage = true; });
  await page.getByRole('button', { name: "Launch God's Eye" }).click();
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
  await expect(page.getByRole('button', { name: /INITIATE/ })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__finished), 'first-run is marked done').toBe(true);
  await page.getByRole('button', { name: 'Launcher', exact: true }).click();
  await expect(page).toHaveURL(/\/launcher$/);
  await expect(page.locator('#open-setup')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__samePage), 'no page reload or process swap either way').toBe(true);
  // A scrollable box still scrolls with no bar taking up width.
  const measured = await page.evaluate(() => {
    const box = document.createElement('div');
    box.className = 'custom-scrollbar';
    Object.assign(box.style, { width: '100px', height: '100px', overflowY: 'scroll' });
    box.innerHTML = '<div style="height:400px"></div>';
    document.body.append(box);
    box.scrollTop = 50;
    const result = { scrollbarWidth: box.offsetWidth - box.clientWidth, scrollTop: box.scrollTop };
    box.remove();
    return result;
  });
  expect(measured).toEqual({ scrollbarWidth: 0, scrollTop: 50 });
});

test('the card stays clear of the logo at common window sizes', async ({ page }) => {
  await page.addInitScript(stubDesktop);
  await mockService(page);
  for (const [width, height] of [[1600, 1008], [1440, 860], [1280, 800], [1100, 760]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/launcher');
    await expect(page.locator('input[name=OPENAI_API_KEY]').first()).toBeAttached();
    await page.waitForTimeout(150);
    if (shots) await page.screenshot({ path: path.join(shots, `layout-${width}-closed-synthetic.png`) });
    await page.locator('#open-setup').click();
    await settled(page);
    if (shots) await page.screenshot({ path: path.join(shots, `layout-${width}-open-synthetic.png`) });
    const pane = (await page.locator('#setup-pane').boundingBox())!, card = (await page.locator('.details').boundingBox())!;
    const art = (await page.locator('.art img').boundingBox())!;
    expect(art.x + art.width, 'the artwork reaches the right edge').toBeGreaterThanOrEqual(width - 1);
    expect(pane.x).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width).toBeLessThanOrEqual(width);
    expect(Math.abs((pane.x + card.x + card.width) / 2 - width / 2)).toBeLessThan(2);
  }
});

test('no focus ring after a mouse click, but keyboard users still see focus', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.addInitScript(stubDesktop);
  await mockService(page);
  await page.goto('/launcher');
  const ring = () => page.evaluate(() => document.activeElement?.matches(':focus-visible'));
  await page.locator('#open-setup').click();
  await expect(page.locator('#close-setup')).toBeFocused();
  expect(await ring(), 'mouse open').toBe(false);
  await page.locator('#close-setup').click();
  await expect(page.locator('#open-setup')).toBeFocused();
  expect(await ring(), 'mouse close').toBe(false);
  await page.keyboard.press('Enter');
  await expect(page.locator('#close-setup')).toBeFocused();
  expect(await ring(), 'keyboard open').toBe(true);
});


test('the app logo changes from Setup, and the main menu logo is no longer a file picker', async ({ page }) => {
  await mockService(page);
  let saved = '';
  await page.route('**/api/config/upload-limits', route => route.fulfill({ json: { jsonBodyLimitBytes: 8_000_000, parseDocumentMaxBytes: 8_000_000 } }));
  await page.route('**/api/upload-logo', route => { saved = route.request().postDataJSON().imageBase64; return route.fulfill({ json: { success: true } }); });
  await page.goto('/launcher');
  await page.getByRole('button', { name: /^Setup/ }).click();
  await page.getByRole('tab', { name: 'General' }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  await page.getByLabel('Choose an app logo').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByText('Logo saved.')).toBeVisible();
  expect(saved).toMatch(/^data:image\/png;base64,/);
  await page.getByLabel('Choose an app logo').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  await expect(page.getByText('Logo must be a PNG, JPEG, or WEBP image.')).toBeVisible();

  await page.goto('/');
  await expect(page.getByRole('heading', { name: "GOD'S EYE" })).toBeVisible();
  await expect(page.locator('input[type=file]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /logo/i })).toHaveCount(0);
});

test('the main menu opens the Command Center and Sessions, and Analytics has a working file intake', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /INITIATE/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /SESSIONS/ })).toBeVisible();
  await page.goto('/dashboard/analytics');
  await page.locator('input[type=file]').first().setInputFiles({ name: 'synthetic-menu-import.csv', mimeType: 'text/csv', buffer: Buffer.from('port,tons\nHarbor North,12\n') });
  await expect(page.getByRole('cell', { name: 'Harbor North', exact: true }).first()).toBeVisible({ timeout: 20_000 });
});

test('the optional X setup opens the existing account connection guide from Launcher', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 940});
  await page.addInitScript(stubDesktop);
  const service = await mockService(page);
  await page.route('**/api/integrations/oauth-health', route => {
    const origin = new URL(route.request().url()).origin;
    const provider = (id:string) => ({connected:false, ready:false, clientConfigured:false, secretConfigured:false,
      refreshAvailable:false, redirectUri:`${origin}/auth/${id}/callback`, startUrl:`/auth/${id}/start?origin=${encodeURIComponent(origin)}`, issues:[]});
    return route.fulfill({json:{google:provider('google'),x:provider('x')}});
  });
  await page.goto('/launcher');
  await page.getByRole('button',{name:/Setup/}).click();
  await settled(page);
  await page.getByRole('button',{name:/X \(Twitter\) account/}).click();
  await page.getByRole('button',{name:'Open X connection guide'}).click();
  const guide = page.getByRole('region',{name:'Connect X'});
  await expect(guide).toBeVisible();
  await expect(guide.getByText('Open a developer account')).toBeVisible();
  await expect(guide.getByText('Make an app and copy its two keys')).toBeVisible();
  await expect(page).toHaveURL(/\/launcher$/);
  expect(service.saved).toEqual([]);
  expect(service.logins).toBe(0);
});

for (const width of [480, 1440]) test('Codex plugins are optional and opened on demand in Setup at ' + width, async ({ page }, info) => {
  await page.setViewportSize({width, height: width === 480 ? 760 : 940});
  await page.addInitScript(stubDesktop);
  const service = await mockService(page);
  const plugins = await mockIntelPlugins(page);
  await page.goto('/launcher');
  await page.getByRole('button', {name:/Setup/}).click();
  await settled(page);
  const step = page.getByRole('button', {name:/Codex plugins for Intel Search/});
  await expect(step).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('list',{name:'Setup connections'}).locator(':scope > li')).toHaveCount(7);
  await expect(page.getByRole('list',{name:'Optional add-ons'}).getByRole('button',{name:/Codex plugins for Intel Search/})).toBeAttached();
  const xStep = page.getByRole('button', {name:/X \(Twitter\) account/});
  await expect(xStep).toHaveAttribute('aria-expanded', 'false');
  await xStep.click();
  await expect(page.getByRole('button',{name:'Open X connection guide'})).toBeVisible();
  await expect(page.getByText('No X Client ID is saved.')).toBeVisible();
  await xStep.click();
  await page.getByRole('heading',{name:'Optional add-ons'}).scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('synthetic-launcher-checklist-'+width+'.png'),animations:'disabled'});
  expect(plugins.reads).toBe(0);
  await step.click();
  await exerciseIntelPlugins(page, plugins, info.outputPath('synthetic-launcher-plugins-'+width+'.png'));
  expect(service.logins).toBe(0);
});
