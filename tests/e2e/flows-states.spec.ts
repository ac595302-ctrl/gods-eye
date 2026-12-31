import { expect, test, type Page } from '@playwright/test';
import { makeFlow, makeStep, type Flow, type FlowListItem, type FlowRunBrief } from '../../src/features/automation/runtime/flowModel';
import { flowFixture } from './helpers/flowFixture';

// The states of Workflows and automations that a person meets on some days only (22 Dec 2026), on SYNTHETIC stories, runs
// and workflows. Each test looks at one of them in one of the two looks.
const open = async (page: Page, size: [number, number] = [1440, 900]) => {
  await page.setViewportSize({ width: size[0], height: size[1] });
  await page.goto('/dashboard/tools');
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations' }).click();
  await expect(page.locator('.flow-start h1')).toBeVisible();
  return page.locator('.flows');
};
const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(320); await page.screenshot({ path: info.outputPath(`synthetic-${name}.png`) }); };
/** No text is cut: nothing is wider than its own box, and no line ends in three dots. */
const whole = (page: Page) => page.locator('.flows').evaluate(root => [...root.querySelectorAll<HTMLElement>('*')].filter(node => node.childNodes.length && [...node.childNodes].some(child => child.nodeType === 3 && child.textContent!.trim()) && node.checkVisibility() && !node.closest('.sr-only') && (node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0 && getComputedStyle(node).display !== 'inline' && getComputedStyle(node).overflowX !== 'visible' || getComputedStyle(node).textOverflow === 'ellipsis')).map(node => `${node.className}: ${node.textContent!.slice(0, 60)}`));
/** A press on a word opens the choices of that word; the corner chooses the step. */
const CORNER = { position: { x: 10, y: 10 } };
const day = 86_400_000, morning = (back: number) => { const at = new Date(Date.now() - back * day); at.setHours(6, 0, 0, 0); return at.getTime(); };
const run = (id: string, state: FlowRunBrief['state'], at: number, sentence: string, more: Partial<FlowRunBrief> = {}): FlowRunBrief => ({ id, state, why: 'time', createdAt: at, endedAt: at + 90_000, sentence, ...more });
const listed = (flow: Partial<Flow> & Pick<Flow, 'steps'>, more: Partial<FlowListItem> = {}): FlowListItem => { const made = makeFlow(flow); return { ...made, nextRunAt: made.on ? morning(-1) : null, lastRun: null, lastResult: null, waiting: [], old: false, ...more }; };
const news = (words: string) => makeStep('find-news', { words });
const daily = { kind: 'daily', at: '06:00', days: [0, 1, 2, 3, 4, 5, 6] } as const;
const place = { app: 'report-studio', title: 'Report Studio', label: 'Open the report', data: { reportId: 'sample-report' } };
const LIST: FlowListItem[] = [
  listed({ id: 'a', name: 'Panama ports each morning', when: { ...daily, days: [...daily.days] }, on: true, allowModelAlone: true, steps: [news('Panama ports'), makeStep('report')] }, { lastRun: run('r1', 'done', morning(0), 'Found 7 stories from 5 publishers. Wrote a report with 3 sources.', { open: place }), lastResult: { runId: 'r1', at: morning(0) + 90_000, sentence: 'Found 7 stories from 5 publishers. Wrote a report with 3 sources.', line: 'The queue at the sample canal grew after two days of rain.', open: place, made: [] } }),
  listed({ id: 'b', name: 'Ask me first', when: { ...daily, days: [...daily.days] }, on: true, allowModelAlone: false, steps: [news('Taiwan chips'), makeStep('report')] }, { waiting: [run('r2', 'needs-you', morning(0), 'Found 2 stories.', { beforeChange: true })], lastRun: run('r2', 'needs-you', morning(0), 'Found 2 stories.') }),
  listed({ id: 'c', name: 'Closing prices', when: { kind: 'daily', at: '18:00', days: [1, 2, 3, 4, 5] }, on: true, steps: [makeStep('check-stocks'), makeStep('tell-me')] }, { lastRun: run('r3', 'failed', morning(1), 'The prices did not come. Try again in a moment.') }),
  listed({ id: 'd', name: 'A very long name that somebody gave to a workflow because it should say exactly what it does for the whole team', steps: [news('Panama ports'), makeStep('timeline')] }, { lastRun: run('r4', 'stopped', morning(2), 'You stopped it.') }),
  listed({ id: 'e', name: 'Not ready yet', steps: [makeStep('find-news'), makeStep('save-memory')] }),
];

test('the first visit on a new computer: no story, no workflow, and still a clear start', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'blue', stories: false, list: [] });
  const flows = await open(page);
  await expect(flows.locator('.flow-yours')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New workflow' })).toHaveCount(0);
  await shot(page, info, 'first-visit');
  await flows.getByRole('button', { name: /^Report/ }).click();
  await flows.locator('.flow-ask input').fill('Panama ports');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-stage')).toContainText(/No story about|Look further back|A run also asks/);
  await shot(page, info, 'nothing-found');
  expect(await whole(page)).toEqual([]); expect(errors).toEqual([]);
});

for (const look of ['dark', 'blue'] as const) test(`the own workflows with a result, a question, a failure, a long name and a missing word: ${look}`, async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look, list: LIST });
  const flows = await open(page);
  const first = flows.locator('.flow-yours').first().locator('li');
  await expect(first.nth(0)).toContainText(/Ready for you, from today (?:at )?06:00, before your change/);
  await expect(first.filter({ hasText: 'Panama ports each morning' })).toContainText('The queue at the sample canal grew after two days of rain.');
  await expect(first.filter({ hasText: 'Panama ports each morning' }).getByRole('button', { name: 'Open the report' })).toBeVisible();
  await shot(page, info, `list-${look}`);
  expect(await whole(page)).toEqual([]);
  // The report is not there any more: the row says so, and no empty report opens.
  await first.filter({ hasText: 'Panama ports each morning' }).getByRole('button', { name: 'Open the report' }).click();
  await expect(first.filter({ hasText: 'Panama ports each morning' })).toContainText(/It was deleted since then|It cannot be read now/, { timeout: 15_000 });
  await expect(page).toHaveURL(/\/dashboard\/tools/);
  await shot(page, info, `list-gone-${look}`);
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.waitForTimeout(700);
  await expect(flows.getByRole('heading', { name: 'What do you want to have at the end?' })).toBeInViewport();
  await shot(page, info, `list-new-${look}`);
  await page.setViewportSize({ width: 420, height: 860 });
  await flows.locator('.flow-yours').first().scrollIntoViewIfNeeded();
  // In a narrow window the words of every row keep a readable width.
  for (const wide of await flows.locator('.flow-yours li strong').evaluateAll(all => all.map(node => node.parentElement!.getBoundingClientRect().width))) expect(wide).toBeGreaterThan(180);
  await shot(page, info, `list-420-${look}`);
  expect(await whole(page)).toEqual([]); expect(errors).toEqual([]);
});

test('twelve steps and long words stay readable, in a small window too', async ({ page }, info) => {
  const words = 'Panama ports, Panama canal, Balboa terminal, Cristóbal, Colón free zone, water level in the lake', long = listed({ id: 'long', name: 'Everything about the ports of Panama for the weekly meeting of the whole logistics team', when: { ...daily, days: [...daily.days] }, on: true, allowModelAlone: true, steps: [news(words), makeStep('keep-only', { words: 'terminal' }), makeStep('people-places'), makeStep('timeline'), makeStep('show-map'), makeStep('ask-model', { task: 'compare what the publishers say about the water level, the fees and the queue of ships, and say where they do not agree' }), makeStep('report'), makeStep('save-memory'), makeStep('save-file'), makeStep('check-stocks', { symbols: 'NVDA, TSLA, AAPL, MSFT' }), makeStep('save-memory', { what: 'all' }), makeStep('tell-me', { message: 'The weekly page about the ports is ready' })] });
  const { errors } = await flowFixture(page, { look: 'dark', list: [long] });
  const flows = await open(page);
  await flows.getByRole('button', { name: /^Open Everything about/ }).click();
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(12);
  await shot(page, info, 'twelve-steps');
  await flows.getByRole('button', { name: /^Step 12/ }).click(CORNER);
  await shot(page, info, 'twelve-steps-last');
  await page.setViewportSize({ width: 1024, height: 720 });
  await flows.getByRole('button', { name: /^Step 6/ }).click(CORNER);
  await shot(page, info, 'twelve-steps-1024');
  expect(await whole(page)).toEqual([]); expect(errors).toEqual([]);
});

test('without the server the screen says what does not work, and keeps what the person made', async ({ page }, info) => {
  await flowFixture(page, { look: 'blue', offline: true });
  const flows = await open(page);
  await expect(flows.getByText('Your saved workflows did not load.')).toBeVisible();
  await shot(page, info, 'offline-start');
  await flows.getByLabel('Say what you want').fill('find news about Panama ports and write me a report');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(2);
  await expect(flows.locator('.flow-stage').getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 15_000 });
  await shot(page, info, 'offline-editor');
  // The server is back: the same button gives the result.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await flowFixture(page, { look: 'blue' });
  await flows.locator('.flow-stage').getByRole('button', { name: 'Try again' }).click();
  await expect(flows.locator('.flow-stories li').first()).toBeVisible();
  expect(await whole(page)).toEqual([]);
});

test('a run waits for the person before the model works', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'dark', askAt: 'report' });
  const flows = await open(page);
  await flows.getByLabel('Say what you want').fill('find news about Panama ports and write me a report');
  await page.keyboard.press('Enter');
  await flows.locator('.flow-foot').getByRole('button', { name: 'Run now' }).click();
  await expect(flows.getByRole('button', { name: /^(Go on|Write the report)/ }).first()).toBeVisible();
  await shot(page, info, 'needs-you');
  expect(errors).toEqual([]);
});

test('everything works with the keyboard alone', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'blue' });
  const flows = await open(page), focus = () => page.evaluate(() => (document.activeElement as HTMLElement).getAttribute('aria-label') || (document.activeElement as HTMLElement).innerText.replace(/\s+/g, ' '));
  await flows.getByLabel('Say what you want').focus();
  await page.keyboard.type('find news about Panama ports and write me a report');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(2);
  // Tab reaches the words of the first step; Enter opens one, arrows choose, Enter takes it, Escape closes.
  const reached: string[] = [];
  for (let tries = 0; tries < 40; tries += 1) { await page.keyboard.press('Tab'); const now = await focus(); reached.push(now); if (/^(?!Step).*3 days/.test(now)) break; }
  expect(reached.at(-1)).toMatch(/^(?!Step).*3 days/);
  await page.keyboard.press('Enter');
  await expect(page.locator('.flow-pop:popover-open')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await shot(page, info, 'keyboard-choice');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-card').first()).toContainText('24 hours');
  await expect(page.locator('.flow-pop:popover-open')).toHaveCount(0);
  for (let tries = 0; tries < 60; tries += 1) { await page.keyboard.press('Tab'); if (/^Run now/.test(await focus())) break; }
  expect(await focus()).toMatch(/^Run now/);
  await page.keyboard.press('Enter');
  await expect(flows.getByRole('button', { name: 'Run again' })).toBeVisible();
  await shot(page, info, 'keyboard-done');
  expect(errors).toEqual([]);
});
test('changes during a slow save: the newest one is kept, and "Saved" comes only then', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'dark' }), flows = page.locator('.flows');
  const sent: string[] = [];
  let letGo = () => {};
  const held = new Promise<void>(resolve => { letGo = resolve; });
  await page.route('**/api/tools/flows/flow-*', async route => {
    if (route.request().method() !== 'PUT') return route.fallback();
    sent.push(String(route.request().postDataJSON().name));
    if (sent.length === 1) await held;
    await route.continue();
  });
  await open(page);
  await flows.locator('.flow-results button').filter({ hasText: 'A written page with its sources' }).click();
  const name = flows.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('First name'); await page.keyboard.press('Enter');
  await expect.poll(() => sent.length).toBe(1);
  await name.fill('Second name'); await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  await name.fill('Newest name'); await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  expect(sent).toEqual(['First name']);
  await expect(flows.getByText('Saved', { exact: true })).toHaveCount(0);
  letGo();
  await expect(flows.getByText('Saved', { exact: true })).toBeVisible();
  expect(sent).toEqual(['First name', 'Newest name']);
  await page.getByRole('button', { name: 'All workflows' }).click();
  await expect(flows.locator('.flow-yours li').filter({ hasText: 'Newest name' })).toHaveCount(1);
  await expect(flows.locator('.flow-yours li').filter({ hasText: /First name|Second name/ })).toHaveCount(0);
  await shot(page, info, 'slow-save');
  expect(errors).toEqual([]);
});
