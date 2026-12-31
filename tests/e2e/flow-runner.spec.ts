import { expect, test, type Page, type TestInfo } from '@playwright/test';

// Workflows end to end (22 Dec 2026), through the calls that every screen uses: a workflow is made and run, another
// feature is opened over it, the app is loaded again, and its report, records, file and run are still there. Then an
// automation that starts by itself when a story comes in. The stores are the real ones in a temporary folder. The stories
// are made up, no model and no outside service is asked, and every picture shows made-up data.
const clientPath = '/src/features/automation/runtime/flowClient.ts', storePath = '/src/store/useAppStore.ts', intelPath = '/src/application/clients/intelRuntimeClient.ts';
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const story = (id: string, title: string, source: string, hours: number) => ({ id, title, source, link: `https://news.example/${id}`, pubDate: hoursAgo(hours), contentSnippet: `${title}. A made-up summary for a check.`, category: 'World' });
const HEADLINE = 'Panama ports open two more lanes';
const found = [story('ports-lanes', HEADLINE, 'Harbor Paper', 2), story('ports-dredging', 'Panama ports plan more dredging', 'Harbor Paper', 5), story('football', 'Football cup starts today', 'Sports Paper', 3)];
type Client = typeof import('../../src/features/automation/runtime/flowClient');
type Model = typeof import('../../src/features/automation/runtime/flowModel');
type Flow = import('../../src/features/automation/runtime/flowModel').Flow;
type FlowListItem = import('../../src/features/automation/runtime/flowModel').FlowListItem;
type FlowRun = import('../../src/features/automation/runtime/flowModel').FlowRun;

async function open(page: Page, path: string, look = 'blue') {
  const asked = { model: [] as string[], flows: [] as string[], errors: [] as string[] };
  page.on('pageerror', error => asked.errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), at = url.pathname;
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && /^https?:$/.test(url.protocol)) return route.abort();
    if (at.startsWith('/api/tools/flows')) asked.flows.push(`${route.request().method()} ${at}`);
    if (/^\/api\/tools\/flows\/(?:answer|draft)$/.test(at) || /\/(?:feed|research)\/run$/.test(at)) { asked.model.push(at); return route.fulfill({ status: 503, json: { error: 'No model in this check.' } }); }
    if (at === '/api/news/feed/articles/search' || at === '/api/news/new-reports') return route.fulfill({ json: { articles: found } });
    if (at === '/api/news/feed') return route.fulfill({ json: { articles: [], pagination: { page: 0, pageSize: 40, total: 0, hasMore: false } } });
    return route.continue();
  });
  if (look === 'dark') await page.addInitScript(() => localStorage.setItem('ge-app-look', 'dark'));
  await page.goto(path);
  return asked;
}
const run = (page: Page, id: string): Promise<FlowRun | null> => page.evaluate(async ({ path, id }) => { const api = await import(path) as Client; return api.readRun(id); }, { path: clientPath, id });
const save = (page: Page, input: { name: string; when?: Flow['when']; on?: boolean; steps: [string, Record<string, unknown>?][] }): Promise<FlowListItem> => page.evaluate(async ({ path, input }) => {
  const api = await import(path) as Client & Model;
  return api.saveFlow(api.makeFlow({ name: input.name, ...(input.when ? { when: input.when } : {}), on: input.on === true, steps: input.steps.map(([kind, settings]) => api.makeStep(kind as Parameters<Model['makeStep']>[0], (settings || {}) as Parameters<Model['makeStep']>[1])) }));
}, { path: clientPath, input });
const picture = async (page: Page, info: TestInfo, name: string) => { await page.screenshot({ path: info.outputPath(`synthetic-${name}.png`) }); };

test('a workflow goes on while another feature is open, and all that it made is there after a reload', async ({ page }, info) => {
  test.setTimeout(120_000);
  const asked = await open(page, '/dashboard/notepad');
  const flow = await save(page, { name: 'Port report', steps: [['find-news', { words: 'Panama ports', read: false }], ['timeline'], ['report', { by: 'outline' }], ['save-memory', { what: 'all' }], ['save-file'], ['tell-me']] });
  const id = await page.evaluate(async ({ path, store, flow }) => {
    const api = await import(path) as Client, { useAppStore } = await import(store), id = await api.runFlow(flow);
    // The screen that started it is left at once.
    useAppStore.getState().openWindow('files', 'Unified Files');
    return id;
  }, { path: clientPath, store: storePath, flow: flow as Flow });
  await expect.poll(async () => (await run(page, id))?.state, { timeout: 60_000 }).toBe('done');
  const done = (await run(page, id))!;
  expect(done.steps.map(step => [step.kind, step.state, step.count])).toEqual([['find-news', 'done', 2], ['timeline', 'done', 2], ['report', 'done', 1], ['save-memory', 'done', 3], ['save-file', 'done', 1], ['tell-me', 'done', 1]]);
  await picture(page, info, 'another-feature');

  // Everything again, from the stores.
  await page.reload();
  const kept = await page.evaluate(async ({ path, id }) => {
    const api = await import(path) as Client, run = (await api.readRun(id))!, { flows } = await api.flowRequest<{ flows: FlowListItem[] }>('/api/tools/flows');
    return { run, last: flows.find(item => item.id === run.flowId)!.lastResult, made: await api.checkMade(run.result!.made || []) };
  }, { path: clientPath, id });
  expect(kept.run.state).toBe('done');
  expect(kept.last?.runId).toBe(id);
  expect(kept.last?.line).toContain(HEADLINE);
  expect(kept.run.result!.made!.map(item => item.kind)).toEqual(expect.arrayContaining(['file', 'record', 'report']));
  expect([...new Set(Object.values(kept.made))]).toEqual(['here']);

  // The report opens with its text, not as an empty new one.
  const opened = await page.evaluate(async ({ path, id }) => { const api = await import(path) as Client, run = (await api.readRun(id))!; return api.openFlowResult(run.result!.open!); }, { path: clientPath, id });
  expect(opened).toBe('opened');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .studio-rich-document')).toContainText(HEADLINE, { timeout: 20_000 });
  await picture(page, info, 'report-after-reload');

  // The two stories are kept in Memory, each once.
  const stories = kept.run.steps[0].preview.flatMap(item => item.memory?.articleId ? [item.memory.articleId] : []);
  expect(new Set(stories).size).toBe(2);
  expect(asked.model).toEqual([]);
  expect(asked.errors).toEqual([]);
});

test('an automation starts by itself for a new story, and costs no request while it waits', async ({ page }, info) => {
  test.setTimeout(150_000);
  const asked = await open(page, '/dashboard/notepad');
  const quiet = async () => { await page.waitForTimeout(8_000); const before = asked.flows.length; await page.waitForTimeout(20_000); return asked.flows.slice(before); };
  expect(await quiet(), 'no automation: no request at rest').toEqual([]);
  const others: [string, Flow['when']][] = [['Each hour', { kind: 'every', minutes: 60 }], ['Each two hours', { kind: 'every', minutes: 120 }], ['Oil', { kind: 'story', words: ['oil embargo'], match: 'any', topics: [] }], ['Lithium', { kind: 'story', words: ['lithium accord'], match: 'any', topics: [] }]];
  for (const [name, when] of others) await save(page, { name, when, on: true, steps: [['read-memory', { words: 'nothing here' }], ['tell-me']] });
  const chips = await save(page, { name: 'Chip watch', when: { kind: 'story', words: ['taiwan chip'], match: 'any', topics: [] }, on: true, steps: [['timeline'], ['tell-me']] });
  expect(await quiet(), 'five automations: no request at rest').toEqual([]);

  // A story is kept by the app, as the Feed does it. Nobody presses Run.
  const headline = 'Taiwan chip plant adds a night shift';
  await page.evaluate(async ({ path, article }) => { const { intelRuntimeClient } = await import(path); await intelRuntimeClient.automaticallyProjectCanonicalNewsArticles([article], 'WORLD', new AbortController().signal); }, { path: intelPath, article: story('chips', headline, 'Island Paper', 0.2) });
  const runs = () => page.evaluate(async ({ path, id }) => { const api = await import(path) as Client; return (await api.flowRequest<{ runs: { id: string; state: string }[] }>(`/api/tools/flows/runs?flow=${encodeURIComponent(id)}`)).runs; }, { path: clientPath, id: chips.id });
  await expect.poll(async () => (await runs()).map(item => item.state), { timeout: 40_000 }).toEqual(['done']);
  const [brief] = await runs(), made = (await run(page, brief.id))!;
  expect(made.why).toBe('story');
  expect(made.cause).toBe(headline);
  expect(made.steps.map(step => [step.kind, step.count])).toEqual([['timeline', 1], ['tell-me', 1]]);
  await picture(page, info, 'told-in-notepad');
  expect(asked.model).toEqual([]);
  expect(asked.errors).toEqual([]);
});

for (const look of ['blue', 'dark'] as const) test(`the saved list beside every feature runs a workflow and names an old schedule that was lost (${look})`, async ({ page }, info) => {
  test.setTimeout(90_000);
  const asked = await open(page, '/dashboard/notepad', look), own = `Lithium notes ${look}`, lost = `Morning scan ${look}`;
  await save(page, { name: own, steps: [['read-memory', { words: 'lithium' }], ['tell-me']] });
  await save(page, { name: `Oil watch ${look}`, when: { kind: 'story', words: ['oil embargo'], match: 'any', topics: [] }, on: true, steps: [['timeline'], ['tell-me']] });
  await page.evaluate(async ({ path, lost }) => { const api = await import(path) as Client & Model; await api.saveFlow({ ...api.makeFlow({ name: lost, when: { kind: 'every', minutes: 45 }, steps: [] }), origin: { kind: 'old-workflow', id: lost, lost: true } }); }, { path: clientPath, lost });
  await page.getByRole('button', { name: 'Investigation workspace', exact: true }).first().click();
  const panel = page.getByRole('region', { name: 'Investigation workspace' });
  await panel.locator('.inv-tabs button').nth(1).click();
  await panel.locator('.investigation-saved-workflows summary').click();
  const list = panel.getByLabel('Saved workflows and automations');
  await expect(list.getByText('This old schedule could not be taken over, so it is off. Open it and add its steps again, or delete it.').first()).toBeVisible();
  await expect(list.getByRole('button', { name: `Open ${lost}` })).toBeVisible();
  await expect(list.getByRole('button', { name: `Run ${lost} now` })).toHaveCount(0);
  await list.getByRole('button', { name: `Run ${own} now` }).click();
  await expect(list.locator('.ge-card').filter({ hasText: own }).getByRole('status')).not.toBeEmpty({ timeout: 20_000 });
  await list.getByRole('button', { name: `Open ${lost}` }).scrollIntoViewIfNeeded();
  await picture(page, info, `saved-list-${look}`);
  expect(asked.model).toEqual([]);
  expect(asked.errors).toEqual([]);
});
