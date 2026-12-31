import { expect, test, type Page } from '@playwright/test';
import { intelExperts, intelPlace, intelPlan, intelStep, openIntelStep, setDeepThink } from './helpers/intelBar';
// The Workflow page of Intel Search (owner, 23 Dec 2026). Synthetic data; no model runs.
const models = [{ id: 'gpt-6.3-sol', name: 'GPT-6.3-Sol', efforts: ['medium', 'high'], defaultEffort: 'medium' }, { id: 'gpt-6-luna', name: 'GPT-6-Luna', efforts: ['low', 'xhigh', 'max'], defaultEffort: 'low' }];
let runs = 0;
test.beforeEach(async ({ page }) => {
  runs = 0;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname; if (!path.startsWith('/api/')) return route.continue();
    if (path.endsWith('/feed/run')) runs++;
    return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } }, projects: [], conversations: [], goal: null, note: 'Fixture only', text: '', enabled: false, items: [], servers: [], tools: [], sources: [], automations: [] } });
  });
});
const open = async (page: Page, width = 1440, height = 900) => { await page.setViewportSize({ width, height }); await page.goto('/tests/e2e/fixtures/intel-search.html'); await intelPlace(page, 'Workflow').click(); await expect(page.getByRole('region', { name: 'Prompt workflow editor' })).toBeVisible(); };
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('gods-eye:intel-prompt-graph:v1')!));

const cards = (page: Page) => page.getByRole('list', { name: 'Steps of the research' }).getByRole('button', { name: /^Step \d+: / });
const reads = async (page: Page) => (await cards(page).evaluateAll(all => all.map(card => card.getAttribute('aria-label')))).map(label => label!.replace(/^Step \d+: /, ''));

test('the page reads from the question to the answer, and a step is added, moved, removed and put back', async ({ page }, info) => {
  await open(page);
  // Nothing has to be opened to see where the question goes and where the answer comes from (owner, 23 Dec 2026).
  await expect(page.getByRole('button', { name: /^Your question/ })).toBeInViewport(); await expect(page.getByText('The answer', { exact: true })).toBeInViewport();
  expect(await reads(page)).toEqual(['Plan', 'Find sources', 'Check the evidence']); await expect(page.getByText('Your next question uses these steps.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('workflow-first-look.png') });
  await page.getByRole('button', { name: 'Add a step after Find sources' }).click();
  // What can come here stands on the page and pushes the rest down: it covers no step.
  const below = await page.getByRole('region', { name: 'Add a step' }).evaluate(box => box.getBoundingClientRect().bottom); expect((await intelStep(page, 'Check the evidence').boundingBox())!.y).toBeGreaterThan(below);
  await page.getByRole('region', { name: 'Add a step' }).getByRole('button', { name: /Build the timeline/ }).click();
  expect(await reads(page)).toEqual(['Plan', 'Find sources', 'Build the timeline', 'Check the evidence']); await expect(intelStep(page, 'Build the timeline')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('What it must do')).toHaveValue(/Put the events in order/);
  await page.getByRole('button', { name: 'Beside “Find sources”' }).click(); await expect(page.getByText('It stands beside “Find sources”: neither waits for the other.')).toBeVisible();
  await intelStep(page, 'Build the timeline').click(); await page.waitForTimeout(300);
  const [left, right] = await Promise.all(['Find sources', 'Build the timeline'].map(name => intelStep(page, name).boundingBox())); expect(Math.abs(left!.y - right!.y)).toBeLessThan(2); expect(right!.x).toBeGreaterThan(left!.x + left!.width);
  await page.mouse.move(2, 2); await page.screenshot({ path: info.outputPath('workflow-side-by-side.png') });
  await openIntelStep(page, 'Build the timeline'); await page.getByRole('button', { name: 'Later', exact: true }).click(); await page.getByRole('button', { name: 'Later', exact: true }).click();
  expect(await reads(page)).toEqual(['Plan', 'Find sources', 'Check the evidence', 'Build the timeline']); await expect(page.getByRole('button', { name: 'Later', exact: true })).toHaveCount(0);
  await openIntelStep(page, 'Check the evidence'); await page.getByRole('button', { name: 'Remove this step' }).click(); expect(await reads(page)).toEqual(['Plan', 'Find sources', 'Build the timeline']);
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); expect(await reads(page)).toEqual(['Plan', 'Find sources', 'Check the evidence', 'Build the timeline']);
  await page.getByRole('button', { name: 'Save workflow', exact: true }).click(); const nodes = (await saved(page)).nodes as { id: string; dependsOn: string[] }[];
  expect(nodes.map(node => node.dependsOn)).toEqual([[], ['coordinator'], ['research'], ['verify']]); expect(runs).toBe(0);
});

test('a step is carried to a line and to the side of another step', async ({ page }, info) => {
  await open(page); await intelPlan(page, 'What happened when');
  await intelStep(page, 'Build the timeline').dragTo(page.locator('.plan-line').first()); expect(await reads(page)).toEqual(['Plan', 'Build the timeline', 'Find sources', 'Check the evidence']);
  await expect(page.getByText('“Build the timeline” has a new place.')).toBeVisible();
  await intelStep(page, 'Check the evidence').dragTo(intelStep(page, 'Find sources')); await page.waitForTimeout(300); await page.screenshot({ path: info.outputPath('workflow-carried.png') });
  const [left, right] = await Promise.all(['Find sources', 'Check the evidence'].map(name => intelStep(page, name).boundingBox())); expect(Math.abs(left!.y - right!.y)).toBeLessThan(2);
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); expect(await reads(page)).toEqual(['Plan', 'Build the timeline', 'Find sources', 'Check the evidence']);
});

test('a ready plan is one press, and the plan that the person saved is never lost', async ({ page }, info) => {
  await open(page); await expect(page.getByRole('radio', { name: 'Research plan', exact: true })).toHaveAttribute('aria-checked', 'true');
  await intelPlan(page, 'Full report'); await expect(page.getByLabel('Workflow name')).toHaveValue('Full report'); await expect(cards(page)).toHaveCount(6);
  await page.mouse.move(2, 2); await page.waitForTimeout(250); await page.screenshot({ path: info.outputPath('workflow-full-report.png') });
  await openIntelStep(page, 'Check the evidence'); await page.getByLabel('What it must do').fill('Name the weakest claim first.'); await page.getByLabel('Workflow name').fill('My report');
  await expect(page.getByRole('radio', { checked: true }).filter({ hasText: 'Full report' })).toHaveCount(0); await page.getByRole('button', { name: 'Save workflow', exact: true }).click();
  const mine = page.getByRole('radio', { name: 'My report', exact: true }); await expect(mine).toHaveAttribute('aria-checked', 'true');
  await intelPlan(page, 'Quick answer'); await expect(cards(page)).toHaveCount(2); await expect(mine).toHaveAttribute('aria-checked', 'false');
  await mine.click(); await expect(cards(page)).toHaveCount(6); await expect(page.getByRole('button', { name: 'Save workflow', exact: true })).toHaveCount(0); expect(runs).toBe(0);
});

test('each expert can have its own work, task, model and reasoning', async ({ page }, info) => {
  await open(page); await setDeepThink(page, true);
  await intelExperts(page);
  const team = page.getByRole('list', { name: 'The experts' }), rows = team.getByRole('listitem'); await expect(rows).toHaveCount(8);
  await page.getByRole('button', { name: 'One expert fewer' }).click(); await expect(rows).toHaveCount(7);
  await page.getByRole('group', { name: 'Working together' }).getByRole('button', { name: '4 at a time' }).click();
  await team.getByRole('button', { name: 'Work of expert 2' }).click(); await page.getByRole('menuitemradio', { name: /Look for mistakes/ }).click();
  await rows.nth(1).getByRole('button', { name: 'Give it a task' }).click(); await page.getByLabel('Task of expert 2').fill('Check every date against its first publisher.');
  await team.getByRole('button', { name: 'Model and reasoning of expert 2' }).click();
  await page.getByRole('button', { name: 'Choose model', exact: true }).click(); await page.getByRole('button', { name: /GPT-6\.3-Sol/ }).last().click(); await page.keyboard.press('Escape');
  await expect(rows.nth(1).getByRole('button', { name: 'Model and reasoning of expert 2' })).toContainText('GPT-6.3-Sol'); await expect(rows.nth(1).getByRole('button', { name: "Use the team's model" })).toBeVisible();
  await expect(rows.nth(0).getByRole('button', { name: 'Model and reasoning of expert 1' })).toContainText('GPT-6-Luna');
  await expect(page.getByText(/One question uses up to 10 model runs: 7 experts/)).toBeVisible();
  await page.getByRole('button', { name: 'Save workflow', exact: true }).click();
  const value = (await saved(page)).deepThink; expect(value).toMatchObject({ enabled: true, count: 7, concurrency: 4, model: 'gpt-6-luna', effort: 'xhigh' });
  expect(value.experts[1]).toEqual({ role: 'red-team-failure-auditor', task: 'Check every date against its first publisher.', model: 'gpt-6.3-sol', effort: 'medium' }); expect(value.experts[0]).toEqual({});
  await page.mouse.move(2, 2); await page.waitForTimeout(250); await page.screenshot({ path: info.outputPath('workflow-experts.png') });
  await page.reload(); await intelPlace(page, 'Workflow').click(); await expect(page.getByText(/GPT-6-Luna · xhigh, 1 with its own model/)).toBeVisible();
  await intelExperts(page); await expect(page.getByLabel('Task of expert 2')).toHaveValue('Check every date against its first publisher.');
  await page.getByRole('button', { name: 'Remove expert 2' }).click(); await expect(rows).toHaveCount(6); await expect(page.getByLabel(/^Task of expert/)).toHaveCount(0); expect(runs).toBe(0);
});

for (const [width, height] of [[1440, 900], [1000, 760], [390, 844]] as const) test(`the steps and the experts fit a window of ${width}`, async ({ page }, info) => {
  await open(page, width, height); await setDeepThink(page, true);
  for (const dark of [false, true]) {
    await page.evaluate(on => document.documentElement.classList.toggle('theme-dark', on), dark);
    await openIntelStep(page, 'Find sources'); await page.mouse.move(2, 2); await page.waitForTimeout(250); await page.screenshot({ path: info.outputPath(`step-${width}-${dark ? 'dark' : 'blue'}.png`) });
    await intelExperts(page); await page.mouse.move(2, 2); await page.waitForTimeout(250); await page.screenshot({ path: info.outputPath(`experts-${width}-${dark ? 'dark' : 'blue'}.png`) });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await intelPlan(page, 'Full report'); await page.waitForTimeout(250); await page.screenshot({ path: info.outputPath(`report-${width}.png`) });
  const out = await page.locator('.intel-workflow').evaluate(root => { const edge = root.getBoundingClientRect(); return [...root.querySelectorAll('button, textarea')].filter(node => { const box = node.getBoundingClientRect(); return box.width > 0 && getComputedStyle(node).visibility !== 'hidden' && (box.left < edge.left - 1 || box.right > edge.right + 1); }).map(node => node.getAttribute('aria-label') || node.textContent); });
  expect(out).toEqual([]);
});

/** Stands in for the model behind "Describe it": the test hands out one line at a time, then the end. */
type PlanTalk = { sent: { words: string; engine: string; model: string; effort: string; team: boolean; plan: { steps: { id: string }[] } }[]; line(line: object): void; end(lines: object[]): void; fail(error: string): void; stopped: number };
const planTalk = async (page: Page) => page.addInitScript(() => {
  const real = window.fetch.bind(window), pen = new TextEncoder(); let out: ReadableStreamDefaultController<Uint8Array>;
  const put = (line: object) => out.enqueue(pen.encode(`${JSON.stringify(line)}\n`));
  const talk: PlanTalk = (window as unknown as { talk: PlanTalk }).talk = { sent: [], stopped: 0, line: put, end(lines) { put({ type: 'end', lines }); out.close(); }, fail(error) { put({ type: 'error', error }); out.close(); } };
  window.fetch = async (url, init) => {
    if (!String(url instanceof Request ? url.url : url).includes('/api/intel/plan')) return real(url, init);
    talk.sent.push(JSON.parse(String(init!.body)));
    init!.signal!.addEventListener('abort', () => { talk.stopped++; try { out.error(new DOMException('Stopped', 'AbortError')); } catch { /* it had ended */ } });
    return new Response(new ReadableStream({ start(controller) { out = controller; } }), { headers: { 'Content-Type': 'application/x-ndjson' } });
  };
});
const PLAN = [{ type: 'plan', name: 'Port strike and coffee', lead: 'Settle the weeks and the price.' }, { type: 'step', row: 1, role: 'discovery-search-scout', name: 'Find the port reports', task: 'Find the reports of the port.' },
  { type: 'step', row: 1, role: 'data-document-analyst', name: 'Read the price tables', task: 'Take the prices out of the tables.' }, { type: 'step', row: 2, role: 'red-team-failure-auditor', name: 'Argue against it', task: 'Name the weakest claim.' }];
const say = (page: Page, work: string, value?: unknown) => page.evaluate(([name, given]) => (window as unknown as { talk: Record<string, (value: unknown) => void> }).talk[name as string](given), [work, value] as const);
const drawn = (page: Page) => page.getByRole('list', { name: 'The plan to check' });

test('Describe it: words become a plan that comes in step by step, is checked, changed by words and used, and Undo brings the old one back', async ({ page }, info) => {
  await planTalk(page); await open(page); const words = page.getByLabel('Say how the research must go');
  // Opening the page asks nothing of a model.
  await expect(words).toBeVisible(); expect(await page.evaluate(() => (window as unknown as { talk: PlanTalk }).talk.sent.length)).toBe(0); await expect(page.getByRole('button', { name: 'Draw the plan' })).toBeDisabled();
  await words.fill('Did the port strike move the coffee price?'); await page.getByRole('button', { name: 'Draw the plan' }).click();
  await expect(page.getByText('GPT-6.3-Sol reads your words.')).toBeVisible(); await expect(page.getByRole('button', { name: 'Use this plan' })).toHaveCount(0);
  await say(page, 'line', PLAN[0]); await say(page, 'line', PLAN[1]); await expect(page.getByText(/draws it\. 1 step so far\./)).toBeVisible(); await expect(drawn(page).getByText('Find the port reports')).toBeVisible();
  await say(page, 'line', PLAN[2]); await expect(page.getByText(/2 steps so far\./)).toBeVisible(); await page.screenshot({ path: info.outputPath('describe-writing.png') });
  await say(page, 'line', PLAN[3]); await say(page, 'end', PLAN); await expect(page.getByRole('heading', { name: 'Port strike and coffee' })).toBeVisible(); await expect(page.getByText(/drew 3 steps in/)).toBeVisible();
  await page.waitForTimeout(400); await page.screenshot({ path: info.outputPath('describe-check.png') });
  const [left, right] = await Promise.all(['Find the port reports', 'Read the price tables'].map(name => drawn(page).getByText(name, { exact: true }).boundingBox())); expect(Math.abs(left!.y - right!.y)).toBeLessThan(2);
  // The saved plan is as it was until the press.
  const first = await page.evaluate(() => (window as unknown as { talk: PlanTalk }).talk.sent[0]); expect(first).toMatchObject({ words: 'Did the port strike move the coffee price?', engine: 'codex', model: 'gpt-6.3-sol', effort: 'medium' }); expect(first.plan.steps.map(step => step.id)).toEqual(['research', 'verify']);
  // The same field changes the drawing: it sends the plan that stands there, not the old one.
  await page.getByLabel('Say what must be different').fill('Leave out the tables, add the timeline.'); await page.getByRole('button', { name: 'Draw it again' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { talk: PlanTalk }).talk.sent.length)).toBe(2);
  const ids = await page.evaluate(() => (window as unknown as { talk: PlanTalk }).talk.sent[1].plan.steps.map(step => step.id)); expect(ids).toHaveLength(3);
  await say(page, 'end', [{ type: 'plan', name: 'Port strike and coffee' }, { type: 'step', keep: ids[0], row: 1 }, { type: 'step', row: 2, role: 'chronology-causality-analyst', name: 'Put it in order', task: 'Order the days.' }, { type: 'step', keep: ids[2], row: 3 }]);
  await expect(page.getByText('Not in it any more: “Read the price tables”.')).toBeVisible(); await expect(drawn(page).getByText('New', { exact: true })).toHaveCount(1); await expect(drawn(page).getByText('As before', { exact: true })).toHaveCount(3);
  await page.waitForTimeout(400); await page.screenshot({ path: info.outputPath('describe-again.png') });
  await page.getByRole('button', { name: 'Use this plan' }).click(); expect(await reads(page)).toEqual(['Plan', 'Find the port reports', 'Put it in order', 'Argue against it']); await expect(page.getByLabel('Workflow name')).toHaveValue('Port strike and coffee');
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); expect(await reads(page)).toEqual(['Plan', 'Find sources', 'Check the evidence']); expect(runs).toBe(0);
});

test('Describe it: a stop, a failure and "Keep the old plan" change nothing, and the words stay', async ({ page }) => {
  await planTalk(page); await open(page, 900, 760); const words = page.getByLabel('Say how the research must go');
  await words.fill('A check of one photo'); await words.press('Enter'); await say(page, 'line', PLAN[0]); await say(page, 'line', PLAN[1]); await expect(drawn(page)).toBeVisible();
  await page.getByRole('button', { name: 'Stop', exact: true }).click(); await expect(drawn(page)).toHaveCount(0); await expect(words).toHaveValue('A check of one photo');
  expect(await page.evaluate(() => (window as unknown as { talk: PlanTalk }).talk.stopped)).toBe(1); expect(await reads(page)).toEqual(['Plan', 'Find sources', 'Check the evidence']);
  await page.getByRole('button', { name: 'Draw the plan' }).click(); await say(page, 'fail', 'The model gave no plan. Say it in other words, or choose another model.');
  await expect(page.getByRole('alert')).toContainText('The model gave no plan.'); await expect(words).toHaveValue('A check of one photo');
  // The person looks at the chat while it is drawn, and finds the plan on coming back.
  await page.getByRole('button', { name: 'Draw the plan' }).click(); await expect(page.getByText('GPT-6.3-Sol reads your words.')).toBeVisible(); await intelPlace(page, 'Chat').click(); await say(page, 'end', PLAN); await intelPlace(page, 'Workflow').click();
  await expect(drawn(page).getByText('Find the port reports')).toBeVisible(); await page.getByRole('button', { name: 'Keep the old plan' }).click(); await expect(drawn(page)).toHaveCount(0);
  expect(await reads(page)).toEqual(['Plan', 'Find sources', 'Check the evidence']); await expect(words).toHaveValue(''); expect(runs).toBe(0);
});
