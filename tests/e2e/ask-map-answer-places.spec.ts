import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';

/** F-431: an Ask Map answer shows the places it names and cites. The page, the captured map and the research service are
 * the app's own; only the model is a stand-in that pages the map as the reported run did, and no address is read.
 * SYNTHETIC records. */
let child: ChildProcess, service = '';
test.beforeAll(async () => {
  child = spawn(process.execPath, ['--import', 'tsx', 'tests/e2e/fixtures/ask-map-answer-service.ts'], { stdio: ['ignore', 'pipe', 'inherit'] });
  service = await new Promise<string>((resolve, reject) => { child.once('exit', code => reject(Error(`The fixture service ended (${code}).`))); child.stdout!.on('data', data => { const port = /port (\d+)/.exec(String(data)); if (port) resolve(`http://127.0.0.1:${port[1]}`); }); });
});
test.afterAll(() => { child?.kill('SIGTERM'); });
const serve = (page: Page) => page.route('**/api/**', async route => {
  const request = route.request(), url = new URL(request.url());
  const answer = await fetch(service + url.pathname, { method: request.method(), headers: { 'content-type': 'application/json' }, ...(request.method() === 'GET' ? {} : { body: request.postData() ?? '{}' }) });
  await route.fulfill({ status: answer.status, contentType: answer.headers.get('content-type') || 'application/json', body: Buffer.from(await answer.arrayBuffer()) });
});

for (const look of ['blue', 'dark'] as const) test(`the places of an Ask Map answer are the ones it names and cites (${look})`, async ({ page }, info) => {
  test.setTimeout(120_000);
  await serve(page); const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/e2e/fixtures/ask-map-answer.html');
  if (look === 'dark') await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
  await page.getByRole('button', { name: 'Ask Map', exact: true }).click();
  const panel = page.locator('#world-map-research');
  await page.getByRole('button', { name: 'Expand research chat', exact: true }).click();
  await panel.getByRole('textbox', { name: 'Research question' }).fill('Which places have the most reporting?');
  await panel.getByRole('button', { name: 'Run research' }).click();

  const chips = page.getByRole('list', { name: 'Places in the answer' });
  await expect(chips.getByRole('button')).toHaveText([/^Kyiv\s*24$/, /^Gaza\s*18$/, /^Washington, DC\s*6$/, /^Lagos\s*6$/, /^M 5\.1/], { timeout: 20_000 });
  expect((await (await fetch(service + '/pages')).json()).largest, 'every map page fits in one tool result').toBeLessThan(64_000);
  // The cards on the globe: the same places, each with the place and the source; the earthquake has its layer's symbol.
  const cards = page.locator('.askv-callout:not([hidden])');
  await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(3);
  const lines = await cards.locator('small').allTextContents();
  expect(lines.some(line => line === 'Kyiv · Reuters')).toBe(true); expect(lines.join(' ')).not.toMatch(/road cameras/i);
  await expect(page.locator('.askv-callout', { hasText: 'M 5.1' }).locator('svg.lucide-newspaper')).toHaveCount(0);
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath(`ask-map-answer-${look}.png`) });
  await chips.getByRole('button', { name: /Gaza/ }).click();
  await expect(page.getByTestId('map-action')).toHaveText(/"map-focus","lat":31\.5/);

  // Details: the same step is one row with its count.
  await page.getByRole('button', { name: 'Read the full answer' }).click();
  await panel.getByRole('button', { name: 'All steps and sources' }).click();
  const steps = panel.locator('.research-activity-row');
  await expect(steps.filter({ hasText: "Read the map's reports (3 times)" })).toHaveCount(1);
  const names = await steps.locator('strong + small').allTextContents(); expect(new Set(names).size).toBe(names.length);
  // Citations: what the app can say when a site refuses programs.
  await panel.getByRole('region', { name: 'Sources', exact: true }).getByRole('button', { name: /\d+ sources?/ }).click();
  const checks = panel.getByRole('region', { name: 'Citation checks' });
  await expect(checks).toContainText(/sites do not answer checks \(the app keeps \d of them\)/, { timeout: 15_000 });
  await expect(checks).toContainText('with the publisher’s text');
  await expect(checks).not.toContainText('refused');
  await checks.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath(`ask-map-checks-${look}.png`) });
  expect(errors).toEqual([]);
});

test('the reasoning slider stands at the level its label names', async ({ page }, info) => {
  await serve(page);
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.goto('/tests/e2e/fixtures/ask-map-answer.html');
  await page.getByRole('button', { name: 'Ask Map', exact: true }).click();
  const trigger = page.locator('#world-map-research').getByRole('button', { name: 'Model and reasoning picker' });
  await expect(trigger).toContainText('Fixture model · medium'); await trigger.click();
  const rail = page.locator('.research-effort-rail'), slider = rail.getByRole('slider'), value = page.locator('.research-reasoning-value');
  await expect(value).toHaveText('medium');
  await page.waitForTimeout(400);
  const levels = ['low', 'medium', 'high', 'max'];
  await slider.focus(); await slider.press('Home');
  for (const [index, level] of levels.entries()) {
    await expect(value).toHaveText(level); await expect(slider).toHaveAttribute('aria-valuetext', level); await expect(trigger).toContainText(level);
    // The thumb is 28 px wide: its centre goes from 14 px to 14 px before the end, and the dot of the level is under it.
    const off = await rail.evaluate((node, at) => { const box = node.getBoundingClientRect(), input = node.querySelector('input')!, dot = node.querySelectorAll('i')[at].getBoundingClientRect();
      return dot.left + dot.width / 2 - box.left - (14 + (box.width - 28) * (Number(input.value) / Number(input.max))); }, index);
    expect(Math.abs(off)).toBeLessThan(0.6);
    if (level === 'high') await page.screenshot({ path: info.outputPath('reasoning-high.png') });
    await slider.press('ArrowRight');
  }
  // A click on a dot chooses that dot's level.
  const box = (await rail.boundingBox())!;
  await page.mouse.click(box.x + 14 + (box.width - 28) / 3, box.y + 14); await expect(value).toHaveText('medium');
});
