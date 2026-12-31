import { mockIntelPlugins, exerciseIntelPlugins } from './helpers/intelPlugins';
import { expect, test, type Page } from '@playwright/test';
import { sidebarMaterial, tokenMaterial } from './mapMaterial';
import { closeIntelMore, deepThink, intelChats, intelMore, intelName, intelNewChat, intelPlace, intelSearchField, intelStep, openIntelStep } from './helpers/intelBar';
const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'Investigations', workspace: 'Intel Search' };
const baseChat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Storm investigation', summary: '', turns: [], updatedAt: '2026-10-02T12:00:00Z' };
const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low', 'high'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
const events = [
  { type: 'message', message: { id: 'plan', kind: 'plan', text: '1. Read the storm reporting\n2. Verify the timeline', state: 'completed' } },
  { type: 'message', message: { id: 'summary', kind: 'reasoning', text: 'I compared reporting dates and kept uncertainty visible.', state: 'completed' } },
  { type: 'agent', agent: { id: 'expert', name: 'Timeline verifier', task: 'Compare report dates', state: 'completed', summary: 'The forecasts are not observed totals.' } },
  { type: 'citation', citation: { id: 'C1', provider: 'memory', remoteId: 'storm-record', title: 'Storm observation' } },
  { type: 'trace', trace: { id: 'T1', tool: 'neural_read', summary: 'Read canonical storm observation', state: 'completed', itemCount: 1 } },
  { type: 'message', message: { id: 'final', kind: 'assistant', phase: 'final_answer', text: 'The forecast still needs corroboration [C1].', state: 'completed' } },
  { type: 'completed', runId: 'fixture', state: 'completed', answer: 'The forecast still needs corroboration [C1].' },
];
test('all eight live expert receipts stand on one clock; answer visuals stay in the conversation',async({page},info)=>{
  await page.setViewportSize({width:1600,height:900});
  await fixture(page);
  await page.route('**/api/connectors/research/feed/run',route=>route.fulfill({contentType:'application/x-ndjson',body:[...Array.from({length:8},(_,index)=>({type:'agent',agent:{id:'D'+(index+1),name:'Expert '+(index+1),task:'Synthetic task '+(index+1),state:index===6?'failed':'completed',summary:'Observed fixture result',startedAt:new Date(Date.UTC(2026,11,23,12,0,index*9)).toISOString(),endedAt:new Date(Date.UTC(2026,11,23,12,0,30+index*13)).toISOString()}})),{type:'completed',runId:'fixture-eight',state:'completed',answer:'Completed synthetic research.'}].map(item=>JSON.stringify(item)).join('\n')+'\n'}));
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.getByRole('textbox',{name:'Research question'}).fill('Synthetic eight-agent display test');
  await page.getByRole('button',{name:'Run research'}).click();
  await expect(page.getByRole('tab',{name:'Agent coordination · 8',exact:true})).toBeVisible();
  const tabs=page.locator('.intel-state-tabs');const before=await tabs.boundingBox();
  await page.getByRole('tab',{name:'Agent coordination · 8',exact:true}).click();
  // SYNTHETIC times: each expert starts 9 seconds after the one before, on one clock of 2:01.
  const clock=page.getByRole('list',{name:'Experts on one clock'}),last=clock.getByRole('button',{name:/^Expert 8/});
  await expect(last).toContainText('Done · 58.0 s');await expect(clock.getByRole('button',{name:/^Expert 7/})).toContainText('Did not finish');
  const bars=await clock.locator('.expert-clock-track > i').evaluateAll(items=>items.map(item=>{const own=item.getBoundingClientRect(),all=item.parentElement!.getBoundingClientRect();return{from:(own.left-all.left)/all.width,to:(own.right-all.left)/all.width};}));
  expect(bars).toHaveLength(8);expect(bars[0].from).toBeCloseTo(0,2);expect(bars[7].to).toBeCloseTo(1,2);expect(bars[7].from).toBeCloseTo(63/121,2);
  await last.click();
  await expect(page.locator('.intel-coordination').getByText('Synthetic task 8',{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('expert-clock.png')});
  await page.getByRole('tab',{name:/Research plan/}).click();
  const after=await tabs.boundingBox();expect(after!.height).toBeCloseTo(before!.height,1);
  for(const label of await tabs.locator('small').all())await expect(label).toBeHidden();
  await page.screenshot({path:info.outputPath('compact-agent-state.jpg')});
});
async function fixture(page: Page, options: { wait?: () => Promise<void>; saveWait?: () => Promise<void>; conflict?: () => boolean } = {}) {
  await page.addInitScript(()=>localStorage.setItem('intel-evidence-panel-open','true'));
  let chat: any = { ...baseChat };
  let catalogCalls = 0;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/feed/run')) {
      await options.wait?.(); const input = route.request().postDataJSON();
      chat = { ...chat, turns: [...chat.turns, { id: input.requestKey, engine: 'codex', model: 'fixture', question: input.question, answer: events.at(-1)!.answer, state: 'completed', messages: events.filter(value => 'message' in value).map(value => value.message), agents: [events[2].agent], citations: [events[3].citation], traces: [events[4].trace], intelWorkflow: input.intelWorkflow }] };
      return route.fulfill({ contentType: 'application/x-ndjson', body: events.map(value => JSON.stringify(value)).join('\n') + '\n' });
    }
    if (path.endsWith('/context-search')) { catalogCalls++; const input = route.request().postDataJSON(); return route.fulfill({ json: { sources: [{ id: 'catalog-record', provider: input.kind, remoteId: 'catalog-record', title: 'Catalog storm observation', excerpt: 'Policy-eligible catalog excerpt.' }], nextOffset: null, ...(input.kind === 'memory' ? { graphRevision: 19 } : {}) } }); }
    if (path.endsWith('/investigation')) {
      const input = route.request().postDataJSON(); await options.saveWait?.();
      if (options.conflict?.()) return route.fulfill({ status: 409, json: { error: 'Revision conflict' } });
      if (input.revision !== (chat.investigation?.revision || 0)) return route.fulfill({ status: 409, json: { error: 'Stale revision' } });
      chat = { ...chat, investigation: { ...input, revision: (chat.investigation?.revision || 0) + 1 } }; return route.fulfill({ json: chat });
    }
    if (path.endsWith('/memory/read')) return route.fulfill({ json: { object: { description: 'Current canonical evidence.', reviewStatus: 'draft', epistemicClass: 'observation' }, peers: [], graphRevision: 19 } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [project], conversations: [chat] } : chat });
    if (path.includes('/conversations/')) return route.fulfill({ json: chat });
    return route.fulfill({ json: { ...engines, text: '', enabled: false, items: [], servers: [], tools: [], automations: [] } });
  });
  return { calls: () => catalogCalls, chat: () => chat, setRevision: (revision: number) => { chat = { ...chat, investigation: { version: 'intel-investigation/v1', annotations: chat.investigation?.annotations || [], revision } }; } };
}

test('live plan/evidence/expert state, encrypted-chat notes, reload and search controls are wired', async ({ page }, info) => {
  await page.setViewportSize({ width: 1600, height: 900 }); const state = await fixture(page);
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  // Memory is one row of the menu, as tall as the rows beside it (owner, 25 Nov 2026: it stood out), and opens inside it.
  const more = await intelMore(page), memoryRow = more.getByRole('menuitem', { name: 'Save in Memory', exact: true });
  const deepBox = await deepThink(more).boundingBox();
  expect(Math.abs((await memoryRow.boundingBox())!.height - deepBox!.height)).toBeLessThanOrEqual(1);
  await memoryRow.click(); await expect(page.getByRole('dialog', { name: 'Memory', exact: true }).getByRole('button', { name: 'Save in Memory', exact: true })).toBeFocused();
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog', { name: 'Memory', exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Research question' }).fill('Compare storm reporting and uncertainty'); await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.research-outcome-completed')).toBeVisible();
  const rail = page.getByRole('complementary', { name: 'Investigation state' });
  await expect(rail).toContainText('1. Read the storm reporting');
  await rail.getByRole('tab', { name: 'Expert activity · 1' }).click(); await expect(rail).toContainText('Timeline verifier');
  await rail.getByRole('tab', { name: 'Source evidence · 1' }).click(); await expect(rail).toContainText('Storm observation');
  await rail.getByRole('tab', { name: 'Investigation notes · 0' }).click();
  await rail.getByLabel('Investigation annotation').fill('Check the forecast against observed totals.');
  // The evidence closes and opens beside the chat, and can take the full width; the words that are being written stay.
  const draftKept = async () => expect(rail.getByLabel('Investigation annotation')).toHaveValue('Check the forecast against observed totals.');
  await intelPlace(page,'Evidence').click(); await expect(rail).toBeHidden(); await intelPlace(page,'Evidence').click(); await draftKept();
  await rail.getByRole('button', { name: 'Use the full width', exact: true }).click(); await expect(page.locator('.intel-search-stage')).toBeHidden(); await draftKept();
  await rail.getByRole('button', { name: 'Back beside the chat', exact: true }).click(); await expect(page.locator('.intel-search-stage')).toBeVisible();
  await rail.getByLabel('Annotation type').selectOption('claim'); await rail.getByLabel('Annotation evidence').selectOption({ label: 'C1 · Storm observation' });
  await rail.getByRole('button', { name: 'Save annotation' }).click(); await expect(rail).toContainText('unverified'); await expect(rail.getByLabel('Investigation annotation')).toHaveValue('');
  expect(state.chat().investigation.annotations[0].evidence).toHaveLength(1);
  await page.reload(); await expect(intelName(page)).toHaveText('Storm investigation'); await rail.getByRole('tab', { name: 'Investigation notes · 1' }).click(); await expect(rail).toContainText('Check the forecast against observed totals.');
  await rail.getByRole('button', { name: 'Use as next question' }).click(); await expect(page.getByLabel('Research question')).toHaveValue(/Investigate this claim/);
  const search = await intelSearchField(page); await search.fill('storm'); expect(state.calls()).toBe(0);
  await search.press('Enter'); await expect(page.getByRole('listbox', { name: 'Search results' })).toContainText('Catalog storm observation'); expect(state.calls()).toBe(1);
  await search.press('Escape');
  await expect(await intelChats(page)).toContainText('Storm investigation'); await expect(page.locator('.intel-search-stage')).toBeVisible();
  await rail.getByRole('tab', { name: 'Research plan · 1' }).click();
  await page.screenshot({ path: info.outputPath('intel-workspace-investigation.png') });
});

test('workspace navigation preserves the pending stream and locks workflow changes', async ({ page }) => {
  let release!: () => void; const pending = new Promise<void>(resolve => { release = resolve; }); await fixture(page, { wait: () => pending });
  await page.goto('/tests/e2e/fixtures/intel-search.html'); await page.getByLabel('Research question').fill('Keep this investigation running'); await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.getByRole('button', { name: 'Stop run' })).toBeVisible();
  await expect(intelNewChat(page)).toBeDisabled();
  await intelPlace(page,'Workflow').click(); await expect(page.getByRole('button', { name: /^Add a step/ })).toHaveCount(0); await expect(page.getByText('You can change the steps when the answer is ready.')).toBeVisible();
  await expect(page.getByLabel('Workflow name', { exact: true })).toBeDisabled(); await expect((await intelMore(page)).getByRole('menuitem', { name: 'Save as a workflow', exact: true })).toBeDisabled(); await closeIntelMore(page);
  await intelPlace(page,'Chat').click(); await expect(page.getByRole('complementary', { name: 'Investigation state' })).toContainText('Keep this investigation running');
  release(); await intelPlace(page,'Chat').click(); await expect(page.locator('.research-outcome-completed')).toBeVisible();
  await expect(page.locator('.research-assistant-message').last()).toContainText('The forecast still needs corroboration');
});

test('revision failure preserves annotation draft and keyboard state tabs work', async ({ page }) => {
  let conflict = true; const state = await fixture(page, { conflict: () => conflict }); await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.getByLabel('Research question').fill('Create an investigation'); await page.getByRole('button', { name: 'Run research' }).click(); await expect(page.locator('.research-outcome-completed')).toBeVisible();
  const rail = page.getByRole('complementary', { name: 'Investigation state' });
  await rail.getByRole('tab', { name: 'Research plan · 1' }).focus(); await page.keyboard.press('End'); await expect(rail.getByRole('tab', { name: 'Open questions · 0' })).toBeFocused();
  await rail.getByLabel('Investigation annotation').fill('A draft that must survive conflict'); await rail.getByRole('button', { name: 'Save annotation' }).click(); await expect(rail.getByRole('alert')).toContainText('Revision conflict'); await expect(rail.getByLabel('Investigation annotation')).toHaveValue('A draft that must survive conflict');
  state.setRevision(4); conflict = false; await rail.getByRole('button', { name: 'Refresh saved annotations' }).click();
  await expect(rail).toHaveAttribute('data-revision', '4'); await expect(rail.getByLabel('Investigation annotation')).toHaveValue('A draft that must survive conflict');
  await rail.getByRole('button', { name: 'Save annotation' }).click(); await expect(rail.getByRole('tab', { name: 'Open questions · 1' })).toBeVisible(); await expect(rail).toHaveAttribute('data-revision', '5');
});

test('a delayed note save retains its revision while a new research turn is running', async ({ page }) => {
  let releaseSave!: () => void, releaseRun!: () => void; let runCount = 0, saveCount = 0;
  const saved = new Promise<void>(resolve => { releaseSave = resolve; }); const running = new Promise<void>(resolve => { releaseRun = resolve; });
  const state = await fixture(page, { saveWait: () => ++saveCount === 1 ? saved : Promise.resolve(), wait: () => ++runCount === 2 ? running : Promise.resolve() });
  await page.goto('/tests/e2e/fixtures/intel-search.html'); await page.getByLabel('Research question').fill('First turn'); await page.getByRole('button', { name: 'Run research' }).click(); await expect(page.locator('.research-outcome-completed')).toBeVisible();
  const rail = page.getByRole('complementary', { name: 'Investigation state' }); await rail.getByRole('tab', { name: 'Investigation notes · 0' }).click();
  await rail.getByLabel('Investigation annotation').fill('Retain this note'); await rail.getByRole('button', { name: 'Save annotation' }).click(); await expect(rail.getByLabel('Investigation annotation')).toBeDisabled();
  await page.getByLabel('Research question').fill('Second turn'); await page.getByRole('button', { name: 'Run research' }).click(); await expect(page.getByRole('button', { name: 'Stop run' })).toBeVisible();
  releaseSave(); await expect(rail).toHaveAttribute('data-revision', '1'); await expect(rail).toContainText('Retain this note'); await expect(page.getByRole('button', { name: 'Stop run' })).toBeVisible();
  releaseRun(); await expect(page.locator('.research-outcome-completed')).toHaveCount(2);
  await rail.getByLabel('Investigation annotation').fill('Next note'); await rail.getByRole('button', { name: 'Save annotation' }).click(); await expect(rail).toHaveAttribute('data-revision', '2');
  expect(state.chat().investigation.annotations).toHaveLength(2); expect(state.chat().turns).toHaveLength(2);
});

for (const width of [390, 980]) test(`responsive workspace keeps composer and state reachable at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 844 }); await fixture(page); await page.goto('/tests/e2e/fixtures/intel-search.html');
  await expect(page.getByRole('button', { name: 'Run research' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  // Over the chat where the window is narrow; beside it, and open from the last time, where there is room.
  const rail = page.getByRole('complementary', { name: 'Investigation state' }); if (width < 900) { await expect(rail).toBeHidden(); await intelPlace(page,'Evidence').click(); }
  await expect(rail).toBeVisible(); if (width < 900) await expect(page.getByLabel('Research question')).toBeHidden();
  await intelPlace(page,'Evidence').click(); await expect(rail).toBeHidden(); await expect(page.getByLabel('Research question')).toBeVisible();
  await page.screenshot({ path: info.outputPath(`intel-workspace-${width}.png`) });
});

test('Sources names everything a question can read by itself, and all of it can be reached in a low window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await fixture(page);
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.getByRole('button', { name: 'Sources picker', exact: true }).click();
  const scope = page.locator('.intel-source-scope').first();
  await expect(scope.locator('.intel-source-row strong')).toHaveText(['Public web', 'Posts and new reports', 'World Map, live', 'Markets, filings and scores', 'Unified Memory', 'Collected news and attachments']);
  await page.getByText('Stop at a date').first().scrollIntoViewIfNeeded();
  const box = (await page.getByText('Stop at a date').first().boundingBox())!; expect(box.y + box.height).toBeLessThanOrEqual(720);
  if (process.env.GE_SHOTS) { await scope.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.GE_SHOTS}/sources.png` }); }
});
test('shared media toggle persists, reaches the host request and displays cited images only', async ({ page }) => {
  await fixture(page);
  const submitted: any[] = [];
  await page.route('**/api/connectors/research/feed/run', async route => {
    submitted.push(route.request().postDataJSON());
    return route.fulfill({ contentType: 'application/x-ndjson', body: [
      { type: 'citation', citation: { id: 'C1', provider: 'news', remoteId: 'visual-evidence', title: 'Relevant storm image', image: 'https://example.com/verified-image.png', url: 'https://example.com/storm' } },
      { type: 'citation', citation: { id: 'C2', provider: 'news', remoteId: 'unused-candidate', title: 'Unused image candidate', image: 'https://example.com/unused.png' } },
      { type: 'completed', runId: 'fixture', state: 'completed', answer: 'The cited reporting shows the storm [C1].' },
    ].map(value => JSON.stringify(value)).join('\n') + '\n' });
  });
  await page.route('**/api/connectors/research/image?**', route => route.fulfill({ contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') }));
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  const toggle = page.getByRole('menuitemcheckbox', { name: 'More pictures', exact: true });
  await intelMore(page); await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click(); await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitem', { name: 'Sources and settings', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'More images & visuals' })).toBeChecked();
  await page.getByRole('button', { name: 'Close research settings' }).click();
  await page.reload(); await intelMore(page); await expect(toggle).toHaveAttribute('aria-checked', 'true'); await closeIntelMore(page);
  await page.getByLabel('Research question').fill('Show useful storm evidence');
  await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.research-outcome-completed')).toBeVisible();
  expect(submitted[0].mediaMode).toBe('rich');
  // Sources is one closed section under the answer (6 Dec 2026), and it draws its cards when it is opened (26 Dec 2026).
  await expect(page.locator('.research-source-image')).toHaveCount(0);
  await page.locator('.research-sources-section > button').click();
  await expect(page.locator('.research-source-image')).toBeVisible();
  await intelMore(page); await toggle.click(); await expect(toggle).toHaveAttribute('aria-checked', 'false'); await closeIntelMore(page);
  // The small photo belongs to the row of its source (22 Dec 2026); the switch decides what the next answer looks for.
  await expect(page.locator('.research-source-image')).toHaveCount(1);
  await page.getByLabel('Research question').fill('Keep the next answer compact');
  await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.research-outcome-completed')).toHaveCount(2);
  expect(submitted[1].mediaMode).toBe('standard');
});

test('indexed news continuation uses the cursor and does not query before Enter', async ({ page }) => {
  await fixture(page); const requests: any[] = [];
  await page.route('**/api/connectors/research/intel/context-search', route => {
    const input = route.request().postDataJSON(); requests.push(input);
    return route.fulfill({ json: { sources: [{ id: `page-${requests.length}`, provider: 'memory', remoteId: `page-${requests.length}`, title: `Memory page ${requests.length}`, excerpt: 'Admitted memory excerpt.' }], nextOffset: requests.length === 1 ? 12 : null, nextCursor: requests.length === 1 ? 'fixture-memory-cursor' : null, graphRevision: 19 } });
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html'); expect(requests).toHaveLength(0);
  const search = await intelSearchField(page); await search.fill('storm');
  expect(requests).toHaveLength(0);
  await search.press('Enter');
  await expect(page.getByRole('listbox', { name: 'Search results' })).toContainText('Memory page 1');
  await page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: 'Next results' }).click();
  await expect(page.getByRole('listbox', { name: 'Search results' })).toContainText('Memory page 2');
  expect(requests).toEqual([{ query: 'storm', kind: 'news', offset: 0 }, { query: 'storm', kind: 'news', offset: 0, cursor: 'fixture-memory-cursor' }]);
  await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: 'Next results' })).toHaveCount(0);
});

test('the composer uses the shared message box without a focus rectangle', async ({ page }, info) => {
  await page.setViewportSize({ width: 1720, height: 1000 }); await fixture(page);
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.getByLabel('Research question').fill('Compare the storm reports and identify what still needs corroboration.');
  await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.research-outcome-completed')).toBeVisible();
  const surface = async (selector: string) => page.locator(selector).evaluate(element => getComputedStyle(element).backgroundImage);
  // The composer is the one shared message box; the question bubble is a quiet inset, not a second panel (19 Dec 2026).
  expect(await surface('.intel-search-toolbar')).toBe(await sidebarMaterial(page));
  expect(await surface('.research-composer-box')).toBe(await tokenMaterial(page, '--ge-composer'));
  await page.getByLabel('Research question').focus();
  const text = await page.getByLabel('Research question').evaluate(element => ({ outline: getComputedStyle(element).outlineStyle, background: getComputedStyle(element).backgroundColor }));
  expect(text).toEqual({ outline: 'none', background: 'rgba(0, 0, 0, 0)' });
  await page.locator('.research-panel-scroll').evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: info.outputPath('intel-navy-chat.png') });
});

test('the bar has one way to each thing, its places stand in the true middle, and drafts stay', async ({ page }, info) => {
  await page.setViewportSize({ width: 1720, height: 1000 }); await fixture(page);
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  const draft = page.getByLabel('Research question'), bar = page.locator('.intel-search-toolbar'); await draft.fill('An unsent draft that must remain here');
  const middle = async () => page.evaluate(() => { const box = (selector: string) => { const value = document.querySelector(selector)!.getBoundingClientRect(); return value.left + value.width / 2; }; return Math.abs(box('.intel-search-toolbar') - box('.intel-places')); });
  expect(await middle()).toBeLessThan(1.5);
  await expect(bar.getByRole('button', { name: 'New chat', exact: true })).toHaveCount(1); await expect(page.getByRole('button', { name: 'New chat', exact: true })).toHaveCount(1);
  const chats = await intelChats(page), rail = page.getByRole('complementary', { name: 'Investigation state' });
  await expect(rail).toBeVisible(); await expect(draft).toBeVisible(); expect(await middle()).toBeLessThan(1.5);
  await page.waitForTimeout(350); await page.screenshot({ path: info.outputPath('intel-chats-and-evidence.png') });
  await intelPlace(page,'Workflow').click(); await expect(page.getByRole('region', { name: 'Prompt workflow editor' })).toBeVisible();
  await intelPlace(page,'Chat').click(); await expect(draft).toHaveValue('An unsent draft that must remain here');
  await page.getByRole('button', { name: 'Chats', exact: true }).click(); await expect(chats).toHaveCount(0);
  await rail.getByRole('button', { name: 'Close the evidence', exact: true }).click(); await expect(rail).toBeHidden();
  await page.reload(); await expect(page.locator('.intel-places')).toBeVisible(); await expect(chats).toHaveCount(0);
});

test('workflow names retain typed spaces, edits persist and invalid dependencies never reach a run', async ({ page }, info) => {
  await page.setViewportSize({ width: 1720, height: 1000 }); const state = await fixture(page);
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await intelPlace(page,'Workflow').click();
  const workflow = page.getByLabel('Workflow name', { exact: true });
  await workflow.fill(''); await workflow.pressSequentially('Storm response plan'); await expect(workflow).toHaveValue('Storm response plan');
  await openIntelStep(page, 'Find sources');
  await page.getByRole('button', { name: 'Rename', exact: true }).click(); const name = page.getByLabel('Name', { exact: true }); await name.fill(''); await name.pressSequentially('Primary source researcher'); await expect(name).toHaveValue('Primary source researcher');
  await name.press('Enter'); await expect(name).toHaveCount(0); await expect(intelStep(page, 'Primary source researcher')).toBeVisible();
  await page.screenshot({ path: info.outputPath('intel-refined-canvas.png') });
  // The first step cannot go earlier, so a plan cannot run in a circle.
  await expect(page.getByRole('button', { name: 'Later', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Earlier', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save workflow', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Save workflow', exact: true }).click(); await expect(page.getByRole('button',{name:'Save workflow',exact:true})).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gods-eye:intel-prompt-graph:v1')!));
  expect(saved.name).toBe('Storm response plan'); expect(saved.nodes[1].name).toBe('Primary source researcher'); expect(saved.nodes[0].dependsOn).toEqual([]);
  await page.reload();await intelPlace(page,'Workflow').click();await expect(page.getByLabel('Workflow name',{exact:true})).toHaveValue('Storm response plan');await intelPlace(page,'Chat').click();
  await page.getByLabel('Research question').fill('Use the saved workflow'); await page.getByRole('button', { name: 'Run research' }).click(); await expect(page.locator('.research-outcome-completed')).toBeVisible();
  expect(state.chat().turns[0].intelWorkflow).toEqual(saved);
});

test('context search closes cleanly, focuses results and does not leak stale responses after clearing', async ({ page }) => {
  const state = await fixture(page); let release!: () => void, started = false;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/connectors/research/intel/context-search', async route => { started = true; await pending; await route.fulfill({ json: { sources: [{ id: 'stale', provider: 'memory', remoteId: 'stale', title: 'Stale result that must not appear', excerpt: 'Old query.' }], nextOffset: null } }); });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  const search = await intelSearchField(page); await search.fill('sources');
  expect(state.calls()).toBe(0); await search.press('ArrowDown'); await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: /Find sources/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape'); await expect(search).toBeFocused(); await expect(page.getByRole('listbox', { name: 'Search results' })).toHaveCount(0);
  await search.fill('storm'); await search.press('Enter'); await expect.poll(() => started).toBe(true);
  await page.getByRole('button', { name: 'Clear context search', exact: true }).click(); release();
  await expect(search).toHaveValue(''); await expect(search).toBeFocused();
  await expect(page.getByText('Stale result that must not appear')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('opening a catalog citation dismisses the popover and keeps focus return usable', async ({ page }) => {
  await fixture(page); await page.goto('/tests/e2e/fixtures/intel-search.html');
  const search = await intelSearchField(page); await search.fill('storm');
  await search.press('Enter');
  await page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: /Catalog storm observation/ }).click();
  await expect(page.getByRole('listbox', { name: 'Search results' })).toHaveCount(0);
  // An indexed news citation is opened by its owning app; nothing arbitrary is navigated to.
  await expect(page.getByText('Open this source from its owning app. No arbitrary external URL was opened.')).toBeVisible();
  await expect(search).toBeFocused();
});

test('mobile workspace menu and canvas controls remain on screen', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 }); await fixture(page); await page.goto('/tests/e2e/fixtures/intel-search.html');
  const chats = await intelChats(page); await expect(chats.getByRole('button', { name: 'New project', exact: true })).toBeInViewport();
  await page.keyboard.press('Escape'); await expect(chats).toHaveCount(0); await expect(page.getByRole('button', { name: 'Chats', exact: true })).toBeFocused();
  await expect(intelPlace(page,'Workflow')).toBeInViewport();
  await intelPlace(page,'Workflow').click();
  await expect(intelStep(page, 'Plan')).toBeInViewport();
  await page.getByRole('button', { name: 'Add a step after Check the evidence' }).click(); const adds = page.getByRole('region', { name: 'Add a step' }); await adds.scrollIntoViewIfNeeded(); await expect(adds).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('intel-mobile-canvas.png') });
});

test('unsaved annotation follows its first saved investigation and new drafts stay isolated',async({page})=>{
  await fixture(page); await page.goto('/tests/e2e/fixtures/intel-search.html');
  const rail=page.getByRole('complementary',{name:'Investigation state'});
  await rail.getByRole('tab',{name:'Investigation notes · 0'}).click();
  await rail.getByLabel('Investigation annotation').fill('First investigation note draft');
  await page.getByLabel('Research question').fill('Create the first investigation');
  await page.getByRole('button',{name:'Run research'}).click();
  await expect(page.locator('.research-outcome-completed')).toBeVisible();
  await expect(rail.getByLabel('Investigation annotation')).toHaveValue('First investigation note draft');
  await intelNewChat(page).click();
  await expect(rail.getByLabel('Investigation annotation')).toHaveValue('');
  await rail.getByLabel('Investigation annotation').fill('Second unsaved draft');
  await intelNewChat(page).click();
  await expect(rail.getByLabel('Investigation annotation')).toHaveValue('');
});

test('closing a delayed saved-chat read cannot replace a fresh draft',async({page})=>{
  await fixture(page); let release!:()=>void,reading=false;
  const delayed=new Promise<void>(resolve=>release=resolve);
  await page.route(`**/api/connectors/research/conversations/${baseChat.id}`,async route=>{reading=true;await delayed;await route.fulfill({json:{...baseChat,title:'Late stale chat'}}).catch(()=>{});});
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  const drawer=await intelChats(page);
  await drawer.getByRole('button',{name:'Storm investigation',exact:true}).click();
  await expect.poll(()=>reading).toBe(true);
  await intelNewChat(page).click();
  await page.getByLabel('Research question').fill('Preserve my new draft'); release();
  await intelPlace(page,'Workflow').click();
  await intelPlace(page,'Chat').click();
  await expect(page.getByLabel('Research question')).toHaveValue('Preserve my new draft');
  await expect(intelName(page)).toHaveCount(0);
});

test('workspace search includes visible plans and reasoning without a catalog call',async({page})=>{
  const state=await fixture(page); await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.getByLabel('Research question').fill('Review the evidence'); await page.getByRole('button',{name:'Run research'}).click();
  await expect(page.locator('.research-outcome-completed')).toBeVisible();
  for(const text of ['Verify the timeline','kept uncertainty visible']){
    await (await intelSearchField(page)).fill(text);
    await expect(page.getByRole('listbox', { name: 'Search results' })).toContainText('Review the evidence');
  }
  expect(state.calls()).toBe(0);
});

test('pending native questions remain actionable from Canvas and State',async({page})=>{
  await fixture(page);
  await page.addInitScript(()=>{
    const original=window.fetch.bind(window);
    window.fetch=async(input,init)=>{
      if(!String(input).endsWith('/feed/run'))return original(input,init);
      return new Response(new ReadableStream({start(controller){
        const emit=(event:unknown)=>controller.enqueue(new TextEncoder().encode(JSON.stringify(event)+'\n'));
        (window as any).emitPendingQuestion=()=>emit({type:'question',question:{id:'7a96ac4a-cd4b-4ae2-b9d9-1a407b5f49de',questions:[{id:'q',header:'Scope',question:'Which time window should I compare?',options:null}]}});
        init?.signal?.addEventListener('abort',()=>controller.error(new DOMException('Stopped','AbortError')),{once:true});
      }}),{headers:{'Content-Type':'application/x-ndjson'}});
    };
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.getByLabel('Research question').fill('Pause for my scope choice'); await page.getByRole('button',{name:'Run research'}).click();
  await expect(page.getByRole('button',{name:'Stop run',exact:true})).toBeVisible();
  await intelPlace(page,'Workflow').click();
  // The run is asked for after its chat is saved; wait for it, then let the agent ask.
  await page.waitForFunction(()=>typeof (window as any).emitPendingQuestion==='function');
  await page.evaluate(()=>(window as any).emitPendingQuestion());
  const banner=page.locator('.intel-pending-banner'); await expect(banner).toContainText('agent is waiting');
  // The evidence opens beside the workflow and does not leave it (23 Dec 2026): the question is not in view there, so the notice stays.
  await intelPlace(page,'Evidence').click(); await expect(banner).toBeVisible();
  await intelPlace(page,'Evidence').click(); await expect(banner).toBeVisible();
  await banner.getByRole('button',{name:'Review in Chat'}).click();
  await expect(page.getByText('Which time window should I compare?',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Stop run',exact:true}).last().click(); await expect(banner).toHaveCount(0);
});

test('creating a saved chat explicitly carries only the current unsaved annotation',async({page})=>{
 await fixture(page);await page.goto('/tests/e2e/fixtures/intel-search.html');
 const rail=page.getByRole('complementary',{name:'Investigation state'});
 await rail.getByRole('tab',{name:'Investigation notes · 0'}).click();await rail.getByLabel('Investigation annotation').fill('Preserve this explicit-save draft');
 const chats=await intelChats(page);await chats.getByRole('button',{name:'New project',exact:true}).click();await expect(chats.getByRole('textbox',{name:'Project name'})).toBeFocused();await page.keyboard.press('Escape');
 await page.getByLabel('Research question').fill('Create the chat of this note');await page.getByRole('button',{name:'Run research'}).click();await expect(page.locator('.research-outcome-completed')).toBeVisible();
 await expect(rail.getByLabel('Investigation annotation')).toHaveValue('Preserve this explicit-save draft');
});

test('failed reasoning clears on a fresh chat and more than 512 source receipts remain inspectable', async ({ page }, info) => {
  await page.setViewportSize({ width: 1600, height: 950 }); await fixture(page);
  const chats = new Map<string, any>(); let run = 0;
  await page.route('**/api/connectors/research/conversations', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { projects: [project], conversations: [...chats.values()] } });
    const chat = { ...baseChat, id: crypto.randomUUID(), turns: [] }; chats.set(chat.id, chat);
    return route.fulfill({ json: chat });
  });
  await page.route('**/api/connectors/research/conversations/*', route => route.fulfill({ json: chats.get(new URL(route.request().url()).pathname.split('/').at(-1)!) }));
  await page.route('**/api/connectors/research/feed/run', async route => {
    const input = route.request().postDataJSON(), failed = run++ === 0;
    const citations = failed ? [] : Array.from({ length: 601 }, (_, at) => ({ id: `W:${at + 1}`, provider: 'news', remoteId: `synthetic-${at}`, title: `Synthetic source ${at + 1}`, url: `https://example.test/${at + 1}` }));
    const traces = citations.map((_: unknown, at: number) => ({ id: `T${at}`, tool: 'codex_web_search', summary: `Synthetic web activity ${at + 1}`, state: 'completed' }));
    const agents = failed ? [{ id: 'D1', name: 'Failed previous expert', task: 'Previous-chat mission', state: 'failed', summary: 'Previous-chat failure detail' }] : [];
    if (failed) await new Promise(resolve => setTimeout(resolve, 1300));
    const answer = failed ? '' : 'Synthetic collection with 601 retained receipts.';
    const state = failed ? 'failed' : 'completed';
    chats.get(input.conversationId).turns.push({ id: input.requestKey, engine: 'codex', model: 'fixture', question: input.question, answer, state, citations, traces, agents, ...(failed ? { error: 'Synthetic failure' } : {}) });
    return route.fulfill({ contentType: 'application/x-ndjson', body: [...agents.map(agent => ({ type: 'agent', agent })), ...citations.map(citation => ({ type: 'citation', citation })), ...traces.map(trace => ({ type: 'trace', trace })), { type: 'completed', runId: `fixture-${run}`, state, answer, ...(failed ? { error: 'Synthetic failure' } : {}) }].map(event => JSON.stringify(event)).join('\n') + '\n' });
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.getByLabel('Research question').fill('Previous synthetic failed investigation'); await page.getByRole('button', { name: 'Run research' }).click();
  const rail = page.getByRole('complementary', { name: 'Investigation state' });
  await rail.getByRole('tab', { name: /Expert activity/ }).click(); await expect(rail).toContainText('Previous-chat failure detail');
  // The activity strip above the composer is gone; progress lives in the run card (owner, 13 Nov).
  await expect(page.getByLabel('Investigation activity')).toHaveCount(0);
  await intelNewChat(page).click();
  await expect(rail).not.toContainText('Previous-chat failure detail'); await expect(rail).not.toContainText('Failed previous expert');
  await page.getByLabel('Research question').fill('Collect 601 synthetic sources'); await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.research-outcome-completed')).toBeVisible();
  await rail.getByRole('tab', { name: 'Source evidence · 601' }).click(); 
  // A long list adds rows while the reader scrolls (26 Dec 2026), and the last one is reached.
  const toEnd = async (row: import('@playwright/test').Locator) => { for (let at = 0; at < 30 && !await row.count(); at++) { await rail.getByText(/^Synthetic (source|web activity) \d+$/).last().scrollIntoViewIfNeeded(); await page.waitForTimeout(60); } await row.scrollIntoViewIfNeeded(); };
  expect(await rail.getByRole('button', { name: /^Synthetic source/ }).count()).toBeLessThan(200);
  await toEnd(rail.getByRole('button', { name: 'Synthetic source 601' })); await expect(rail.getByRole('button', { name: 'Synthetic source 601' })).toBeVisible();
  await rail.getByRole('tab', { name: 'Steps · 601' }).click(); await expect(rail).toContainText('Synthetic web activity 601');
  await rail.getByRole('tab', { name: 'Research plan · 0' }).click(); await expect(rail).toContainText('Collect 601 synthetic sources');
  await page.screenshot({ path: info.outputPath('intel-source-capacity-synthetic.png') });
});

for (const [width,dark] of [[480,true],[1500,false]] as const) test('Codex plugins share the Intel menu with custom servers at ' + width, async ({page},info) => {
  await page.setViewportSize({width, height:880});
  await fixture(page);
  const plugins = await mockIntelPlugins(page);
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  if (dark) await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
  await page.getByLabel('Research question').fill('Keep this question');
  const menu = await intelMore(page);
  expect(plugins.reads).toBe(0);
  await menu.getByRole('menuitem', {name:'Plugins'}).click();
  const panel = page.getByRole('region',{name:'Plugins'});
  await expect(panel).toContainText('Custom servers');
  await exerciseIntelPlugins(page, plugins, info.outputPath('synthetic-intel-plugins-'+width+'.png'));
  await panel.getByRole('button', {name:'Close plugins'}).click();
  await expect(panel).toBeHidden();
  await expect(page.getByLabel('Research question')).toHaveValue('Keep this question');
});
