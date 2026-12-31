import { expect, test } from '@playwright/test';
import {chooseEffort,expectEffort} from './helpers/effort';

test('Global Feed is the first route: standalone discovery works while news remains pending', async ({ page }) => {
  let modelRequests = 0, releaseNews!: () => void, releaseModels!: () => void;
  const newsGate = new Promise<void>(resolve => { releaseNews = resolve; });
  const modelsGate = new Promise<void>(resolve => { releaseModels = resolve; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname === '/api/connectors/research/engines') {
      modelRequests++;
      expect(url.searchParams.get('engine')).toBe('codex');
      if (modelRequests === 1) await modelsGate;
      return route.fulfill({ json: { engineIds: ['codex', 'opencode'], engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'first-route', name: 'Cold-start Codex', efforts: ['low', 'high'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } } });
    }
    if (url.pathname === '/api/news/feed') { await newsGate; return route.fulfill({ json: { articles: [], pagination: { hasMore: false }, generatedAt: new Date().toISOString() } }); }
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.includes('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname === '/api/news/sources') return route.fulfill({ json: { sources: [] } });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside isolated startup fixture' } });
    return route.continue();
  });
  try {
    await page.goto('/dashboard/global-feed', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Ask Feed about Global News', exact: true }).click();
    const panel = page.locator('#global-feed-research');
    releaseModels();
    await expect(panel.getByRole('button', { name: 'Model and reasoning picker' })).toContainText('Cold-start Codex');
    await panel.getByRole('textbox', { name: 'Research question' }).fill('hi');
    await expect(panel.getByRole('button', { name: 'Run research' })).toBeEnabled();
    expect(modelRequests).toBe(1); // Warm-up and active pane share discovery without External Apps opening.
    expect(page.url()).toContain('/dashboard/global-feed');
    await panel.getByRole('button', { name: 'Back to feed', exact: true }).click();
    await page.getByRole('button', { name: 'Ask Feed about Global News', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Model and reasoning picker' })).toContainText('Cold-start Codex');
    expect(modelRequests).toBe(2); // Reopening revalidates live authority; display metadata is not authorization.
  } finally { releaseModels(); releaseNews(); }
});

test('Ask Feed is shared Research: automatic models, full-index sources, files, saved chats and shared reasoning choices', async ({ page }, info) => {
  const requests: Record<string, unknown>[] = [];
  const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'News research', workspace: 'Global Feed' };
  let chat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Saved news investigation', summary: '', turns: [], updatedAt: '2026-09-29T12:00:00Z' };
  await page.route('**/api/connectors/research/**', async route => {
    const path = new URL(route.request().url()).pathname, method = route.request().method();
    let body: unknown = {};
    if (path.endsWith('/engines')) { await new Promise(resolve => setTimeout(resolve, 400)); body = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture model', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } }; }
    else if (path.includes('/preferences/')) body = { text: '', enabled: false };
    else if (path.endsWith('/extensions')) body = { engine: 'codex', items: [] };
    else if (path.endsWith('/plugins')) body = { servers: [], tools: [] };
    else if (path.endsWith('/attachments') && method === 'POST') body = { id: '69e0b6bf-e69f-40cb-a6ce-437c8b8eb8ba', name: 'research.md', size: 15, mime: 'text/plain', kind: 'text' };
    else if (path.endsWith('/feed/run')) {
      const input = route.request().postDataJSON(); requests.push(input);
      return route.fulfill({ contentType: 'application/x-ndjson', body: [{ type: 'citation', citation: { id: 'C1', provider: 'news', remoteId: 'hidden-story', title: 'Unloaded story', author: 'Fixture Desk', url: 'https://example.test/hidden' } }, { type: 'completed', runId: 'fixture', state: 'completed', answer: 'Searched the index without requiring story chips [C1].' }].map(item => JSON.stringify(item)).join('\n') + '\n' });
    }
    else if (path.endsWith('/conversations')) { if (method === 'POST') await new Promise(resolve => setTimeout(resolve, 350)); body = method === 'GET' ? { projects: [project], conversations: [chat] } : chat; }
    else if (path.includes('/conversations/')) body = chat;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.route('**/api/news/feed/articles/search?**', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ articles: [{ id: 'hidden-story', title: 'Unloaded story', source: 'Fixture Desk', link: 'https://example.test/hidden', pubDate: '2026-09-29', image: '', contentSnippet: 'Outside visible cards.' }] }) }));
  await page.goto('/tests/e2e/fixtures/feed-research.html');
  await page.getByRole('button', { name: 'Toggle Ask Feed' }).click();
  const panel = page.locator('#global-feed-research'), picker = page.locator('.research-catalog-popover');
  await panel.getByRole('button', { name: 'Model and reasoning picker' }).click();
  await expect(picker.getByText('Connect Codex to see its available models.')).toHaveCount(0);
  await expect(picker.getByRole('group', { name: 'Reasoning level' })).toBeVisible();
  await chooseEffort(picker,'high');
  await expectEffort(picker,'high');
  await picker.getByRole('button', { name: 'Choose model', exact: true }).click();
  await expect(picker.getByRole('textbox', { name: 'Find research model' })).toBeVisible();
  await picker.getByRole('button', { name: 'Fixture model', exact: true }).click();
  await picker.getByRole('button', { name: 'Close picker' }).click();
  await panel.getByRole('textbox', { name: 'Research question' }).fill('Compare reporting across the entire news index');
  await panel.getByRole('button', { name: 'Run research' }).click();
  await expect(panel.locator('.research-assistant-message')).toContainText('Searched the index');
  expect(requests[0].selectedIds).toEqual([]);expect(requests[0].effort).toBe('high');
  await panel.getByRole('button', { name: 'Saved chats and projects' }).click();
  await panel.getByText('Manage current chat',{exact:true}).click();
  await expect(panel.getByRole('button', { name: 'Rename', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Saved chats and projects', exact: true }).click();
  await panel.getByRole('button', { name: 'New chat', exact: true }).click();
  await expect(panel.locator('.research-turn')).toHaveCount(0);
  const question = panel.getByRole('textbox', { name: 'Research question' });
  await question.fill('Keep this exact question');
  await panel.getByRole('button', { name: 'Sources picker' }).click();
  await panel.getByRole('searchbox', { name: 'Search all Global Feed stories' }).fill('unloaded');
  await panel.getByRole('button', { name: /Unloaded story/ }).click();
  await expect(panel.getByLabel('Attached news stories')).toContainText('Unloaded story');
  await expect(question).toHaveValue('Keep this exact question');
  await panel.getByRole('button', { name: 'Close picker' }).click();
  const files = await page.evaluateHandle(() => { const transfer = new DataTransfer(); transfer.items.add(new File(['Source evidence'], 'research.md', { type: 'text/plain' })); return transfer; });
  await panel.locator('.research-composer-box').dispatchEvent('drop', { dataTransfer: files });
  await expect(panel.getByLabel('Attached files',{exact:true})).toContainText('research.md');
  await expect(question).toHaveValue('Keep this exact question');
  await panel.getByRole('button', { name: 'Add files and harness features' }).click();
  await expect(panel.getByRole('button', { name: /^Plugins/ })).toBeVisible();
  await panel.getByRole('button', { name: /Plan mode/ }).click();
  await panel.getByRole('button', { name: 'Run research' }).click();
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1].selectedIds).toEqual(['hidden-story']);
  expect(requests[1].mode).toBe('plan');
  expect(requests[1].attachmentIds).toEqual(['69e0b6bf-e69f-40cb-a6ce-437c8b8eb8ba']);
  await panel.getByRole('button', { name: 'Model and reasoning picker' }).click();
  await page.screenshot({ path: info.outputPath('shared-feed-research.png') });
  const easing = await page.locator('.ask-feed-pane-slot').evaluate(element => getComputedStyle(element).transitionTimingFunction);
  expect(easing).toContain('0.22, 1, 0.36, 1');
  await picker.getByRole('button', { name: 'Close picker' }).click();
  await panel.getByRole('button', { name: 'New chat', exact: true }).click();
  await question.fill('Do not run after the pane closes');
  await panel.getByRole('button', { name: 'Run research' }).click();
  await panel.getByRole('button', { name: 'Back to feed', exact: true }).click();
  await expect(panel).toBeHidden();
  await page.waitForTimeout(500);
  expect(requests).toHaveLength(2);
});

test('model discovery retries without re-login and slow OpenCode never blocks Codex', async ({ page }, info) => {
  let failCodex = 504, secondaryRequests = 0, releaseSecondary!: () => void;
  const secondaryGate = new Promise<void>(resolve => { releaseSecondary = resolve; });
  await page.route('**/api/connectors/research/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/engines')) {
      const engine = url.searchParams.get('engine');
      if (engine === 'opencode') { secondaryRequests++; await secondaryGate; }
      if (engine === 'codex' && failCodex) return route.fulfill({ status: failCodex, contentType: 'application/json', body: JSON.stringify({ error: 'Codex model discovery timed out. Retry discovery; your native sign-in has not been changed.' }) });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ engineIds: ['codex', 'opencode'], engines: [{ id: engine, installed: true, authenticated: true, models: [{ id: `${engine}-fixture`, name: `${engine} fixture`, efforts: ['low', 'high'], defaultEffort: 'high' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } }) });
    }
    const body = url.pathname.includes('/preferences/') ? { text: '', enabled: false } : { projects: [], conversations: [] };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto('/tests/e2e/fixtures/feed-research.html');
    await page.getByRole('button', { name: 'Toggle Ask Feed' }).click();
    const panel = page.locator('#global-feed-research'), picker = page.locator('.research-catalog-popover');
    await panel.getByRole('button', { name: 'Model and reasoning picker' }).click();
    // A server that is still starting is retried by itself: the picker says it is loading, never "Connect".
    await expect(picker.getByText('Loading Codex models…')).toBeVisible();
    await expect(picker.getByRole('button', { name: 'Connect engine', exact: true })).toHaveCount(0);
    expect(secondaryRequests).toBe(0);
    failCodex = 0;
    // The picker opens over the hint (it is a portal): close it, then retry from the hint.
    await picker.getByRole('button', { name: 'Close picker' }).click();
    // The panel also retries by itself after 2 s; if that already loaded the models, the hint is gone. Either path
    // must reach the models without a new sign-in.
    const hint = panel.locator('.research-setup-hint');
    if (await hint.isVisible()) await hint.click({ timeout: 3000 }).catch(() => undefined);
    await panel.getByRole('button', { name: 'Model and reasoning picker' }).click();
    await expect(picker.getByRole('group', { name: 'Reasoning level' })).toBeVisible();
    await picker.getByRole('button', { name: 'Choose model', exact: true }).click();
    await picker.getByRole('button', { name: 'OpenCode', exact: true }).click();
    await expect(picker.getByText('Loading OpenCode models…')).toBeVisible();
    await picker.getByRole('button', { name: 'Codex', exact: true }).click();
    await expect(picker.getByRole('button', { name: 'codex fixture', exact: true })).toBeVisible();
    expect(secondaryRequests).toBe(1);
    releaseSecondary();
    await picker.getByRole('button', { name: 'codex fixture', exact: true }).click();
    await picker.getByRole('button', { name: 'Close picker' }).click();
    failCodex = 400;
    await panel.getByRole('button', { name: 'Research settings', exact: true }).click();
    await panel.getByRole('button', { name: 'Engine', exact: true }).click();
    await panel.getByRole('button', { name: 'Refresh engine status', exact: true }).click();
    await expect(panel.getByLabel('Research engine setup').getByRole('alert')).toContainText('Retry discovery');
    await expect(panel.getByRole('combobox', { name: 'Research model', exact: true })).toHaveCount(0);
    await panel.getByRole('button', { name: 'Close research settings' }).click();
    await panel.getByRole('button', { name: 'Model and reasoning picker' }).click();
    await expect(panel.getByRole('button', { name: 'Model and reasoning picker' })).toContainText('codex fixture');
    await expect(picker.getByRole('group', { name: 'Reasoning level' })).toBeVisible();
    await expect(picker.getByRole('button', { name: 'Retry discovery', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('model-discovery-retry.png') });
  } finally { releaseSecondary(); }
});

test('article answers offer a report without appending one or triggering another run',async({page},info)=>{
 let runs=0;const requests:any[]=[];
 await page.route('**/api/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path.endsWith('/goal'))return route.fulfill({json:{goal:null,note:''}});
   if(path.endsWith('/engines'))return route.fulfill({json:{engineIds:['codex'],engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture Codex',efforts:['low'],defaultEffort:'low'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
   if(path.endsWith('/feed/run')){runs++;requests.push(route.request().postDataJSON());return route.fulfill({contentType:'application/x-ndjson',body:[{type:'started',runId:'fixture'},{type:'completed',runId:'fixture',state:'completed',answer:'The selected report supports this concise update. A fuller investigation can compare the evidence.'}].map(item=>JSON.stringify(item)).join('\n')+'\n'});}
   if(path.includes('/preferences/'))return route.fulfill({json:{text:'',enabled:false}});
   if(path.includes('/conversations'))return route.fulfill({json:route.request().method()==='POST'?{id:'fixture-chat',title:'Fixture',turns:[]}:{projects:[],conversations:[]}});
   return route.fulfill({json:{}});
 });
 await page.goto('/tests/e2e/fixtures/feed-research.html');await page.getByRole('button',{name:'Toggle Ask Feed'}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
 const question=page.getByRole('textbox',{name:'Research question',exact:true});await question.fill('update?');await page.getByRole('button',{name:'Run research',exact:true}).click();await expect(page.getByText('The selected report supports this concise update.',{exact:false})).toBeVisible();
 await expect(page.getByRole('region',{name:'Optional investigation report'})).toBeVisible();await expect(page.getByRole('region',{name:'News investigation workspace'})).toHaveCount(0);expect(requests[0].sceneMode).toBeUndefined();
 await page.screenshot({path:info.outputPath('synthetic-direct-answer-optional-report.png')});await page.getByRole('button',{name:'Prepare report',exact:false}).click();await expect(question).toHaveValue(/Create an investigation report/);expect(runs).toBe(1);
});
