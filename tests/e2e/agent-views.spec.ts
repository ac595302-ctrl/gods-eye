import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';

// SYNTHETIC: the Codex and OpenCode views on a mock transport that replays schema-shaped native frames through the
// production adapters. No engine process, provider or model call. Captures are browser fixture captures.
const out = (info: TestInfo, name: string) => { const dir = process.env.AGENT_VIEWS_OUT; if (dir) { fs.mkdirSync(dir, { recursive: true }); return path.join(dir, name); } return info.outputPath(name); };
async function isolate(page: Page) {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: { error: 'Not available in this fixture.' } }) : route.continue();
  });
  return errors;
}
const calls = (page: Page) => page.evaluate(() => window.agentFixture.calls.slice());

test('Long Codex chat titles stay reachable and the floating chat list can close and reopen at any width', async ({ page }, info) => {
  const errors = await isolate(page);
  const title = 'Harbor notice, score 72 of 100 (based on local review rules). Explain the port closures and check the available reports.';
  const prompt = `${title}\n\nCheck the source details and explain what the alert means before proposing any action.`;
  await page.setViewportSize({ width: 700, height: 625 });
  await page.goto(`/tests/e2e/fixtures/agent-views.html?engine=codex&sidebar=off&example=1&exampleTitle=${encodeURIComponent(title)}`);
  const list = page.getByRole('navigation', { name: 'Codex chats' });
  const show = page.getByRole('button', { name: 'Show the chats' });
  const hide = page.getByRole('button', { name: 'Hide the chats' });
  await expect(list).toBeHidden();
  await show.click();
  await expect(list).toBeVisible();
  const row = list.getByRole('button', { name: new RegExp(`^${title.slice(0, 15)}`) });
  await expect(row).toHaveAttribute('title', title);
  await expect(row).not.toContainText(title);
  await page.screenshot({ path: out(info, 'codex-long-title-drawer-700.png') });
  await row.click();
  await expect(list).toBeHidden();
  await expect(show).toBeVisible();

  const thread = page.getByRole('log', { name: 'Codex conversation' });
  const fullTitle = page.locator('.agent-title');
  await expect(fullTitle).toBeVisible();
  await expect(fullTitle.locator('h2')).toHaveText('Harbor notice, score 72 of 100');
  await fullTitle.locator('summary').click();
  await expect(fullTitle.locator('.agent-title-full')).toHaveText(title);
  await expect(fullTitle.locator('.agent-title-full')).toBeVisible();
  await page.screenshot({ path: out(info, 'codex-long-title-full-700.png') });
  await page.keyboard.press('Escape');
  await expect(fullTitle).not.toHaveAttribute('open', '');
  await thread.evaluate(element => { element.scrollTop = 0; });
  await expect(thread.getByText(prompt, { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message Codex' })).toBeVisible();
  expect(await thread.evaluate(element => ({ scroll: element.scrollWidth <= element.clientWidth + 1, height: element.clientHeight }))).toEqual({ scroll: true, height: expect.any(Number) });
  expect((await thread.boundingBox())!.height).toBeGreaterThan(100);
  await page.screenshot({ path: out(info, 'codex-long-title-thread-700.png') });
  await thread.getByRole('button', { name: /^Worked for/ }).click();
  await thread.getByRole('button', { name: /^Ran the tests/ }).click();
  await expect(thread.getByText('14 tests, 14 passed in 3.1 s', { exact: false })).toBeVisible();
  await page.screenshot({ path: out(info, 'codex-long-title-tools-700.png') });
  await show.click();
  await list.getByRole('button', { name: 'Close the chats' }).click();
  await expect(show).toBeFocused();

  // Wide collapse is an independent preference. Temporary narrow navigation does not change it.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(list).toBeVisible();
  await hide.click();
  await expect(list).toBeHidden();
  await page.screenshot({ path: out(info, 'codex-long-title-collapsed-1440.png') });
  await page.setViewportSize({ width: 700, height: 625 });
  await show.click();
  await list.getByRole('button', { name: 'Close the chats' }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(list).toBeHidden();
  await page.reload();
  await expect(list).toBeHidden();
  await show.click();
  await expect(list).toBeVisible();
  await row.click();
  await expect(thread).toBeVisible();
  await page.screenshot({ path: out(info, 'codex-long-title-reopened-1440.png') });
  expect((await calls(page)).filter(call => /^(send|create|compact|interrupt)/.test(call))).toEqual([]);
  expect(errors).toEqual([]);
});

test('Codex view: reachable from External Apps, streams one turn, pauses for an approval and a question, reviews the diff', async ({ page }, info) => {
  const errors = await isolate(page);
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/tests/e2e/fixtures/agent-views.html?engine=codex');
  const tab = page.getByRole('tab', { name: /Codex/ });
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(tab).toHaveAttribute('title', "Codex: ready");
  await expect(page.getByRole('tab', { name: /OpenCode/ })).toHaveAttribute('title', 'OpenCode: not checked');
  // The six provider cards keep their width: the agent tabs sit in the compact group beside Agent access.
  await expect(page.locator('.external-provider-tabs [role="tab"]')).toHaveCount(6);
  await expect(page.getByRole('navigation', { name: 'Codex chats' })).toContainText('No chats yet');
  // The opening page has its own card for this, so the foot of the list does not say it again.
  await expect(page.getByRole('button', { name: /Add a project folder/ })).toHaveCount(1);
  // A new chat only looks and answers; the other two choices need a project folder first.
  await page.getByRole('button', { name: 'What Codex may do: Read only' }).click();
  const may = page.getByRole('menu', { name: 'What Codex may do: Read only' });
  await expect(may.getByRole('menuitemradio', { name: /Read only/ })).toHaveAttribute('aria-checked', 'true');
  await expect(may.getByRole('menuitemradio', { name: /Ask me each time/ })).toBeDisabled();
  await expect(may.getByRole('menuitemradio', { name: /Work in its copy/ })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(may).toHaveCount(0);
  // Opening the view loads status and the index only; no send, create or engine run.
  expect((await calls(page)).filter(call => /^(send|create|compact|interrupt)/.test(call))).toEqual([]);
  await page.screenshot({ path: out(info, 'codex-empty-1440.png') });

  const composer = page.getByRole('textbox', { name: 'Message Codex' });
  await composer.fill('Draft a morning feed digest automation.');
  await composer.press('Enter');
  const log = page.getByRole('log', { name: 'Codex conversation' });
  await expect(log.getByText('Draft a morning feed digest automation.')).toBeVisible();
  const approval = page.getByRole('group', { name: /Change|Apply file changes/ }).filter({ hasText: 'wants to' });
  await expect(approval.getByRole('button', { name: 'Yes, once' })).toBeVisible();
  await expect(log.getByRole('button', { name: /^Working/ })).toBeVisible();
  // The steps in plain words; a press shows each one with its details.
  const work = log.locator('[data-kind="work"]').first();
  await expect(work).toContainText('Looked in your records once');
  await expect(work).toContainText(/Change[ds] feedDigest\.ts and digest\.md/);
  await work.getByRole('button', { name: /^Working/ }).click();
  await expect(work).toContainText('Looked in Memory: morning digest');
  await expect(work).not.toContainText('{');
  await work.getByRole('button', { name: /^Plan: 1 of 3 steps done/ }).click();
  await expect(work).toContainText('Read the feed categories in scope');
  await work.getByRole('button', { name: /^Ran rg/ }).click();
  await expect(work).toContainText('export const DIGEST_LIMIT = 20;');
  // The turn waits: no answer is drawn while the approval is pending.
  await expect(log.locator('[data-kind="assistant"]')).toHaveCount(0);
  await page.screenshot({ path: out(info, 'codex-approval-1440.png') });
  await approval.getByRole('button', { name: 'Yes, once' }).click();
  await expect(approval).toContainText('You said yes.');

  const question = page.getByRole('group', { name: /^Question from/ });
  await expect(question.getByRole('button', { name: 'Send the answer' })).toBeDisabled();
  await question.getByRole('button', { name: /07:00 daily/ }).click();
  await question.getByRole('button', { name: 'Send the answer' }).click();
  await expect(question).toContainText('You answered.');
  await expect(log.locator('[data-kind="assistant"]')).toContainText('waits for your consent in the automation review before it runs.');
  await expect(log.getByRole('button', { name: /^Working/ })).toHaveCount(0);
  const sent = await calls(page);
  expect(sent).toContain('create codex {"access":"read"}');
  expect(sent.find(call => call.startsWith('send codex'))).toMatch(/^send codex codex-session-1 codex-fixture-large medium default Draft a morning feed digest automation\.$/);
  expect(sent).toContain('reply codex 71 {"decision":"approve"}');
  expect(sent).toContain('reply codex 81 {"answers":{"when":["07:00 daily"]}}');
  await expect(page.getByRole('navigation', { name: 'Codex chats' }).getByRole('button', { name: /^Draft a morning feed digest/ })).toHaveAttribute('aria-current', 'page');

  // Slash command: /compact goes to the engine; the notice comes back through the adapter.
  await composer.fill('/comp');
  await expect(page.getByRole('listbox', { name: 'Commands' })).toContainText('/compact');
  await composer.press('Enter');
  await expect(log.getByText('The chat was shortened to free context.')).toBeVisible();
  expect(await calls(page)).toContain('compact codex codex-session-1');

  // Narrow: the list becomes a sheet.
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(page.getByRole('navigation', { name: 'Codex chats' })).toBeHidden();
  await page.screenshot({ path: out(info, 'codex-thread-760.png') });
  await page.getByRole('button', { name: 'Show the chats' }).click();
  await expect(page.getByRole('navigation', { name: 'Codex chats' })).toBeVisible();
  await page.screenshot({ path: out(info, 'codex-threads-sheet-760.png') });
  expect(errors).toEqual([]);
});

test('Review: changes that wait are kept or undone for the version that was seen, with notes, terminal, preview and files', async ({ page }, info) => {
  const errors = await isolate(page);
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/tests/e2e/fixtures/agent-views.html?engine=codex&example=1');
  const list = page.getByRole('navigation', { name: 'Codex chats' });
  await expect(list.getByRole('button', { name: /^Add a night mode Waits for your yes/ })).toBeVisible();
  await expect(list.getByRole('button', { name: /^Read the week's alerts Working, 4 min/ })).toBeVisible();
  await expect(list.getByRole('button', { name: /^Fix the wind arrows Done, 2 files/ })).toBeVisible();
  await list.getByRole('button', { name: /^Add a night mode/ }).click();
  const log = page.getByRole('log', { name: 'Codex conversation' });
  for (const line of ['Worked for 2 min 10 s', 'Read 6 files', 'Changed colors.css and page.js', 'Ran the tests: 14 passed']) await expect(log.getByText(line)).toBeVisible();
  await page.screenshot({ path: out(info, 'codex-chat-1440.png') });
  const request = log.getByRole('group', { name: 'Run a command' });
  await expect(request.getByRole('button')).toHaveText(['Run once', 'Always here', 'No']);
  await page.getByRole('button', { name: 'Review 2 files' }).click();
  const review = page.getByRole('region', { name: 'Review changes' });
  await expect(review).toContainText('2 files, in a copy of Weather page');
  await expect(review).toContainText('gods-eye/add-a-night-mode');
  await expect(review.locator('[data-line="add"]')).toHaveCount(4);
  await review.getByRole('button', { name: /^Line 3, added/ }).click();
  await review.getByRole('textbox', { name: 'Note on line 3' }).fill('Make the night text a little softer.');
  await page.screenshot({ path: out(info, 'codex-review-1440.png') });
  // The terminal starts with the first command, not with the view.
  expect((await calls(page)).filter(call => call.startsWith('terminal'))).toEqual([]);
  await review.getByRole('textbox', { name: 'Command' }).fill('npm test');
  await review.getByRole('textbox', { name: 'Command' }).press('Enter');
  await expect(review.getByText('All tests passed')).toBeVisible();
  await review.getByRole('tab', { name: 'Files' }).click();
  expect(await calls(page)).toContain('terminal-close');
  await review.getByRole('button', { name: 'index.html' }).click();
  await expect(review.locator('iframe')).toHaveAttribute('sandbox', '');
  await review.getByRole('button', { name: 'Keep colors.css' }).click();
  await expect(review).toContainText('1 file, in a copy of Weather page');
  expect((await calls(page)).find(call => call.startsWith('decide'))).toMatch(/ keep colors\.css@v-colors\.css$/);
  await page.setViewportSize({ width: 760, height: 950 });
  await page.screenshot({ path: out(info, 'codex-review-760.png') });
  await review.getByRole('button', { name: 'Back to the chat' }).click();
  await request.getByRole('button', { name: 'No', exact: true }).click();
  await expect(request).toContainText('You said no.');
  expect(await calls(page)).toContain('reply codex e-ask {"decision":"decline"}');
  expect(errors).toEqual([]);
});

test('OpenCode view: Build and Plan switch, stop while running, decline a permission, narrow width', async ({ page }, info) => {
  const errors = await isolate(page);
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/tests/e2e/fixtures/agent-views.html?engine=opencode&seed=8');
  await expect(page.getByRole('tab', { name: /OpenCode/ })).toHaveAttribute('aria-selected', 'true');
  const list = page.getByRole('navigation', { name: 'OpenCode chats' });
  // Where the models come from (owner, 21 Dec 2026: the long model list repeated the picker): the source in use, a
  // source to use, and the steps for one that is not set up.
  const sources = page.getByRole('list', { name: 'Model sources' }), source = (name: string) => sources.getByRole('listitem').filter({ hasText: name });
  await expect(source('OpenRouter')).toContainText('In use');
  await expect(source('OpenCode Zen, paid')).toContainText('1 model, billed by OpenCode');
  await source('OpenCode Go').getByRole('button', { name: 'Set up' }).click();
  await expect(source('OpenCode Go').getByRole('button', { name: 'Copy opencode auth login' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Projects' })).toBeVisible();
  await page.screenshot({ path: out(info, 'opencode-opening-1440.png'), fullPage: true });
  await list.getByRole('button', { name: /^Morning digest automation/ }).click();
  const log = page.getByRole('log', { name: 'OpenCode conversation' });
  await expect(log.locator('[data-kind="assistant"]')).toHaveCount(4);
  const composer = page.getByRole('textbox', { name: 'Message OpenCode' });
  const planned = page.getByRole('button', { name: 'Plan first', exact: true });
  await expect(planned).toHaveCount(0);
  await composer.focus();
  await composer.press('Shift+Tab');
  await expect(planned).toHaveAttribute('aria-pressed', 'true');
  await composer.fill('List the automations that read the feed.');
  await composer.press('Enter');
  const permission = page.getByRole('group', { name: 'Allow edit' });
  await expect(permission).toContainText('src/features/automation/runtime/feedDigest.ts');
  await expect(log.locator('[data-kind="work"]').first()).toContainText('Plan: 1 of 2 steps done');
  await page.screenshot({ path: out(info, 'opencode-permission-1440.png') });
  await permission.getByRole('button', { name: 'No', exact: true }).click();
  await expect(permission).toContainText('You said no.');
  expect(await calls(page)).toContain('reply opencode per_1 {"decision":"decline"}');
  // The question pauses the turn; Escape in the composer stops it.
  await expect(page.getByRole('group', { name: /^Question from/ })).toBeVisible();
  await composer.press('Escape');
  await expect(log.getByText('You stopped it.')).toBeVisible();
  await expect(page.getByRole('group', { name: /^Question from/ })).toContainText('Skipped.');
  await expect(page.getByRole('group', { name: /^Question from/ }).getByRole('button', { name: 'Send the answer' })).toHaveCount(0);
  expect((await calls(page)).find(call => call.startsWith('send opencode'))).toMatch(/ plan List the automations/);
  expect(await calls(page)).toContain(`interrupt opencode ${(await calls(page)).find(call => call.startsWith('send opencode'))!.split(' ')[2]}`);
  await page.screenshot({ path: out(info, 'opencode-stopped-1440.png') });

  await page.setViewportSize({ width: 680, height: 900 });
  await page.screenshot({ path: out(info, 'opencode-thread-680.png') });
  expect(errors).toEqual([]);
});

test('Unavailable engine, interrupted stream and a refused send are stated, not hidden', async ({ page }, info) => {
  const errors = await isolate(page);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/tests/e2e/fixtures/agent-views.html?engine=codex&state=unavailable');
  await expect(page.getByRole('alert').filter({ hasText: 'Codex is not available here' })).toContainText('not installed on this computer');
  await expect(page.getByRole('tab', { name: /Codex/ })).toHaveAttribute('title', 'Codex: unavailable');
  await page.screenshot({ path: out(info, 'codex-unavailable-1280.png') });

  await page.goto('/tests/e2e/fixtures/agent-views.html?engine=codex&state=offline&seed=4');
  await page.getByRole('navigation', { name: 'Codex chats' }).getByRole('button', { name: /^Morning digest automation/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The connection to Codex was interrupted' })).toBeVisible();
  await expect(page.getByRole('log', { name: 'Codex conversation' }).locator('[data-kind="user"]')).toHaveCount(2);
  await page.evaluate(() => window.agentFixture.setOffline(false));
  await page.getByRole('button', { name: 'Connect again' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The connection to Codex was interrupted' })).toHaveCount(0);
  await page.screenshot({ path: out(info, 'codex-reconnected-1280.png') });

  await page.goto('/tests/e2e/fixtures/agent-views.html?engine=opencode&state=fail');
  const composer = page.getByRole('textbox', { name: 'Message OpenCode' });
  await composer.fill('Hello');
  await composer.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'The engine refused the turn (fixture failure).' })).toBeVisible();
  await expect(composer).toHaveValue('Hello');
  await page.screenshot({ path: out(info, 'opencode-send-failed-1280.png') });
  expect(errors).toEqual([]);
});

test('Memory: 200 messages, live streaming and 10 session switches stay inside the design targets', async ({ page }, info) => {
  test.setTimeout(120_000);
  await isolate(page);
  await page.setViewportSize({ width: 1440, height: 950 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(150); await cdp.send('HeapProfiler.collectGarbage'); const { metrics } = await cdp.send('Performance.getMetrics'); return Math.round((metrics.find(metric => metric.name === 'JSHeapUsedSize')?.value || 0) / 1024); };
  const nodes = () => page.evaluate(() => ({ transcript: document.querySelectorAll('.agent-transcript *').length, page: document.querySelectorAll('*').length }));
  await page.goto('/tests/e2e/fixtures/agent-views.html?engine=codex&seed=200');
  await expect(page.getByRole('navigation', { name: 'Codex chats' }).getByRole('button', { name: /^Morning digest automation/ })).toBeVisible();
  const baselineHeap = await heap(), baselineNodes = await nodes();
  await page.getByRole('navigation', { name: 'Codex chats' }).getByRole('button', { name: /^Morning digest automation/ }).click();
  const log = page.getByRole('log', { name: 'Codex conversation' });
  await expect(log.locator('[data-kind="assistant"]').last()).toBeVisible();
  await page.waitForTimeout(400);
  const openedNodes = await nodes(), openedHeap = await heap();
  // Scroll through the whole history and back: the window must stay bounded, not grow with what was seen.
  await log.evaluate(element => { element.scrollTop = 0; });
  await page.waitForTimeout(300);
  await log.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await page.waitForTimeout(300);
  const scrolledNodes = await nodes();
  const mounted = await log.locator('.agent-row').count();

  await page.evaluate(() => { (window as unknown as { longTasks: number[] }).longTasks = []; new PerformanceObserver(list => { for (const entry of list.getEntries()) (window as unknown as { longTasks: number[] }).longTasks.push(Math.round(entry.duration)); }).observe({ type: 'longtask', buffered: false }); });
  const id = await page.evaluate(() => window.agentFixture.calls.find(call => call.startsWith('open codex'))!.split(' ')[2]);
  const started = Date.now();
  await page.evaluate(sessionId => window.agentFixture.stream('codex', sessionId, 100), id);
  const streamMs = Date.now() - started;
  await page.waitForTimeout(300);
  const longTasks = await page.evaluate(() => (window as unknown as { longTasks: number[] }).longTasks);
  const streamedNodes = await nodes(), streamedHeap = await heap();
  const itemsInMemory = await page.evaluate(() => document.querySelector('.agent-transcript .agent-older')?.textContent || '');

  const list = page.getByRole('navigation', { name: 'Codex chats' });
  const cycleHeaps: number[] = [];
  for (let cycle = 0; cycle < 10; cycle++) {
    await list.getByRole('button', { name: /^Cyber watch schedule/ }).click();
    await expect(log.locator('[data-kind="user"]')).toHaveCount(3);
    await list.getByRole('button', { name: /^Morning digest automation/ }).click();
    await expect(log.locator('[data-kind="assistant"]').last()).toBeVisible();
    cycleHeaps.push(await heap());
  }
  const result = { label: 'Browser fixture (Vite dev server, React development build), Chrome via Playwright; SYNTHETIC mock transport',
    viewport: '1440x950', baseline: { heapKiB: baselineHeap, nodes: baselineNodes },
    opened200: { heapKiB: openedHeap, heapAddedKiB: openedHeap - baselineHeap, nodes: openedNodes, rowsMounted: mounted, afterFullScroll: scrolledNodes },
    streamed200More: { durationMs: streamMs, longTasksOver50ms: longTasks, heapKiB: streamedHeap, nodes: streamedNodes, droppedNotice: itemsInMemory },
    tenSwitchCycles: { heapKiB: cycleHeaps, firstToLastChangePercent: Math.round((cycleHeaps.at(-1)! - cycleHeaps[0]) / cycleHeaps[0] * 1000) / 10 } };
  fs.writeFileSync(out(info, 'memory-200-messages.json'), JSON.stringify(result, null, 2));
  await page.screenshot({ path: out(info, 'codex-200-messages-1440.png') });
  expect(openedNodes.transcript).toBeLessThanOrEqual(1500);
  expect(scrolledNodes.transcript).toBeLessThanOrEqual(1500);
  expect(streamedNodes.transcript).toBeLessThanOrEqual(1500);
  expect(openedHeap - baselineHeap).toBeLessThanOrEqual(15 * 1024);
  expect(Math.abs(cycleHeaps.at(-1)! - cycleHeaps[0]) / cycleHeaps[0]).toBeLessThanOrEqual(0.10);
});
