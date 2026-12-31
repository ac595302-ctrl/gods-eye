import { expect, test, type Page } from '@playwright/test';
import { intelPlace, intelPlan, intelStep } from './helpers/intelBar';
// Steps one at a time (owner, 24 Dec 2026): ways back, the person's decision and the live run. Synthetic data; no model runs.
// GE_SCALE=3 with GE_SHOTS=<folder> makes pictures in which each join can be looked at.
test.use({ deviceScaleFactor: Number(process.env.GE_SCALE) || 1 });
const models = [{ id: 'gpt-6.3-sol', name: 'GPT-6.3-Sol', efforts: ['medium', 'high'], defaultEffort: 'medium' }];
const PROJECT = '11111111-1111-4111-8111-111111111111', CHAT = '22222222-2222-4222-8222-222222222222', EARLIER = '33333333-3333-4333-8333-333333333333', now = new Date().toISOString();
const find = 'discovery-search-scout', when = 'chronology-causality-analyst', who = 'entity-relationship-mapper', files = 'data-document-analyst', check = 'source-evidence-verifier';
const at = (from: number) => new Date(Date.UTC(2026, 11, 24, 8, 41, from)).toISOString();
const done = (node: string, time: number, from: number, long: number, result: string, more: object = {}) => ({ node, time, state: 'done', startedAt: at(from), endedAt: at(from + long), result, ...more });
const PASSES = [done('coordinator', 1, 0, 12, 'Three parts to look for.'), done(find, 1, 12, 48, 'Four reports name the closure.', { sources: 11 }), done(when, 1, 60, 65, 'The closure comes first.'), done(who, 1, 60, 50, 'Two operators.'), done(files, 1, 61, 40, 'One table of arrivals.'),
  done(check, 1, 126, 22, 'Two sources disagree on a date.', { back: true }), done(find, 2, 148, 31, 'One more port notice.', { sources: 3 }), done(when, 2, 180, 20, 'Two dates.'), done(who, 2, 180, 20, 'The same two.'), done(files, 2, 180, 21, 'The same table.'), done(check, 2, 202, 15, 'One date is still not settled.')];
const flow = (state: string, passes: object[], row: number, more: object = {}) => ({ state, question: 'What delayed the ships at the north terminal?', startedAt: at(0), row, passes, used: passes.length > 6 ? [{ from: check, times: 1 }] : [], open: [], ...more });
const WAITING = flow('waiting', PASSES, 4, { open: ['Two reports give a different day for the closure: 5 March and 6 March. A third source was not found.'], endedAt: at(217) });
const node = (id: string, name: string, role: string, dependsOn: string[]) => ({ id, name, role, dependsOn });
const SHAPE = { name: 'Research plan', nodes: [node('a', 'Plan and answer', 'alco-executive-orchestrator', []), node('b', 'Find sources', find, ['a']), node('c', 'Check the evidence', check, ['b'])], flow: { back: [] } };
type Talk = { sent: Record<string, any>[]; line(line: object): void; end(): void; stopped: number };
async function start(page: Page, width = 1440, height = 900, dark = false) {
  if (dark) await page.addInitScript(() => { localStorage.setItem('ge-app-look', 'dark'); new MutationObserver(() => document.documentElement?.classList.add('theme-dark')).observe(document, { childList: true, subtree: true }); });
  await page.addInitScript(() => {
    const real = window.fetch.bind(window), pen = new TextEncoder(); let out: ReadableStreamDefaultController<Uint8Array>;
    const talk: Talk = (window as unknown as { talk: Talk }).talk = { sent: [], stopped: 0, line: line => out.enqueue(pen.encode(`${JSON.stringify(line)}\n`)), end: () => { try { out.close(); } catch { /* the page had read enough */ } } };
    window.fetch = async (url, init) => {
      if (!String(url instanceof Request ? url.url : url).endsWith('/feed/run')) return real(url, init);
      talk.sent.push(JSON.parse(String(init!.body))); init!.signal!.addEventListener('abort', () => { talk.stopped++; try { out.error(new DOMException('Stopped', 'AbortError')); } catch { /* it had ended */ } });
      return new Response(new ReadableStream({ start(controller) { out = controller; } }), { headers: { 'Content-Type': 'application/x-ndjson' } });
    };
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname; if (!path.startsWith('/api/')) return route.continue();
    const chat = { id: CHAT, projectId: PROJECT, title: 'Ships at the north terminal', archived: false, summary: '', updatedAt: now, turns: [] };
    if (path.endsWith('/conversations/runs/steps')) return route.fulfill({ json: { runs: [{ chatId: EARLIER, turnId: 'turn-earlier-000001', shape: SHAPE, run: { state: 'done', question: 'Which ports closed in March?', startedAt: new Date(Date.now() - 86_400_000).toISOString(), endedAt: new Date(Date.now() - 86_400_000 + 220_000).toISOString(), row: 3, used: [], open: [], passes: [{ node: 'a', time: 1, state: 'done', startedAt: at(0), endedAt: at(9), result: 'Two parts.' }, { node: 'b', time: 1, state: 'done', startedAt: at(9), endedAt: at(50), result: 'Five ports.', sources: 5 }, { node: 'c', time: 1, state: 'done', startedAt: at(50), endedAt: at(70), result: 'Each port has a source.' }] } }] } });
    if (path.endsWith(`/conversations/${EARLIER}`)) return route.fulfill({ json: { ...chat, id: EARLIER, title: 'Ports in March' } });
    if (path.endsWith('/conversations') && route.request().method() === 'POST' || path.endsWith(`/conversations/${CHAT}`)) return route.fulfill({ json: chat });
    if (path.endsWith('/projects') && route.request().method() === 'POST') return route.fulfill({ json: { id: PROJECT, name: 'Investigations', workspace: 'investigations' } });
    return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } }, projects: [], conversations: [], goal: null, note: 'Fixture only', text: '', enabled: false, items: [], servers: [], tools: [], sources: [], automations: [] } });
  });
  await page.setViewportSize({ width, height }); await page.goto('/tests/e2e/fixtures/intel-search.html'); await intelPlace(page, 'Workflow').click(); await expect(page.getByRole('region', { name: 'Prompt workflow editor' })).toBeVisible();
}
const talk = (page: Page, work: 'line' | 'end', value?: unknown) => page.evaluate(([name, given]) => (window as unknown as { talk: Record<string, (value: unknown) => void> }).talk[name as string](given), [work, value] as const);
const sent = (page: Page) => page.evaluate(() => (window as unknown as { talk: Talk }).talk.sent);
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('gods-eye:intel-prompt-graph:v1:draft') || localStorage.getItem('gods-eye:intel-prompt-graph:v1') || '{}'));
const shot = async (page: Page, info: { outputDir: string }, name: string) => { await page.mouse.move(2, 2); await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.GE_SHOTS || info.outputDir}/workflow-${name}.png` }); };
const ask = async (page: Page) => { await intelPlace(page, 'Chat').click(); const field = page.locator('.research-composer textarea').first(); await field.fill('What delayed the ships at the north terminal?'); await field.press('Enter'); await expect.poll(async () => (await sent(page)).length).toBe(1); await intelPlace(page, 'Workflow').click(); };

test('the ways of a plan: drawn beside the steps, told in words, changed, removed and put back', async ({ page }) => {
  await start(page); await intelPlan(page, 'Full report');
  const drawing = page.getByRole('list', { name: 'Steps of the research' }); await expect(drawing.getByText('You decide', { exact: true })).toBeVisible();
  await drawing.getByRole('button', { name: /Sources disagree/ }).click(); await expect(tab(page, 'Steps')).toHaveAttribute('aria-selected', 'true');
  const way = page.getByRole('region', { name: 'Goes back to Find sources' }); await expect(way.getByRole('textbox')).toHaveValue('Two sources disagree, or a claim has no source');
  await way.getByRole('button', { name: 'One time more' }).click(); await expect(way.getByText('3 times')).toBeVisible(); await expect(drawing.getByText('at most 3 times')).toBeVisible();
  await way.getByRole('textbox').fill('A date is missing, or not sure'); await expect(drawing.getByText('A date is missing', { exact: true })).toBeVisible(); await expect(drawing.getByText('Settled', { exact: true })).toBeVisible();
  await expect.poll(async () => (await saved(page)).flow?.back).toEqual([{ from: check, to: find, when: 'A date is missing, or not sure', max: 3 }]);
  await way.getByRole('button', { name: 'Remove this way' }).click(); await expect(drawing.getByRole('button', { name: /A date is missing/ })).toHaveCount(0); await page.getByRole('button', { name: 'Undo', exact: true }).click(); await expect(drawing.getByRole('button', { name: /A date is missing/ })).toBeVisible();
  // The group closes to one card and opens again; a step that leaves takes its way with it.
  await page.getByRole('button', { name: 'Close Look from all sides' }).click(); await expect(intelStep(page, 'Build the timeline')).toHaveCount(0); await page.getByRole('button', { name: 'Open Look from all sides' }).click();
  await intelStep(page, 'Check the evidence').click(); await page.getByRole('button', { name: 'Remove this step' }).click(); await expect(drawing.getByRole('button', { name: /A date is missing/ })).toHaveCount(0);
  // Off: one run of the model as before, with no field left behind.
  await page.getByRole('switch', { name: 'One step at a time' }).click(); await expect(drawing.getByText('You decide', { exact: true })).toHaveCount(0); await expect.poll(async () => 'flow' in await saved(page)).toBe(false);
  await page.getByRole('switch', { name: 'Ask me before the answer' }).click(); await expect(drawing.getByText('You decide', { exact: true })).toBeVisible(); await expect(page.getByRole('switch', { name: 'One step at a time' })).toBeChecked();
});

test('a run shows each step, waits for the person, and goes on from their word', async ({ page }) => {
  await start(page); await intelPlan(page, 'Full report'); await ask(page);
  expect((await sent(page))[0].intelWorkflow.flow.decide).toEqual({ again: find });
  await talk(page, 'line', { type: 'flow', run: flow('running', [...PASSES.slice(0, 1), { node: find, time: 1, state: 'running', startedAt: new Date().toISOString() }], 1) });
  await expect(tab(page, 'Runs')).toHaveAttribute('aria-selected', 'true'); const run = page.getByRole('list', { name: 'What the steps found' });
  await expect(run.getByText('Three parts to look for.')).toBeVisible(); await expect(run.getByRole('img', { name: 'Works now' })).toHaveCount(1); await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await talk(page, 'line', { type: 'flow', run: WAITING }); await talk(page, 'line', { type: 'completed', runId: 'one', state: 'completed', answer: '**You decide before I write the answer.**' }); await talk(page, 'end');
  await expect(run.getByText('went back 1 time of 2')).toBeVisible(); await expect(run.getByText(/A third source was not found/)).toBeVisible(); await expect(page.getByText('Find sources, 2nd time')).toBeVisible(); await expect(page.getByText('It waits for you.')).toBeVisible();
  await run.getByRole('textbox').fill('Use both days.'); await run.getByRole('button', { name: 'Go on, and say what is open' }).click();
  await expect.poll(async () => (await sent(page)).length).toBe(2); const [first, second] = await sent(page);
  expect(second.flowChoice).toEqual({ turnId: first.requestKey, choice: 'on', note: 'Use both days.' }); expect(second.conversationId).toBe(CHAT);
  await talk(page, 'line', { type: 'flow', run: { ...WAITING, state: 'running', decided: true, note: 'Use both days.' } }); await expect(run.getByText('Your model writes it now.')).toBeVisible();
  await talk(page, 'line', { type: 'flow', run: { ...WAITING, state: 'done', decided: true, note: 'Use both days.' } }); await talk(page, 'line', { type: 'completed', runId: 'two', state: 'completed', answer: 'The closure delayed the ships.' }); await talk(page, 'end');
  await expect(run.getByText('It is ready in Chat.')).toBeVisible(); await page.getByRole('button', { name: 'Open in Chat' }).click(); await expect(page.getByText('The closure delayed the ships.')).toBeVisible(); await expect(page.getByRole('button', { name: 'Look again' })).toHaveCount(0);
  await expect(page.getByText('Go on and write the answer. Use both days.').first()).toBeVisible();
});

test('a run that is stopped goes on where it was, and an earlier run is drawn again', async ({ page }) => {
  await start(page); await intelPlan(page, 'Full report'); await ask(page);
  await talk(page, 'line', { type: 'flow', run: flow('running', [...PASSES.slice(0, 5), { node: check, time: 1, state: 'running', startedAt: new Date().toISOString() }], 3) });
  await page.getByRole('button', { name: 'Stop', exact: true }).click(); await expect(page.getByRole('button', { name: 'Go on from Check the evidence' })).toBeVisible(); expect(await page.evaluate(() => (window as unknown as { talk: Talk }).talk.stopped)).toBe(1);
  await page.getByRole('button', { name: /^Yesterday, / }).click(); await expect(page.getByRole('heading', { name: 'Research plan' })).toBeVisible(); await expect(page.getByText('5 sources. Five ports.').first()).toBeVisible(); await expect(page.getByRole('button', { name: /^Go on/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to this run' }).click(); await page.getByRole('button', { name: 'Go on from Check the evidence' }).click();
  await expect.poll(async () => (await sent(page))[1]?.flowChoice?.choice).toBe('resume');
});

test('a run whose connection breaks keeps its finished steps, and its last line stands clear of the soft edge', async ({ page }) => {
  await start(page, 1100, 620); await intelPlan(page, 'Full report'); await ask(page);
  await talk(page, 'line', { type: 'flow', run: flow('running', [...PASSES.slice(0, 5), { node: check, time: 1, state: 'running', startedAt: new Date().toISOString() }], 3) }); await intelPlace(page, 'Chat').click();
  for (let step = 0; step < 6; step += 1) await talk(page, 'line', { type: 'trace', trace: { id: `s${step}`, tool: 'codex_web_search', state: 'completed', summary: `Search · site:ports.example "north terminal" closure day ${step} ...` } });
  const now = page.locator('.flow-now'); await expect(now).toContainText('Works on:'); await expect(page.getByText('Search in ports.example · north terminal closure day 5')).toBeVisible();
  await page.setViewportSize({ width: 1100, height: 460 });
  const room = await page.locator('.research-panel-scroll').evaluate(async scroller => {
    scroller.scrollTop = scroller.scrollHeight; await new Promise(resolve => setTimeout(resolve, 200)); const line = scroller.querySelector('.flow-now')!.getBoundingClientRect();
    return { scrolls: scroller.scrollHeight > scroller.clientHeight + 20, below: Math.round(scroller.getBoundingClientRect().bottom - line.bottom), sizes: [scroller.scrollHeight, scroller.clientHeight] };
  });
  expect(room.scrolls, JSON.stringify(room)).toBe(true); expect(room.below, 'the soft edge is 20 px high').toBeGreaterThanOrEqual(24); expect(room.below, 'and no empty band').toBeLessThanOrEqual(80);
  // The connection ends without an answer. The server kept the steps, so the chat goes on from there.
  await talk(page, 'end'); await expect(page.getByRole('button', { name: /^Go on from / })).toBeVisible(); await expect(page.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
});
for (const [width, height, dark] of [[1600, 900, false], [1600, 900, true], [1440, 900, false], [1440, 900, true], [1000, 760, false], [390, 844, true]] as const) test(`the plan and its run fit a window of ${width}${dark ? ', dark' : ''}`, async ({ page }, info) => {
  const mark = `${width}-${dark ? 'dark' : 'blue'}`; await start(page, width, height, dark); await intelPlan(page, 'Full report');
  if (width > 1100) await page.getByRole('list', { name: 'Steps of the research' }).getByRole('button', { name: /Sources disagree/ }).click();
  await shot(page, info, `${mark}-plan`);
  const inside = () => page.locator('.intel-workflow').evaluate(root => { const edge = root.getBoundingClientRect(); return [...root.querySelectorAll('button, textarea, .plan-card, .plan-loops > *')].filter(node => { const box = node.getBoundingClientRect(); return box.width > 0 && getComputedStyle(node).visibility !== 'hidden' && (box.left < edge.left - 1 || box.right > edge.right + 1); }).map(node => node.getAttribute('aria-label') || node.textContent); });
  expect(await inside()).toEqual([]);
  if (width <= 1100) { await (width < 900 ? page.getByRole('button', { name: 'Ways and steps' }) : tab(page, 'Steps')).click(); await shot(page, info, `${mark}-words`); expect(await inside()).toEqual([]); }
  await ask(page); await talk(page, 'line', { type: 'flow', run: WAITING }); await talk(page, 'line', { type: 'completed', runId: 'one', state: 'completed', answer: '**You decide before I write the answer.**\n\nNot settled yet:\n- Two reports give a different day.' }); await talk(page, 'end');
  await expect(page.getByText('You decide', { exact: true }).last()).toBeVisible(); await shot(page, info, `${mark}-run`);
  // What the person must press is never behind the field at the bottom.
  const decide = page.getByRole('button', { name: 'Look again', exact: true }), rim = await page.locator('.plan-scroll').boundingBox(), place = await decide.boundingBox(); expect(place!.y + place!.height).toBeLessThanOrEqual(rim!.y + rim!.height - 28); expect(await inside()).toEqual([]);
  await intelPlace(page, 'Chat').click(); await shot(page, info, `${mark}-chat`); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
