import { expect, test } from '@playwright/test';

// An answer has no length limit (owner, 26 Dec 2026). A report of 600,000 characters, about 200 pages, streams, is shown whole and
// still scrolls. Synthetic text on the isolated fixture; expected numbers are the text this file makes.
const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
const SECTIONS = 400, paragraph = 'The synthetic harbour kept a steady count of ships through the week. '.repeat(21).trim();
const answer = Array.from({ length: SECTIONS }, (_, index) => `## Section ${index + 1}\n\n${paragraph}\n`).join('\n');

test('an answer of 600,000 characters streams, is whole and scrolls', async ({ page }) => {
  test.setTimeout(120_000);
  const chat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', title: 'Fixture', summary: '', turns: [], updatedAt: '2026-09-30T12:00:00Z' };
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/feed/run')) {
      const events = [...answer.match(/[^]{1,300}/g)!.map(text => ({ type: 'delta', text })), { type: 'completed', runId: 'fixture', state: 'completed', answer }];
      return route.fulfill({ contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event)).join('\n') + '\n' });
    }
    if (path.endsWith('/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [{ id: chat.projectId, name: 'Fixture', workspace: 'Global Feed' }], conversations: [] } : chat });
    if (path.includes('/conversations/')) return route.fulfill({ json: chat });
    return route.fulfill({ json: { ...engines, text: '', enabled: false } });
  });
  await page.addInitScript(() => { const all: number[] = (window as never as { __long: number[] }).__long = []; new PerformanceObserver(list => all.push(...list.getEntries().map(entry => entry.duration))).observe({ type: 'longtask' }); });
  await page.goto('/tests/e2e/fixtures/feed-research.html');
  await page.getByRole('button', { name: 'Toggle Ask Feed' }).click();
  await page.getByRole('textbox', { name: 'Research question' }).fill('Write the whole report');
  await page.evaluate(() => { (window as never as { __long: number[] }).__long.length = 0; });
  const started = Date.now(); await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.research-outcome-completed')).toHaveText('Completed', { timeout: 60_000 });
  const took = Date.now() - started, tasks = await page.evaluate(() => (window as never as { __long: number[] }).__long.slice());
  await expect(page.getByRole('heading', { name: `Section ${SECTIONS}`, exact: true })).toBeAttached();
  await expect(page.getByRole('heading', { name: 'Section 1', exact: true })).toBeAttached();
  const scroll = await page.getByRole('heading', { name: 'Section 1', exact: true }).evaluate(async heading => {
    let box: HTMLElement | null = heading.parentElement; while (box && !(box.scrollHeight > box.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (!box) return null;
    box.scrollTop = 0; const gaps: number[] = []; let last = performance.now();
    for (let frame = 0; frame < 90; frame++) { await new Promise(requestAnimationFrame); const now = performance.now(); gaps.push(now - last); last = now; box.scrollTop += 240; }
    gaps.shift(); gaps.sort((a, b) => a - b); return { moved: box.scrollTop, height: box.scrollHeight, middle: gaps[44], worst: gaps.at(-1)! };
  });
  console.log('long answer', JSON.stringify({ characters: answer.length, took, longest: Math.round(Math.max(0, ...tasks)), scroll }));
  expect(answer.length).toBeGreaterThan(580_000);
  expect(scroll!.moved).toBeGreaterThan(15_000);
  // Every frame of a scroll must stay near the rate of the screen; one slow frame while the browser lays out new text is allowed.
  expect(scroll!.middle).toBeLessThan(25);
  expect(scroll!.worst).toBeLessThan(200);
  expect(took).toBeLessThan(15_000);
});
