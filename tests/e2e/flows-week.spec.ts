import { expect, test, type Page } from '@playwright/test';
import { clearFlows, flowFixture } from './helpers/flowFixture';

// A week with the workflows (22 Dec 2026), with the app's own runner, clock, store and Report Studio on SYNTHETIC stories
// and a synthetic model answer: an automation that comes at its time while the person does something else, a break for the
// holidays, a workflow that is deleted and comes back, and the saved items of the two former builders.
const enter = async (page: Page) => {
  await page.goto('/dashboard/tools');
  await page.getByRole('navigation', { name: 'Tactical Tools', exact: true }).getByRole('button', { name: 'Workflows and automations' }).click();
  await expect(page.locator('.flow-start h1')).toBeVisible();
  return page.locator('.flows');
};
const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(320); await page.screenshot({ path: info.outputPath(`synthetic-week-${name}.png`) }); };
const say = async (page: Page, sentence: string) => { await page.locator('.flows').getByLabel('Say what you want').fill(sentence); await page.keyboard.press('Enter'); };
const row = (page: Page, name: string | RegExp) => page.locator('.flow-yours li').filter({ has: page.getByRole('button', { name: typeof name === 'string' ? `Open ${name}` : name, exact: true }) });
/** The next full minute that leaves time to switch it on. */
const nextMinute = () => {
  const due = new Date(Date.now() + 45_000); due.setSeconds(0, 0); due.setMinutes(due.getMinutes() + 1);
  return { at: due.getTime(), clock: `${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}` };
};
const openNotepad = async (page: Page) => {
  await page.getByRole('link', { name: 'Notepad', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/notepad/);
  await expect(page.locator('.flows')).toHaveCount(0);
};

test('a report comes at its time while another feature is open, and says so there', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { errors } = await flowFixture(page, { look: 'blue', runner: 'real' }), flows = await enter(page);
  await clearFlows(page);
  const due = nextMinute();
  await say(page, `every day at ${due.clock} write a report about Panama ports`);
  await expect(flows.locator('.flow-when')).toContainText(due.clock);
  await flows.getByRole('button', { name: 'Switch it on' }).click();
  await flows.getByRole('button', { name: 'Do it by itself each time' }).click();
  await expect(flows.getByText('It is on.')).toBeVisible();
  // Another feature takes the whole window; nothing of the workflows is on the screen.
  await openNotepad(page);
  const note = page.locator('.app-notification').filter({ hasText: 'Panama ports' });
  await expect(note).toContainText('The queue at the sample canal grew', { timeout: 160_000 });
  expect(Date.now()).toBeGreaterThanOrEqual(due.at);
  await shot(page, info, '1-told-in-notepad');
  await note.getByRole('button').first().click();
  await expect(page.locator('.studio-root')).toContainText('The queue at the sample canal grew', { timeout: 20_000 });
  await shot(page, info, '2-opened-from-the-message');
  // The list says what came, and when the next one comes.
  await enter(page);
  const listed = page.locator('.flow-yours li').filter({ hasText: 'Panama ports' });
  await expect(listed).toContainText('The queue at the sample canal grew');
  await expect(listed).toContainText(`tomorrow ${due.clock}`);
  expect(errors).toEqual([]);
});

test('a run that waits for the person says so in another feature, and "Go on" is one press away', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { errors } = await flowFixture(page, { look: 'dark', runner: 'real' }), flows = await enter(page);
  await clearFlows(page);
  const due = nextMinute();
  await say(page, `every day at ${due.clock} write a report about Panama ports`);
  await flows.getByRole('button', { name: 'Switch it on' }).click();
  await flows.getByRole('button', { name: 'Ask me first' }).click();
  await expect(flows.getByText('It is on.')).toBeVisible();
  await openNotepad(page);
  const note = page.locator('.app-notification').filter({ hasText: 'Ready for you' });
  await expect(note).toBeVisible({ timeout: 160_000 });
  await shot(page, info, '3-ready-for-you');
  await note.getByRole('button').first().click();
  const stage = page.locator('.flow-stage');
  await expect(stage.getByRole('heading', { name: 'Ready for you' })).toBeVisible({ timeout: 20_000 });
  await shot(page, info, '4-go-on');
  await stage.getByRole('button', { name: 'Go on', exact: true }).click();
  await expect(stage).toContainText('The queue at the sample canal grew', { timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('an own sentence with a typing mistake, a break for the holidays, and one that is deleted and comes back', async ({ page }, info) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1024, height: 720 });
  const { errors } = await flowFixture(page, { look: 'dark', runner: 'real' }), flows = await enter(page);
  await clearFlows(page); await enter(page);
  await say(page, 'every weekday at 7 write me a reprot about container rates');
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(2);
  await expect(flows.locator('.flow-when')).toContainText('Every weekday');
  await expect(flows.locator('.flow-when')).toContainText('07:00');
  await expect(flows.locator('.flow-steps')).toContainText('container rates');
  // Each day of the calendar holds its own words, in this small window too.
  const wide = () => flows.locator('.flow-calendar li').evaluateAll(days => days.filter(day => day.scrollWidth > day.clientWidth + 1).map(day => day.textContent));
  expect(await wide()).toEqual([]);
  await shot(page, info, '5-own-sentence');
  await flows.getByRole('button', { name: 'Switch it on' }).click();
  await flows.getByRole('button', { name: 'Do it by itself each time' }).click();
  await expect(flows.getByText('It is on.')).toBeVisible();
  await page.getByRole('button', { name: 'All workflows' }).click();
  await say(page, 'when a story about Taiwan chips comes in, tell me');
  await flows.getByRole('button', { name: 'Switch it on' }).click();
  await expect(flows.getByText('It is on.')).toBeVisible();
  await page.getByRole('button', { name: 'All workflows' }).click();
  await expect(flows.locator('.flow-yours li')).toHaveCount(2);
  await shot(page, info, '6-both-on');
  // The holidays: one switch in the list. Nothing is lost, and the row says that it is off.
  const report = flows.locator('.flow-yours li').filter({ hasText: 'container rates' }), power = report.getByRole('switch');
  await power.click();
  await expect(power).toHaveAttribute('aria-checked', 'false');
  await expect(report).toContainText('Off');
  await shot(page, info, '7-holidays');
  await enter(page);
  await expect(power).toHaveAttribute('aria-checked', 'false');
  await expect(report).toContainText('Every weekday at 07:00');
  // The other one is deleted, and comes back with one press.
  const other = flows.locator('.flow-yours li').filter({ hasText: 'Taiwan chips' }), name = await other.locator('strong').innerText();
  await other.locator('.flow-card-cover').click({ position: { x: 10, y: 10 } });
  await flows.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(flows.locator('.flow-toast')).toContainText(`“${name}” is in the Recycle Bin.`);
  await expect(flows.locator('.flow-yours li')).toHaveCount(1);
  await shot(page, info, '8-deleted');
  await flows.locator('.flow-toast').getByRole('button', { name: 'Undo' }).click();
  await expect(flows.locator('.flow-yours li')).toHaveCount(2);
  await expect(other).toContainText(name);
  await shot(page, info, '9-back');
  expect(errors).toEqual([]);
});

test('the saved items of the two former builders open, run and keep their old record', async ({ page }, info) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { errors } = await flowFixture(page, { look: 'blue', runner: 'real', watchlist: ['AAPL', 'MSFT', 'NVDA', 'TSLA'] }), flows = await enter(page);
  await clearFlows(page); await enter(page);
  const store = '/src/store/useAppStore.ts';
  await page.evaluate(async store => {
    const { useAppStore } = await import(store), add = useAppStore.getState().addAppData, node = (id: string, engine: string, more = {}, prompt = '') => ({ id, appId: 'global-feed', role: 'source', prompt, enabled: true, automation: { engine, ...more } });
    add('tactical-scenes', { type: 'automation-scene', content: { id: 'old-harbor', name: 'Harbor report', description: 'For the shipping call on Monday.', repeatMode: 'manual', updatedAt: Date.now() - 9e8, edges: [], nodes: [node('a', 'global-feed-news-reader', { globalFeed: { query: 'Panama ports', recencyHours: 72, maxArticles: 10 } }), node('b', 'timeline-event-builder', { timeline: { sort: 'descending' } }), node('c', 'dossier-assembly')] } });
    add('tactical-scenes', { type: 'automation-scene', content: { id: 'old-empty', name: 'Nothing in it yet', repeatMode: 'manual', updatedAt: Date.now() - 8e8, edges: [], nodes: [] } });
    add('automation-definitions', { type: 'automation-definition', content: { id: 'old-market', name: 'Market watch', appId: 'alco', trigger: 'scheduled', updatedAt: Date.now() - 7e8, automation: { engine: 'alco-market-catalyst-watch', alcoCatalyst: { symbols: 'NVDA', includeWatchlist: true, triggerMovePct: 2, newsLimit: 4 } } } });
  }, store);
  const kept = () => page.evaluate(async store => { const { useAppStore } = await import(store), { storage } = useAppStore.getState(); return ['tactical-scenes', 'automation-definitions'].map(name => (storage[name] || []).map((item: { content: { id: string; name: string } }) => `${item.content.id} ${item.content.name}`).sort()); }, store);
  const before = await kept();
  await expect(flows.locator('.flow-yours li')).toHaveCount(3);
  await expect(row(page, 'Market watch')).toContainText('Every 15 minutes');
  await shot(page, info, '10-old-items');
  // Each one opens with its steps.
  await flows.getByRole('button', { name: 'Open Market watch' }).click({ position: { x: 10, y: 10 } });
  await expect(flows.locator('.flow-steps')).toContainText('my watchlist, NVDA');
  // The whole watchlist and the own stock; the former builder kept only what moved, and the screen says how many that dropped.
  await expect(flows.locator('.flow-stage')).toContainText('2 of 4 stocks moved 2% or more: 1 up, 1 down');
  await shot(page, info, '11-old-automation');
  await page.getByRole('button', { name: 'All workflows' }).click();
  await flows.getByRole('button', { name: 'Open Nothing in it yet' }).click({ position: { x: 10, y: 10 } });
  await expect(flows.locator('.flow-add li').first()).toBeVisible();
  await expect(flows.getByLabel('Say what else it should do')).toHaveAttribute('placeholder', /find news/);
  await shot(page, info, '12-old-empty');
  await page.getByRole('button', { name: 'All workflows' }).click();
  await flows.getByRole('button', { name: 'Open Harbor report' }).click({ position: { x: 10, y: 10 } });
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(3);
  await expect(flows.locator('.flow-about')).toHaveText('For the shipping call on Monday.');
  await flows.locator('.flow-foot').getByRole('button', { name: 'Run now' }).click();
  await expect(flows.locator('.flow-stage').getByRole('button', { name: 'Open the report' })).toBeVisible({ timeout: 60_000 });
  await shot(page, info, '13-old-item-done');
  // It is one item in the list, the old record is as it was, and Undo brings it back.
  await page.getByRole('button', { name: 'All workflows' }).click();
  await expect(flows.locator('.flow-yours li')).toHaveCount(3);
  expect(await kept()).toEqual(before);
  await flows.getByRole('button', { name: 'Open Harbor report' }).click({ position: { x: 10, y: 10 } });
  await flows.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(flows.locator('.flow-yours li')).toHaveCount(2);
  await flows.locator('.flow-toast').getByRole('button', { name: 'Undo' }).click();
  await expect(flows.locator('.flow-yours li')).toHaveCount(3);
  expect(await kept()).toEqual(before);
  expect(errors).toEqual([]);
});

test('"Use in a workflow" brings its draft, also when the workflows were the last tab', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { errors } = await flowFixture(page, { look: 'dark', runner: 'real' });
  await enter(page); await clearFlows(page);
  await openNotepad(page);
  await page.evaluate(async client => { const { openFlowWith } = await import(client); openFlowWith({ from: 'news', words: 'container rates' }); }, '/src/features/automation/runtime/flowClient.ts');
  await expect(page.locator('.flow-steps')).toContainText('container rates');
  await expect(page.locator('.flow-start h1')).toHaveCount(0);
  await shot(page, info, '14-brought-from-another-feature');
  expect(errors).toEqual([]);
});
