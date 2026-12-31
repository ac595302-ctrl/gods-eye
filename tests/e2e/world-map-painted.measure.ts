import { test, expect } from '@playwright/test';
import sharp from 'sharp';

// Composited screencast frames are sampled and may be coalesced. These are changed-pixel
// latencies and observed gaps in a browser fixture, never a native presentation FPS claim.
type Frame = { at: number; png: Buffer };
const phases = ['open', 'drag', 'zoom', 'scroll'] as const;
const round = (n: number) => Math.round(n * 10) / 10;
const minimumDelta = 20, minimumPercent = 3;

function summarize(changed: number[], start: number) {
  const gaps = changed.slice(1).map((t, index) => round(t - changed[index])).sort((a, b) => a - b);
  const percentile = (p: number) => gaps.length ? gaps[Math.ceil(gaps.length * p) - 1] : null;
  return { firstChangedMs: changed.length ? round(changed[0] - start) : null, changed: changed.length,
    spanMs: changed.length ? round(changed.at(-1)! - changed[0]) : null, p50GapMs: percentile(.5), p95GapMs: percentile(.95),
    worstGapMs: percentile(1), gapsOver50Ms: gaps.filter(n => n > 50).length };
}

async function changes(frames: Frame[], start: number, end: number, feed: boolean) {
  const baseline = frames.filter(frame => frame.at < start).at(-1);
  const samples = frames.filter(frame => frame.at >= start && frame.at <= end);
  if (!baseline || !samples.length) throw Error('No compositor frames bracketed this input.');
  const { width, height } = await sharp(baseline.png).metadata();
  if (!width || !height) throw Error('Missing screencast dimensions.');
  // Ignore the button, cursor and unrelated panes. Decode only after the capture has stopped.
  const crop = { left: Math.floor(width * (feed ? .76 : .36)), top: Math.floor(height * .37),
    width: Math.floor(width * (feed ? .21 : .28)), height: Math.floor(height * .25) };
  const pixels = (frame: Frame) => sharp(frame.png).extract(crop).greyscale().raw().toBuffer();
  let prior = await pixels(baseline);
  const changed: number[] = [], substantial: number[] = [];
  const threshold = Math.ceil(prior.length * minimumPercent / 100);
  for (const sample of samples) {
    const next = await pixels(sample);
    if (prior.equals(next)) continue;
    changed.push(sample.at);
    // Small animated symbols can keep changing while the camera is stationary. Also measure
    // adjacent frames where a visible part of the graticule or several lines of text move.
    let count = 0;
    for (let i = 0; i < next.length; i++) {
      if (Math.abs(next[i] - prior[i]) < minimumDelta) continue;
      if (++count >= threshold) { substantial.push(sample.at); break; }
    }
    prior = next;
  }
  if (!changed.length) throw Error('No changed pixels reached the measured region.');
  return { ...summarize(changed, start), samples: samples.length, substantial: summarize(substantial, start) };
}

test('synthetic globe first and repeat painted motion', async ({ page }, info) => {
  const { rate, mode } = info.project.metadata;
  const origin = 'http://127.0.0.1:4329';
  const cameras = Array.from({ length: 900 }, (_, i) => ({ id: 'fixture-' + i, commonName: 'Camera ' + i,
    lat: -45 + (i % 30) * 3, lon: -165 + Math.floor(i / 30) * 11, additionalProperties: [] }));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/tfl/Place/Type/JamCam') return route.fulfill({ json: cameras });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { items: [], records: [], objects: [], status: 'fixture' } });
    return route.continue();
  });
  const cdp = await page.context().newCDPSession(page);
  // Use the same glyph overlay as the populated globe checks. Construct has a separate renderer.
  await page.addInitScript(() => localStorage.setItem('world-map-theme-v2', 'ops'));
  const frames: Frame[] = [];
  let bytes = 0, overflow = false;
  cdp.on('Page.screencastFrame', frame => {
    void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
    if (!frame.metadata.timestamp || overflow) return;
    if (frames.length >= 240 || (bytes += frame.data.length) > 24 * 1024 * 1024) { overflow = true; return; }
    frames.push({ at: frame.metadata.timestamp * 1000, png: Buffer.from(frame.data, 'base64') });
  });
  try {
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    await page.goto(origin + '/tests/e2e/fixtures/world-map-painted.html');
    const open = page.getByRole('button', { name: 'Open synthetic map' });
    await expect(open).toBeVisible();
    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return 'no-webgl2';
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const result = !info ? 'unknown' : /swiftshader|software|llvmpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) ? 'software' : 'accelerated';
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return result;
    });
    if (mode === 'software') expect(renderer).not.toBe('accelerated');
    for (const pass of ['first', 'repeat']) {
      frames.length = bytes = 0;
      await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 480, maxHeight: 320 });
      await open.focus();
      await expect.poll(() => frames.length).toBeGreaterThan(0);
      await open.click();
      const map = page.locator('[data-motion-map]');
      await expect(map).toBeVisible();
      const drawn = page.locator('[data-drawn-records]');
      await expect.poll(() => drawn.getAttribute('data-drawn-records').then(Number), { timeout: 12_000 }).toBeGreaterThan(10);
      const total = Number(await drawn.getAttribute('data-drawn-records'));
      await page.mouse.move(400, 400);
      await page.waitForTimeout(300);
      await page.mouse.down();
      for (let i = 1; i <= 16; i++) { await page.mouse.move(400 + i * 12, 400); await page.waitForTimeout(16); }
      await page.mouse.up();
      await page.waitForTimeout(300);
      for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -42); await page.waitForTimeout(20); }
      await page.waitForTimeout(350);
      const list = page.locator('.map-geo-scroll');
      await list.hover();
      await page.waitForTimeout(150);
      for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 70); await page.waitForTimeout(20); }
      await page.waitForTimeout(350);
      await cdp.send('Page.stopScreencast');
      expect(overflow).toBe(false);
      expect(await list.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
      const starts = await page.evaluate(() => (window as unknown as { motionStart: Record<string, number> }).motionStart);
      const timings: Record<string, unknown> = {};
      for (const [i, phase] of phases.entries()) {
        expect(starts[phase], phase).toBeGreaterThan(0);
        timings[phase] = await changes(frames, starts[phase], starts[phases[i + 1]] ?? Infinity, phase === 'scroll');
      }
      console.log('SYNTHETIC_MAP_PAINT ' + JSON.stringify({ pass, mode, renderer, rate, stories: 420,
        cameras: cameras.length, drawn: total, minimumDelta, minimumPercent, timings }));
      await page.getByRole('button', { name: 'Close synthetic map' }).click();
      await expect(map).toHaveCount(0);
    }
  } finally {
    frames.length = 0;
    await cdp.send('Page.stopScreencast').catch(() => {});
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
    await cdp.detach();
  }
});
