import { expect, test, type Locator, type Page } from '@playwright/test';
import { chooseSection } from './reportStudioActions';

// F-411, F-464 and F-466 (21 Dec 2026). Isolated: every service is a synthetic fixture in this file; no account, model or
// provider is reached, and every picture shows made-up data.
const reportId = '0a5a3a5e-3c1f-4a8e-9a5e-111111111111', chatId = '0a5a3a5e-3c1f-4a8e-9a5e-222222222222', project = { id: '0a5a3a5e-3c1f-4a8e-9a5e-333333333333', name: 'Reports', workspace: 'Report Studio' };
const paragraph = 'The synthetic harbor record describes one more inspection of the berth, with its date and its result. ';
const long = (name: string, count: number) => `## ${name}\n\n${Array.from({ length: count }, (_, index) => `${name}, paragraph ${index + 1}. ${paragraph.repeat(5)}`).join('\n\n')}`;
const answer = ['# Synthetic harbor report', 'A made-up report for a check.', long('First long chapter', 14), long('Second long chapter', 14), '## Short last chapter\n\nOne line.'].join('\n\n');
const report = { version: 1, id: reportId, title: 'Synthetic harbor report', question: 'Write a harbor report.', answer, citations: [{ id: 'C1', provider: 'news', remoteId: 'one', title: 'Synthetic harbor source', url: 'https://example.com/one' }], conversationId: chatId, createdAt: 1, updatedAt: 1 };
const turn = { id: 'synthetic-first-turn-0001', engine: 'codex', model: 'fixture', question: 'Write a harbor report.', answer, state: 'completed', citations: report.citations, traces: [] };
const chat = (turns: unknown[]) => ({ id: chatId, projectId: project.id, title: 'Synthetic harbor chat', summary: '', updatedAt: '2026-12-21T10:00:00.000Z', turns });

async function isolate(page: Page, turns: unknown[] = [turn], chatMayOpen: Promise<void> = Promise.resolve()) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol !== 'about:') return route.abort();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } } });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations/projects')) return route.fulfill({ json: project });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [project], conversations: [] } : chat([]) });
    if (url.pathname.includes('/research/conversations/')) { await chatMayOpen; return route.fulfill({ json: chat(turns) }); }
    if (url.pathname === '/api/world-memory/studio/status') return route.fulfill({json:{state:'absent'}});
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside the isolated Report Studio fixture' } });
    return route.continue();
  });
  await page.addInitScript(value => { if (!localStorage.getItem('gods-eye:report-studio:v1')) localStorage.setItem('gods-eye:report-studio:v1', JSON.stringify({ state: { reports: [value], selected: value.id }, version: 0 })); }, report);
}
const shown = (page: Page) => page.locator('.studio-tab-panel:not([hidden])');

test('the section label follows the heading that crossed the top, also after a long chapter', async ({ page }, info) => {
  await isolate(page);
  await page.goto('/dashboard/report-studio');
  const document = shown(page).locator('.studio-rich-document'), label = shown(page).locator('.studio-document-navigation>span strong');
  await expect(label).toHaveText('Executive overview');
  const scrollTo = (name: string, below: number) => document.evaluate((element, [title, offset]) => {
    const chapter = [...element.querySelectorAll<HTMLElement>('[data-report-section]')].find(item => item.querySelector('h2')?.textContent === title)!;
    element.scrollTop += chapter.getBoundingClientRect().top - element.getBoundingClientRect().top - Number(offset);
  }, [name, below] as const);
  await scrollTo('First long chapter', 120);
  await expect(label).toHaveText('First long chapter');
  // The second heading is near the top while the end of the first chapter still fills the lines above it.
  await scrollTo('Second long chapter', 120);
  await expect(label).toHaveText('Second long chapter');
  await page.screenshot({ path: info.outputPath('synthetic-second-chapter.png') });
  // Back up: the first chapter fills the page again and the second heading is far below.
  await scrollTo('Second long chapter', 600);
  await expect(label).toHaveText('First long chapter');
  // One jump from the second chapter to the top of the page passes the first one.
  await scrollTo('Second long chapter', 120);
  await expect(label).toHaveText('Second long chapter');
  await document.evaluate(element => { element.scrollTop = 0; });
  await expect(label).toHaveText('Executive overview');
  // A short last chapter cannot reach the top; the choice in Contents holds until the next scroll.
  await chooseSection(page, 'Short last chapter');
  await expect(label).toHaveText('Short last chapter');
  await page.waitForTimeout(300);
  await expect(label).toHaveText('Short last chapter');
});

test('the sources stand under the outline in one sidebar that folds away and stays folded', async ({ page }) => {
  await isolate(page);
  // At this width the text gets much wider without the sidebar, so the lines above the one being read wrap in another way.
  await page.setViewportSize({ width: 1240, height: 940 });
  await page.goto('/dashboard/report-studio');
  const document = shown(page).locator('.studio-rich-document'), sources = shown(page).getByRole('region', { name: 'Report sources' });
  const hide = shown(page).getByRole('button', { name: 'Hide contents and sources' }), show = shown(page).getByRole('button', { name: 'Show contents and sources' });
  await expect(sources.getByRole('listitem')).toHaveCount(report.citations.length);
  const outline = (await shown(page).locator('.studio-contents-drawer>button').last().boundingBox())!, list = (await sources.boundingBox())!, text = (await shown(page).locator('.studio-report-reading').boundingBox())!;
  expect(list.y).toBeGreaterThan(outline.y + outline.height); expect(list.x + list.width).toBeLessThanOrEqual(text.x);
  // The line that is being read stays where it is when the sidebar folds and when it comes back.
  const heading = document.getByRole('heading', { name: 'Second long chapter' });
  await document.evaluate(element => { const chapter = [...element.querySelectorAll('h2')].find(item => item.textContent === 'Second long chapter')!; element.scrollTop += chapter.getBoundingClientRect().top - element.getBoundingClientRect().top - 60; });
  const before = (await heading.boundingBox())!;
  // A plain press of the mouse: the click of the test tool scrolls the page first.
  const press = async (button: Locator) => { const box = (await button.boundingBox())!; await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
  await press(hide); await expect(sources).toBeHidden(); await expect(show).toBeFocused();
  await expect.poll(async () => { const now = (await heading.boundingBox())!; return { held: Math.abs(now.y - before.y) <= 2 || now.y - before.y, moved: now.x < before.x - 40 }; }).toEqual({ held: true, moved: true });
  await press(show); await expect(sources).toBeVisible(); await expect(hide).toBeFocused();
  await expect.poll(async () => { const now = (await heading.boundingBox())!; return { held: Math.abs(now.y - before.y) <= 2 || now.y - before.y, back: Math.abs(now.x - before.x) <= 1 }; }).toEqual({ held: true, back: true });
  // A press on a chapter in the outline puts that chapter at the top of the page, beside the sidebar and under the bar.
  const top = async () => (await heading.boundingBox())!.y - (await document.boundingBox())!.y;
  await document.evaluate(element => { element.scrollTop = 0; });
  await shown(page).locator('.studio-contents-drawer').getByRole('button', { name: 'Second long chapter' }).click();
  await expect.poll(top).toBeLessThan(120); expect(await top()).toBeGreaterThanOrEqual(8);
  // The choice is kept for the next visit, and the count on the cover opens the sources again.
  await hide.click(); await page.reload(); await expect(show).toBeVisible(); await expect(sources).toBeHidden();
  await shown(page).locator('.studio-report-facts').getByRole('button', { name: /^\d+ sources?$/ }).click();
  await expect(sources).toBeVisible(); await expect(sources.getByRole('button').first()).toBeFocused();
  // Without room for a sidebar the same list is behind Contents.
  await page.setViewportSize({ width: 760, height: 900 });
  await page.keyboard.press('Escape'); await expect(sources).toBeHidden();
  await shown(page).getByRole('button', { name: 'Contents', exact: true }).click(); await expect(sources).toBeVisible();
});

test('a complete follow-up is complete with its named warning, joins the report, and can be undone', async ({ page }, info) => {
  await isolate(page);
  const update = '## Update: the port reopened\n\nThe synthetic port opened again [C1], as one more note says [C44].';
  await page.route('**/api/connectors/research/feed/run', route => route.fulfill({ contentType: 'application/x-ndjson', body: [
    { type: 'started', runId: 'run-two' }, { type: 'citation', citation: report.citations[0] },
    { type: 'message', message: { id: 'final', kind: 'assistant', phase: 'final_answer', state: 'completed', text: update } },
    { type: 'trace', trace: { id: 'answer_check:run-two:0', tool: 'answer_check', state: 'completed', summary: '[C44] does not match a source that was read. Check what the text says there before you use it.' } },
    { type: 'completed', runId: 'run-two', state: 'completed', answer: update },
  ].map(event => JSON.stringify(event)).join('\n') + '\n' }));
  await page.goto('/dashboard/report-studio');
  await shown(page).getByRole('button', { name: 'Ask about this report' }).click();
  await page.getByRole('textbox', { name: 'Research question' }).fill('Breaking: the port reopened. Add it to the report.');
  await page.getByRole('button', { name: 'Run research', exact: true }).click();
  const last = shown(page).locator('.research-turn').last();
  await expect(last.locator('.research-turn-outcome.research-outcome-warning')).toContainText('[C44] does not match a source that was read');
  await expect(last).not.toContainText('Failed'); await expect(last).not.toContainText('Partial output');
  await expect(page.getByRole('button', { name: 'Prepare retry' })).toHaveCount(0);
  await expect(shown(page).getByText('Saved. The answer is a new section at the end of your report.')).toBeVisible();
  await last.locator('.research-turn-outcome.research-outcome-warning').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('synthetic-follow-up-warning.png') });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('gods-eye:report-studio:v1')!).state.reports[0]);
  expect((await saved()).answer).toContain('First long chapter'); expect((await saved()).answer).toContain('## Update: the port reopened');
  expect((await saved()).title).toBe('Synthetic harbor report');
  await shown(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await saved()).answer).toBe(answer);
});

test('a question written while the chat of the report still opens stays there', async ({ page }) => {
  let open = () => {}; await isolate(page, [turn], new Promise<void>(done => { open = done; }));
  await page.goto('/dashboard/report-studio');
  await shown(page).getByRole('button', { name: 'Ask about this report' }).click();
  const question = shown(page).getByRole('textbox', { name: 'Research question' });
  await question.fill('Which berth is free?'); await expect(shown(page).locator('.research-turn')).toHaveCount(0);
  open();
  await expect(shown(page).locator('.research-turn')).toHaveCount(1); await expect(question).toHaveValue('Which berth is free?');
});

test('Report Studio in its own window shows the report in view with the unsent question, and comes back the same', async ({ page, context }, info) => {
  await isolate(page);
  await page.goto('/dashboard');
  await expect(page.getByTestId('sidebar-nav-report-studio')).toBeVisible();
  // The window was opened with material from another feature: that material was taken once, when it opened.
  await page.evaluate(async () => { const { useAppStore } = await import(/* @vite-ignore */ '/src/store/useAppStore.ts' as string); useAppStore.getState().openWindow('report-studio', 'Report Studio', { question: 'Synthetic question from another feature', answer: 'Synthetic material.' }); });
  const frame = page.locator('[data-window-app="report-studio"][role="dialog"]');
  await expect(frame.getByRole('textbox', { name: 'Research question' })).toHaveValue(/Synthetic question from another feature$/);
  await frame.getByRole('button', { name: /^Reports/ }).click();
  await frame.locator('.studio-library:visible').getByRole('button', { name: /Synthetic harbor report/ }).click();
  await expect(frame.locator('.studio-report-cover:visible h1')).toHaveText('Synthetic harbor report');
  const tabsBefore = await frame.locator('.studio-tab-panel').count();
  // The report's own chat is in view with a question that was not sent.
  await shown(page).getByRole('button', { name: 'Ask about this report' }).click();
  const question = (host: Page) => host.locator('.studio-tab-panel:not([hidden])').getByRole('textbox', { name: 'Research question' });
  await question(page).fill('An unsent question about the berth');

  const opened = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Open Report Studio in its own window' }).click();
  const popup = await opened;
  await expect(question(popup)).toHaveValue('An unsent question about the berth');
  await expect(popup.locator('.studio-tab-panel')).toHaveCount(tabsBefore);
  await expect(popup.locator('.studio-tab-panel:not([hidden]) .research-turn')).toHaveCount(1);
  await popup.screenshot({ path: info.outputPath('synthetic-own-window.png') });
  await popup.locator('.studio-tab-panel:not([hidden])').getByRole('button', { name: /^Read report/ }).click();
  await expect(popup.locator('.studio-report-cover:visible h1')).toHaveText('Synthetic harbor report');

  const closed = popup.waitForEvent('close');
  await popup.getByRole('button', { name: 'Back to app' }).click();
  await closed;
  await expect(frame.locator('.studio-report-cover:visible h1')).toHaveText('Synthetic harbor report');
  await expect(frame.locator('.studio-tab-panel')).toHaveCount(tabsBefore);
  await frame.getByRole('button', { name: 'Back to creation' }).click();
  await expect(question(page)).toHaveValue('An unsent question about the berth');
});

test('a sheet, a document and a deck keep their newest text and their undo in the other window and back', async ({ page, context }, info) => {
  await isolate(page);
  await page.goto('/dashboard');
  await page.evaluate(async () => { const { useAppStore } = await import(/* @vite-ignore */ '/src/store/useAppStore.ts' as string); useAppStore.getState().openWindow('report-studio', 'Report Studio'); });
  const frame = page.locator('[data-window-app="report-studio"][role="dialog"]');
  for (const [item, label, text] of [['Blank document', 'Document title', 'Synthetic berth notes'], ['Blank deck', 'Deck title', 'Synthetic berth slides'], ['Blank sheet', 'Sheet title', 'Synthetic berth list']] as const) {
    await frame.getByRole('button', { name: 'New', exact: true }).click();
    await page.getByRole('menuitem', { name: new RegExp('^' + item) }).click();
    // A sheet is renamed from its File menu and its name shows on the tab; a document's and a deck's name is a field.
    const field = (host: Page) => shown(host).getByRole('textbox', { name: label });
    const rename = async (host: Page, name: string) => { if (label === 'Sheet title') { await shown(host).getByRole('menuitem', { name: 'File', exact: true }).click(); await host.getByRole('menuitem', { name: /^Rename/ }).click(); } await field(host).fill(name); await field(host).press('Enter'); };
    const shows = (host: Page, name: string) => label === 'Sheet title' ? expect(host.getByRole('button', { name: /^Tabs:/ })).toContainText(new RegExp(name + '(?! two)')) : expect(field(host)).toHaveValue(name);
    await rename(page, text);
    // Straight after the change: nothing waits for the device draft to be written.
    const opened = context.waitForEvent('page');
    await frame.getByRole('button', { name: 'Open Report Studio in its own window' }).click();
    const popup = await opened;
    await shows(popup, text);
    await expect(shown(popup).getByRole('button', { name: /^Undo/ }).first()).toBeEnabled();
    await popup.screenshot({ path: info.outputPath(`synthetic-own-window-${label.split(' ')[0].toLowerCase()}.png`) });
    await rename(popup, text + ' two');
    const closed = popup.waitForEvent('close');
    await popup.getByRole('button', { name: 'Back to app' }).click();
    await closed;
    await shows(page, text + ' two');
    await shown(page).getByRole('button', { name: /^Undo/ }).first().click();
    await shows(page, text);
  }
});

test('Studio keeps held IDs, never backfills at startup and can retry an exact older report', async ({page})=>{
  await isolate(page);
  const oldId='2de9d233-52ad-4115-8ef1-111111111111';
  const sourceId='wm_app_data_files_report-studio-'+oldId, namespace='saved-file-'+'a'.repeat(64);
  let captures=0,allow=false;
  await page.route('**/api/world-memory/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/library/captures'))captures++;
    if(url.pathname.endsWith('/objects')&&JSON.parse(url.searchParams.get('provenance')||'{}').sourceId===sourceId)
      return route.fulfill({json:{objects:[{id:'exact',displayLabel:'Older',metadata:{originSourceId:sourceId,payloadNamespace:namespace}}]}});
    if(url.pathname.endsWith('/studio/status')&&allow&&route.request().postDataJSON()?.reportId===oldId)
      return route.fulfill({json:{state:'available',recordId:'exact',sourceId,namespace,pin:'b'.repeat(64),expiresAt:null}});
    if(url.pathname.endsWith('/studio/open')&&allow&&route.request().postDataJSON()?.sourceId===sourceId)
      return route.fulfill({json:{pin:'b'.repeat(64),expiresAt:null,parents:false,witnessSources:[sourceId],body:{id:'report-studio-'+oldId,feature:'files',scope:'report-studio-report:'+oldId,content:{type:'report-studio-report',data:{schema:'gods-eye.report-studio.v1',...report,id:oldId,title:'Older'}}}}});
    return route.fulfill({status:403,json:{error:'unavailable'}});
  });
  await page.addInitScript(id=>{
    const open=[{reportId:id,title:'Missing'},...Array.from({length:7},(_,i)=>({title:'Held '+i}))];
    sessionStorage.setItem('gods-eye:place:report-studio:tabs',JSON.stringify({open,active:0}));
    localStorage.setItem('intel-research-last-chat:report-studio:tab:'+id,'outside');
  },oldId);
  await page.goto('/dashboard/report-studio');
  await expect(page.locator('.studio-tab-panel')).toHaveCount(8);
  await expect(shown(page).getByRole('button',{name:'Retry report'})).toBeVisible();
  allow=true;
  await shown(page).getByRole('button',{name:'Retry report'}).click();
  await expect(page.getByRole('button',{name:/^Tabs: Older.*8 open/})).toBeVisible();
  expect(await page.evaluate(id=>localStorage.getItem('intel-research-last-chat:report-studio:tab:'+id),oldId)).toBe('outside');
  expect(captures).toBe(0);
});

test('a ninth report waits for a real vacancy without replacing a held tab or the route place',async({page})=>{
  await isolate(page);
  await page.goto('/dashboard');
  const host=await page.evaluate(async()=>{
    const {useAppStore}=await import(/* @vite-ignore */ '/src/store/useAppStore.ts' as string);
    sessionStorage.setItem('gods-eye:place:report-studio:tabs',JSON.stringify({open:[{title:'Only main route'}],active:0}));
    return useAppStore.getState().openWindow('dossier','Report Studio',{reportId:'0a5a3a5e-3c1f-4a8e-9a5e-111111111111'});
  });
  const frame=page.locator('[data-window-app="report-studio"][role="dialog"]');
  const send=async(data:object)=>page.evaluate(async({id,data})=>{
    const {useAppStore}=await import(/* @vite-ignore */ '/src/store/useAppStore.ts' as string);
    useAppStore.getState().updateWindow(id,{data});
  },{id:host,data});
  await expect(frame.locator('.studio-tab-panel')).toHaveCount(1);
  for(let i=2;i<=8;i++){
    await send({question:'Material '+i});
    await expect(frame.locator('.studio-tab-panel')).toHaveCount(i);
  }
  await send({question:'Ninth request'});
  await expect(frame.getByRole('button',{name:'Cancel request'})).toBeVisible();
  await expect(frame.locator('.studio-tab-panel')).toHaveCount(8);
  await frame.getByRole('button',{name:/^Tabs:/}).click();
  await frame.locator('.studio-tabs-close').first().click();
  const confirm=page.getByRole('button',{name:'Close tab',exact:true});
  if(await confirm.isVisible())await confirm.click();
  await expect(frame.getByRole('button',{name:/^Tabs: New report.*8 open/})).toBeVisible();
  await expect(frame.getByRole('button',{name:'Cancel request'})).toHaveCount(0);
  expect(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('gods-eye:place:report-studio:tabs')!).open)).toEqual([{title:'Only main route'}]);
});
