import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright';
import { expect } from '@playwright/test';
import { packagedExecutable, qualificationEnvironment, qualificationArgs, verifyDesktop, closeDesktop } from './packagedQualification.mjs';
import { syntheticNotice, noticeLayers, source, browserMapFixture } from './packagedMapFixtures.mjs';

/** Installed World Map qualification, using isolated profiles and no keys.
 * The keyless Notice Atlas uses the packaged canvas/coastline and synthetic
 * source responses. A second run uses the existing browser-only Maps SDK
 * stand-in and synthetic provider responses for interactive controls.
 * Neither test establishes live provider or Google 3D imagery availability.
 * Usage: node scripts/checkPackagedMap.mjs [output directory] [--no-overlay-webgl] */
const forceNoOverlay = process.argv.includes('--no-overlay-webgl');
const output = path.resolve(process.argv[2] || 'platform-report');
await fs.mkdir(output, { recursive: true });
const PORT = 3494, BASE = 'http://127.0.0.1:' + PORT;
const report = {
  platform: process.platform, arch: process.arch, failed: [], errors: [],
  liveGoogleRenderer: { state: 'blocked', reason: 'No Google Maps credentials; no live SDK or imagery requested.' },
  noticeAtlas: { state: 'pending', provider: 'synthetic notices; packaged coastline and canvas', requests: [] },
  mapControls: { state: 'pending', provider: 'synthetic browser-only Maps SDK and map providers; no imagery' },
  screenshots: []
};
const wait = { timeout: 30_000 };
let desktop, page, profile;
let executable;
const shot = async (name) => {
  const file = 'map-' + name + '.png';
  const png = await desktop.evaluate(async ({ BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows().find(window => window.isVisible());
    return target ? (await target.webContents.capturePage()).toPNG().toString('base64') : '';
  });
  assert.ok(png, 'A visible packaged window is required for evidence');
  await fs.writeFile(path.join(output, file), Buffer.from(png, 'base64'));
  report.screenshots.push(file);
};

async function stop() {
  try {
    if (desktop) await closeDesktop(desktop, BASE);
  } finally {
    desktop = page = undefined;
    if (profile) {
      const target = profile;
      profile = undefined;
      await fs.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
  }
}

async function open(label, prepare) {
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-map-'));
  desktop = await _electron.launch({ executablePath: executable, timeout: 90_000,
    args: qualificationArgs(), env: qualificationEnvironment(profile, PORT) });
  page = await desktop.firstWindow({ timeout: 90_000 });
  page.on('pageerror', error => report.errors.push({ scope: label, message: String(error.message).slice(0, 300) }));
  // Local static assets, configuration, and explicitly named local-only APIs
  // may reach the app. All provider traffic is answered by fixtures or denied.
  await page.context().route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== BASE) return route.abort();
    if (!url.pathname.startsWith('/api/') ||
      /^\/api\/(health|auth|config|platform|workspace|world-memory|workflows|notifications)(\/|$)/.test(url.pathname)) return route.continue();
    return route.fulfill({ status: 503, json: { error: 'Outside the isolated map qualification' } });
  });
  // Electron can expose the window while its initial navigation is in flight.
  // Let that finish before reloading with the isolated fixtures.
  await page.getByRole('button', { name: /INITIATE/ }).waitFor({ timeout: 60_000 });
  await prepare(page);
  // Runtime config and the stand-in's init script are installed before the
  // renderer loads. In the keyless run config still comes from the real app.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /INITIATE/ }).waitFor({ timeout: 60_000 });
  const identity = await verifyDesktop(desktop, page, profile, BASE);
  report[label].packaged = identity.packaged;
  await page.getByRole('button', { name: /INITIATE/ }).click();
  await page.getByLabel('Session name').fill('Synthetic map qualification');
  await page.getByRole('button', { name: 'Start session' }).click();
  await expect(page.getByTestId('sidebar-nav-world-map')).toBeVisible(wait);
  await page.getByTestId('sidebar-nav-world-map').click();
}

// Measure the amber boundary of the synthetic air notice. Comparing hashes of
// the entire canvas also compares antialiasing, shadows and city labels, which
// can change independently of the camera on different graphics backends.
async function footprint(canvas) {
  return canvas.evaluate(el => {
    const { width, height } = el;
    const pixels = el.getContext('2d').getImageData(0, 0, width, height).data;
    let left = width, right = -1, top = height, bottom = -1, count = 0;
    const step = Math.max(1, Math.floor(window.devicePixelRatio));
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const i = 4 * (y * width + x);
        if (pixels[i] < 230 || pixels[i + 1] < 155 || pixels[i + 1] > 200 ||
            pixels[i + 2] > 110 || pixels[i + 3] < 210) continue;
        count++;
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
    }
    return { count, span: (bottom - top) / height, x: (left + right) / (2 * width), y: (top + bottom) / (2 * height) };
  });
}

async function checkNoticeAtlas() {
  let withdrawn = false;
  const observations = new Map(noticeLayers.map(layer => [layer, syntheticNotice(layer)]));
  report.noticeAtlas.sourceReceipts = [...observations.values()].map(({ objectId, sourceId, versionId, digest }) => ({ objectId, sourceId, versionId, digest }));
  await open('noticeAtlas', async page => {
    await page.route('**/api/world-map/activity/*', route => {
      const layer = new URL(route.request().url()).pathname.split('/').at(-1);
      if (!observations.has(layer)) return route.fulfill({ status: 503, json: { error: 'Outside this fixture' } });
      report.noticeAtlas.requests.push(route.request().method() + ' ' + layer);
      return withdrawn ? route.fulfill({ status: 410, json: { error: 'withdrawn' } }) :
        route.fulfill({ json: { observation: observations.get(layer) } });
    });
  });
  const keyButton = page.getByRole('button', { name: 'Add Maps key', exact: true });
  const openMap = page.getByRole('button', { name: 'Open notice map', exact: true });
  await expect(page.getByRole('heading', { name: 'Add a Google Maps key' })).toBeVisible(wait);
  await expect(openMap).toBeVisible(wait);
  await shot('01-keyless-prompt');
  await keyButton.click();
  const settings = page.locator('.settings-workspace');
  const field = settings.locator('#settings-key-vite_google_maps_api_key');
  await expect(field).toBeFocused(wait);
  await expect(field).toHaveAttribute('placeholder', 'Paste the key', wait);
  await expect(field).toHaveValue('', wait);
  await shot('02-maps-setup');
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(openMap).toBeVisible(wait);
  assert.deepEqual(report.noticeAtlas.requests, [], 'Notices must load on demand');
  report.noticeAtlas.keyPromptAndSettings = true;

  const [response] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/assets/world-map/notice-coast.json', wait),
    openMap.click()
  ]);
  const modal = page.getByRole('dialog', { name: 'World Map notices' });
  const canvas = modal.locator('canvas');
  await expect(canvas).toHaveAttribute('aria-label', 'Published outline · Synthetic flight restriction', wait);
  assert.equal(response.status(), 200, 'Packaged reference coastline');
  // Electron can evict this large body from the debugger before response.json().
  // Check the actual packaged endpoint and require the chart to finish loading.
  assert.ok(await page.evaluate(async url => {
    const res = await fetch(url);
    return res.ok && (await res.json()).length > 0;
  }, response.url()), 'Packaged reference coastline was empty');
  await expect(modal.locator('.na-message')).toHaveCount(0, wait);
  await expect(modal.getByText('1 published outline intersects this bounding box.', { exact: true })).toBeVisible(wait);
  await expect(modal.getByRole('link', { name: 'Original notice' })).toHaveAttribute('href', source, wait);
  await expect(modal.getByText('Synthetic example only · partial coverage')).toBeVisible(wait);
  const checkFit = async () => {
    await expect.poll(async () => {
      const { count, span, x, y } = await footprint(canvas);
      return count > 100 && span > .25 && Math.abs(x - .5) < .02 && Math.abs(y - .5) < .02;
    }, wait).toBe(true);
  };
  await checkFit();
  const initial = await footprint(canvas);
  const fit = async () => {
    await modal.getByRole('button', { name: 'Fit outline', exact: true }).click();
    await checkFit();
    await expect.poll(async () => Math.abs((await footprint(canvas)).span - initial.span), wait).toBeLessThan(.02);
  };
  await modal.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(async () => (await footprint(canvas)).span, wait).toBeGreaterThan(initial.span * 1.25);
  await fit();
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 80 && box.height > 80);
  await page.mouse.move(box.x + box.width * .5, box.y + box.height * .5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .6, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => {
    const { x, y, count } = await footprint(canvas);
    return count > 100 && x > initial.x + .05 && y > initial.y + .05;
  }, wait).toBe(true);
  await fit();
  report.noticeAtlas.canvasControls = ['zoom', 'fit', 'pan'];
  await shot('03-synthetic-flight-notice');

  await modal.getByRole('button', { name: /Synthetic maritime warning ↗/ }).click();
  await expect(canvas).toHaveAttribute('aria-label', 'Published outline · Synthetic maritime warning', wait);
  if (await modal.getByRole('button', { name: 'Browse notices' }).isVisible())
    await modal.getByRole('button', { name: 'Browse notices' }).click();
  const search = modal.getByRole('searchbox', { name: 'Search worldwide notices' });
  await search.fill('no matching fixture');
  await expect(modal.getByText('No matching notices').first()).toBeVisible(wait);
  await search.fill('Synthetic test waters');
  await modal.getByRole('button', { name: /Synthetic test waters/ }).click();
  await expect(canvas).toHaveAttribute('aria-label', 'Published outline · Synthetic maritime warning', wait);
  assert.deepEqual([...report.noticeAtlas.requests].sort(), noticeLayers.map(layer => 'GET ' + layer).sort());
  report.noticeAtlas.sourceComparisonAndSearch = true;
  await shot('04-synthetic-maritime-notice');

  withdrawn = true;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('world-memory:invalidated')));
  await expect(canvas).toHaveAttribute('aria-label', /withdrawn/, wait);
  await expect(modal.locator('.na-legend')).toHaveCount(0, wait);
  assert.deepEqual(report.noticeAtlas.requests.filter(item => item.startsWith('POST')), [], 'Withdrawal must never recreate a record');
  await shot('05-synthetic-withdrawal');
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0, wait);
  await expect(openMap).toBeFocused(wait);
  report.noticeAtlas.withdrawalClearedOutline = true;
  report.noticeAtlas.state = 'passed';
}

async function checkMapControls() {
  const [{ standInMaps }, { mapProviders }] = await Promise.all([
    browserMapFixture('standInMaps'), browserMapFixture('mapProviders')
  ]);
  await open('mapControls', async page => {
    // Deliberately deny only the optional overlay's WebGL2 context. Keep the
    // map controls, atlas and every other canvas on their normal paths.
    if (forceNoOverlay) {
      await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (id, ...options) {
          if (id === 'webgl2' && this.hasAttribute('data-map-overlay')) {
            window.__overlayUnavailable = (window.__overlayUnavailable ?? 0) + 1;
            return null;
          }
          return getContext.call(this, id, ...options);
        };
      });
    }
    await mapProviders(page);
    await standInMaps(page);
    await page.route(/^http:\/\/127\.0\.0\.1:\d+\/api\/(auth|workspace)(\/|$)/, route => route.continue());
    // The browser fixture permits this real local resolver. No provider calls
    // are required for the camera or saved-settings tests on an empty profile.
    await page.route('**/api/world-map/article-places**', route => route.fulfill({ status: 503, json: { error: 'Outside the isolated map qualification' } }));
    await page.route('**/api/news/sources**', route => route.fulfill({ status: 503, json: { error: 'Outside the isolated map qualification' } }));
  });
  const map = page.locator('gmp-map-3d').first();
  await expect(map).toBeVisible(wait);
  const toolbar = page.getByRole('toolbar', { name: 'Map tools' });
  const camera = page.getByRole('toolbar', { name: 'Map camera' });
  await expect(toolbar).toBeVisible(wait);
  const zoom = camera.getByRole('button', { name: 'Zoom in' });
  await expect(zoom).toBeEnabled(wait);
  const range = () => map.evaluate(el => Number(el.range));
  const initial = await range();
  assert.ok(Number.isFinite(initial) && initial > 0);
  await zoom.click();
  await expect.poll(range, wait).toBeLessThan(initial);
  await camera.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(range, wait).toBeCloseTo(initial, 0);
  await camera.getByRole('button', { name: 'Tilt the view' }).click();
  await expect(camera.getByRole('button', { name: 'Look straight down' })).toHaveAttribute('aria-pressed', 'true', wait);
  await camera.getByRole('button', { name: 'Look straight down' }).click();
  await expect(camera.getByRole('button', { name: 'Tilt the view' })).toHaveAttribute('aria-pressed', 'false', wait);
  report.mapControls.camera = ['zoom in', 'zoom out', 'tilt', 'untilt'];

  const theme = toolbar.getByRole('button', { name: 'Map look' });
  await theme.click();
  const menu = page.getByRole('menu', { name: 'Map look' });
  await menu.getByRole('menuitemradio', { checked: false }).first().click();
  await theme.click();
  await expect(menu.getByRole('menuitemradio', { checked: true })).toHaveCount(1, wait);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden(wait);
  const layers = page.getByRole('region', { name: 'Data layers' });
  async function openLayers() {
    if (!(await layers.isVisible())) await page.getByRole('button', { name: 'Show data layers' }).click();
    const group = layers.getByRole('button', { name: /World data/ });
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
  }
  await openLayers();
  const cable = layers.getByRole('switch', { name: 'Submarine cables' });
  await expect(cable).toHaveAttribute('aria-checked', 'false', wait);
  const [cablesRead] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/world-map/layers/cables', wait),
    cable.click()
  ]);
  await expect(cable).toHaveAttribute('aria-checked', 'true', wait);
  const cableData = await cablesRead.json();
  assert.equal(cablesRead.status(), 200);
  assert.equal(cableData.attribution, 'Synthetic');
  assert.ok(cableData.cables.length > 0);
  await expect(layers.locator('[data-layer-id=worldCables]')).toHaveAttribute('data-health', 'ready', wait);
  report.mapControls.syntheticCableCount = cableData.cables.length;
  await shot('06-synthetic-map-controls');

  // Keep the operator's chosen map settings through the app's real local
  // Memory owner, then clear the device list and reopen the same saved view.
  const name = 'Synthetic packaged map settings';
  await toolbar.getByRole('button', { name: 'Situations' }).click();
  const views = page.getByRole('dialog', { name: 'Situations' });
  await views.getByRole('button', { name: 'Save map settings' }).click();
  await views.getByLabel('View name').fill(name);
  await views.getByRole('button', { name: 'Save current view' }).click();
  await expect(views.getByRole('status')).toHaveText('View saved and queued for Unified Memory.', wait);
  const record = async () => {
    const result = await page.evaluate(async name => {
      const query = new URLSearchParams({ query: name, limit: '10' });
      const response = await fetch('/api/world-memory/objects?' + query);
      if (!response.ok) throw Error('Memory search returned ' + response.status);
      return (await response.json()).objects || [];
    }, name);
    return result.find(object => String(object.displayLabel).includes(name) &&
      String(object.metadata?.originSourceId).startsWith('wm_app_data_world-map-views_'))?.id || null;
  };
  await expect.poll(record, wait).toBeTruthy();
  report.mapControls.savedViewRecordId = await record();
  await views.getByRole('button', { name: 'Close situations' }).click();
  await openLayers();
  await cable.click();
  await expect(cable).toHaveAttribute('aria-checked', 'false', wait);
  await page.evaluate(() => window.localStorage.removeItem('world-map-scenes-v1'));
  await toolbar.getByRole('button', { name: 'Situations' }).click();
  const saved = views.getByRole('article').filter({ hasText: name });
  await expect(saved).toBeVisible(wait);
  await shot('07-synthetic-map-view-from-memory');
  await saved.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(views.getByRole('status')).toHaveText('Restored ' + name + '. The map uses current provider images.', wait);
  await views.getByRole('button', { name: 'Close situations' }).click();
  await openLayers();
  await expect(cable).toHaveAttribute('aria-checked', 'true', wait);
  assert.equal(await record(), report.mapControls.savedViewRecordId);
  await shot('08-synthetic-map-view-restored');
  report.mapControls.savedViewReadFromMemory = true;
  report.mapControls.restoredLayer = 'Submarine cables';
  if (forceNoOverlay) {
    report.mapControls.deniedContextRequests = await page.evaluate(() => window.__overlayUnavailable ?? 0);
    assert.ok(report.mapControls.deniedContextRequests > 0, 'No WebGL2 context creation was attempted');
    await expect(page.locator('canvas[data-map-overlay]')).toHaveCount(0, wait);
    await expect(toolbar).toBeVisible(wait);
  }
  report.mapControls.state = 'passed';
}

try {
  executable = packagedExecutable();
  report.executable = path.basename(executable);
  for (const [label, run] of [['noticeAtlas', checkNoticeAtlas], ['mapControls', checkMapControls]]) {
    try { await run(); }
    catch (error) {
      report[label].state = 'failed';
      report.failed.push(label + ': ' + String(error?.message || error).slice(0, 1000));
      if (desktop) await shot(label + '-failure').catch(() => {});
    } finally {
      await stop().catch(error => report.failed.push(label + ' cleanup: ' + String(error.message)));
    }
  }
} catch (error) {
  report.failed.push(String(error?.message || error).slice(0, 1000));
} finally {
  await fs.writeFile(path.join(output, 'map.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
process.exitCode = report.failed.length || report.errors.length ? 1 : 0;
