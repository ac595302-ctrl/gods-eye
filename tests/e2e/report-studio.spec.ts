import { expect, test, type Page } from '@playwright/test';
import { chooseSection, openShare, shareFile } from './reportStudioActions';
import {chooseEffort,expectEffort} from './helpers/effort';
import fs from 'node:fs';
import {reportSections} from '../../src/features/report-studio/contracts/report';
const sample = JSON.parse(fs.readFileSync('tests/fixtures/report-studio-example.json', 'utf8'));
const project = { id: 'a245b85a-a170-46ca-ae4c-b4e2bb490890', name: 'Reports', workspace: 'Report Studio' };
const chatId = '90aa7ddc-0ea2-4372-a4e3-3e781becf4d6';


test.beforeEach(async ({ page }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } } });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname.includes('/research/conversations/')) return route.fulfill({ json: { id: chatId, projectId: project.id, title: 'Synthetic chat', summary: '', turns: [], updatedAt: new Date().toISOString() } });
    if (url.pathname === '/api/world-memory/studio/status') return route.fulfill({json:{state:'absent'}});
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside isolated Report Studio fixture' } });
    return route.continue();
  });
});

test('canonical route preserves the old URL and never restores Intel Search history', async ({ page }, info) => {
  const reads: string[] = [], errors: string[] = [];
  page.on('request', request => { if (request.url().includes('/research/conversations/')) reads.push(request.url()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('intel-search-last-research-chat', 'd401e5b4-dbad-4de1-99ee-ed3f0810e2a2'));
  await page.goto('/dashboard/dossier');
  await expect(page).toHaveURL(/\/dashboard\/report-studio$/);
  await expect(page.getByRole('heading', { name: 'What should this report cover?', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Summarize source material', exact: true })).toBeVisible();
  const fileChooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach sources', exact: true }).click();
  await fileChooser;
  expect(reads).toEqual([]); expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath('report-studio-empty.jpg') });
});

async function enableStudioOwner(page:Page){
  // The dedicated test workspace owns every capture. The renderer must confirm the
  // same edition from the server, even if there is no device-only Files entry.
  await page.route('**/api/world-memory/studio/**',route=>route.continue());
  await page.route('**/api/world-memory/ingest-v2',route=>route.continue());
}

async function confirmedEdition(page:Page,reportId:string){
  const found=await page.request.post('/api/world-memory/studio/status',{data:{reportId}});
  expect(found.ok()).toBeTruthy();
  const {state,recordId,sourceId,namespace,pin}=await found.json();
  expect(state).toBe('available');
  expect(sourceId).toBe('wm_app_data_files_report-studio-'+reportId);
  const opened=await page.request.post('/api/world-memory/studio/open',{data:{recordId,sourceId,namespace}});
  expect(opened.ok()).toBeTruthy();
  const edition=await opened.json();
  expect(edition.pin).toBe(pin);
  expect(edition.body.scope).toBe('report-studio-report:'+reportId);
  return {recordId,sourceId,pin,title:edition.body.content.data.title};
}

test('adaptive sections, complete PDF, JSON export and saved graphs stay usable', async ({ page }, info) => {
  await enableStudioOwner(page);
  await page.addInitScript(report => localStorage.setItem('gods-eye:report-studio:v1', JSON.stringify({ state: { reports: [report], selected: report.id }, version: 0 })), sample);
  await page.goto('/dashboard/report-studio');
  const document = page.locator('.studio-tab-panel:not([hidden]) .studio-document');
  await expect(document.getByRole('heading', { name: sample.title, exact: true })).toBeVisible();
  await chooseSection(page,'Comparison');
  await expect(document.getByRole('region', { name: 'Synthetic latency comparison', exact: true })).toBeVisible();
  await chooseSection(page,'Connections');
  const graph = document.getByRole('group', { name: 'Recorded fixture connections connections' });
  await expect(graph).toBeVisible();
  await graph.getByRole('button', { name: 'Report record', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(graph.getByRole('button', { name: 'Report record', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const sourceDownload = page.waitForEvent('download'); await shareFile(page, 'Source data');
  expect((await sourceDownload).suggestedFilename()).toContain(sample.id);
  const pdfDownload = page.waitForEvent('download'); await shareFile(page, 'PDF');
  const pdf=await pdfDownload;expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);await pdf.saveAs(info.outputPath('synthetic-complete-editorial-report.pdf'));
  await shareFile(page, 'Save to Unified Files');
  await expect(page.getByRole('status')).toContainText('Saved to Unified Files. Unified Memory confirmed this edition.',{timeout:12000});
  expect((await confirmedEdition(page,sample.id)).title).toBe(sample.title);
  await expect(page.locator('.studio-tab-panel:not([hidden]) .studio-compose')).toBeHidden();
  await page.getByRole('button', { name: 'Back to creation', exact: false }).click();
  await expect(page.locator('.studio-tab-panel:not([hidden]) .studio-compose')).toBeVisible();
  await page.getByRole('button',{name:'Reports',exact:true}).click();await page.getByRole('button', { name: sample.title, exact: false }).filter({has:page.locator('strong')}).first().click();
  await expect(page.locator('.studio-tab-panel:not([hidden]) .studio-compose')).toBeHidden();
  await page.screenshot({ path: info.outputPath('report-studio-graph.jpg') });
});

test('standard report uses independent workspace and rich source-backed visuals without selecting an expert batch', async ({ page }) => {
  let requested: Record<string, any> | null = null, created: unknown;
  const chat = { id: chatId, projectId: project.id, title: 'Synthetic report', summary: '', turns: [] as any[], updatedAt: new Date().toISOString() };
  await page.route('**/api/connectors/research/conversations', route => route.fulfill({ json: route.request().method() === 'GET' ? { projects: [], conversations: [] } : chat }));
  await page.route('**/api/connectors/research/conversations/**', route => route.fulfill({ json: chat }));
  await page.route('**/api/connectors/research/conversations/projects', async route => { created = route.request().postDataJSON(); await route.fulfill({ json: project }); });
  await page.route('**/api/connectors/research/feed/run', route => {
    requested = route.request().postDataJSON();
    chat.turns.push({ id: requested!.requestKey, engine: 'codex', model: 'fixture', question: requested!.question, answer: sample.answer, state: 'completed', traces: [], citations: sample.citations });
    return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'citation', citation: sample.citations[0] }) + '\n' + JSON.stringify({ type: 'completed', runId: 'synthetic', state: 'completed', answer: sample.answer }) + '\n' });
  });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('textbox', { name: 'Research question' }).fill('Create a synthetic report');
  await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.studio-ready-report')).toBeVisible();
  await page.locator('.studio-ready-report').click();
  await expect(page.locator('.studio-document h1')).toHaveText(sample.answer.match(/^#\s+(.+)$/m)?.[1]||'Synthetic report');
  expect(created).toMatchObject({ workspace: 'Report Studio' });
  expect(requested).toMatchObject({ purpose:'report', surface: 'intel', engine: 'codex', mediaMode: 'rich', intelWorkflow: { nativeExperts:false, deepThink: { enabled: false } } });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('intel-research-last-chat:report-studio'))).toBe(chatId);
  expect(await page.evaluate(() => localStorage.getItem('intel-search-last-research-chat'))).toBeNull();
  await page.getByRole('button',{name:'New',exact:true}).click();await page.getByRole('menuitem',{name:/^Research report/}).click();
  await expect(page.getByRole('textbox', { name: 'Research question' })).toHaveValue('');
  await expect(page.locator('.studio-tab-panel:not([hidden]) .research-turn')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'What should this report cover?', exact: true })).toBeVisible();
});
test('eight-expert report review is explicit, preserves the draft and cannot change during a run',async({page},info)=>{
  const chat={id:chatId,projectId:project.id,title:'Synthetic expert review',summary:'',turns:[] as any[],updatedAt:new Date().toISOString()};
  let requested:Record<string,any>|null=null,runs=0,finish!:()=>void;const hold=new Promise<void>(resolve=>finish=resolve);
  await page.route('**/api/connectors/research/conversations',route=>route.fulfill({json:route.request().method()==='GET'?{projects:[],conversations:[]}:chat}));
  await page.route('**/api/connectors/research/conversations/**',route=>route.fulfill({json:chat}));
  await page.route('**/api/connectors/research/conversations/projects',route=>route.fulfill({json:project}));
  await page.route('**/api/connectors/research/feed/run',async route=>{runs++;requested=route.request().postDataJSON();await hold;await route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'completed',runId:'synthetic-expert-choice',state:'completed',answer:sample.answer})+'\n'});});
  try{
    await page.goto('/dashboard/report-studio');const mode=page.getByLabel('Report research mode'),question=page.getByRole('textbox',{name:'Research question',exact:true});
    await expect(mode).toHaveValue('standard');await question.fill('Retain this explicitly requested fictional expert report');await mode.selectOption('expert-review');await expect(question).toHaveValue('Retain this explicitly requested fictional expert report');await expect(page.locator('.studio-session-bar')).toContainText('two at a time');
    const intro=await page.getByRole('heading',{name:'What should this report cover?',exact:true}).boundingBox(),scroll=await page.locator('.studio-tab-panel:not([hidden]) .research-panel-scroll').boundingBox();expect(intro!.y).toBeGreaterThanOrEqual(scroll!.y);
    await page.screenshot({path:info.outputPath('actual-component-explicit-report-mode-synthetic.png')});
    await page.getByRole('button',{name:'Run research',exact:true}).click();await expect(mode).toBeDisabled();await expect.poll(()=>requested).not.toBeNull();expect(requested).toMatchObject({purpose:'report',surface:'intel',intelWorkflow:{nativeExperts:false,deepThink:{enabled:true,count:8,concurrency:2,model:'gpt-6-luna',effort:'xhigh'}}});
    finish();await expect(page.locator('.studio-ready-report')).toBeVisible();await expect(mode).toBeEnabled();await mode.selectOption('standard');expect(runs).toBe(1);
    await page.getByRole('button',{name:'New',exact:true}).click();await page.getByRole('menuitem',{name:/^Research report/}).click();await expect(page.getByLabel('Report research mode')).toHaveValue('standard');expect(runs).toBe(1);
  }finally{finish();}
});

test('saved report retains only its own observed expert receipts after reopening',async({page})=>{
  const report={...sample,agents:[{id:'D1',name:'Synthetic verifier',task:'Inspect the supplied fixture evidence',state:'completed',summary:'Observed fixture contribution; not independent verification'}]};
  await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[value],selected:value.id},version:0})),report);
  await page.goto('/dashboard/report-studio');const document=page.locator('.studio-tab-panel:not([hidden]) .studio-document');await expect(document.getByText('1 of 1 expert contributions completed',{exact:true})).toBeVisible();await document.getByText('Expert contribution receipts · 1',{exact:true}).click();await expect(document).toContainText('Synthetic verifier');await expect(document).toContainText('not independent verification');
  await page.reload();await expect(document.getByText('1 of 1 expert contributions completed',{exact:true})).toBeVisible();await document.getByText('Expert contribution receipts · 1',{exact:true}).click();await expect(document).toContainText('Synthetic verifier');
});

test('earlier routed context is retained and explicitly attached without an automatic AI run', async ({ page }) => {
  let uploads = 0, runs = 0;
  const queue = [{ id: 'old-job', targetName: 'Earlier context', prompt: 'Summarize this fixture', packet: { fact: 'Recorded fixture' }, source: 'Legacy route', createdAt: Date.now() }];
  await page.addInitScript(value => localStorage.setItem('dossier_pending_contexts', JSON.stringify(value)), queue);
  await page.route('**/api/connectors/research/attachments', route => { uploads++; return route.fulfill({ json: { id: crypto.randomUUID(), name: 'report-context-1-of-1.txt', size: 220, kind: 'text', mime: 'text/plain' } }); });
  await page.route('**/api/connectors/research/feed/run', route => { runs++; return route.fulfill({ status: 503, json: { error: 'Never run automatically' } }); });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button',{name:'Reports',exact:true}).click();await page.getByRole('button', { name: 'Earlier context', exact: true }).click();
  await expect(page.getByLabel('Attached files',{exact:true})).toContainText('report-context-1-of-1.txt');
  await expect(page.getByRole('textbox', { name: 'Research question' })).toHaveValue('Create a source-backed report. Summarize this fixture');
  expect(uploads).toBe(1); expect(runs).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('dossier_pending_contexts')!))).toEqual(queue);
  await page.getByRole('button',{name:'New',exact:true}).click();await page.getByRole('menuitem',{name:/^Research report/}).click();
  await expect(page.locator('.studio-tab-panel:not([hidden])').getByLabel('Attached files',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Research question' })).toHaveValue('');
  expect(uploads).toBe(1);
});

test('Report Studio fits a narrow modal host and preserves the composer draft', async ({ page }) => {
  await page.setViewportSize({ width: 850, height: 750 }); await page.goto('/dashboard/report-studio');
  const input = page.getByRole('textbox', { name: 'Research question' });
  await input.fill('Unsent fixture draft');
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await expect(page.locator('.studio-tab-panel:not([hidden]) .studio-library')).toBeVisible();
  await expect(input).toBeVisible();
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await expect(input).toHaveValue('Unsent fixture draft');
  expect(await page.locator('.studio-root').evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
});

test('new report creates a distinct tab; tab switching and Reports preserve both drafts', async ({page})=>{
  await page.goto('/dashboard/report-studio');
  const question=()=>page.getByRole('textbox',{name:'Research question',exact:true});
  await question().fill('First unsent report');
  await page.getByRole('button',{name:'New',exact:true}).click();await page.getByRole('menuitem',{name:/^Research report/}).click();
  // Owner, 11 Dec 2026: one Tabs control; its menu lists the open items.
  const tabs=page.getByRole('button',{name:/^Tabs:/});
  const item=(title:string)=>page.locator('.studio-tabs-open').filter({has:page.locator('strong',{hasText:new RegExp('^'+title+'$')})});
  await expect(tabs).toHaveAccessibleName(/^Tabs: New report 2\. 2 open$/);
  await expect(question()).toHaveValue('');
  await question().fill('Second unsent report');
  await tabs.click();await expect(item('New report')).toContainText('Unsent draft');await item('New report').click();
  await expect(question()).toHaveValue('First unsent report');
  await expect(tabs).toHaveAccessibleName(/^Tabs: New report, Unsent draft\. 2 open$/);
  await page.getByRole('button',{name:'Reports',exact:true}).click();
  await expect(question()).toHaveValue('First unsent report');
  await tabs.click();await item('New report 2').click();
  await expect(question()).toHaveValue('Second unsent report');
  // The keyboard moves in the menu: it opens on the item in front, and ArrowUp then Enter opens the one above.
  await tabs.click();await expect(item('New report 2')).toBeFocused();await page.keyboard.press('ArrowUp');await page.keyboard.press('Enter');
  await expect(question()).toHaveValue('First unsent report');
  await tabs.click();await page.getByRole('button',{name:'Close New report tab',exact:true}).click();
  await page.getByRole('dialog',{name:'Close “New report”?'}).getByRole('button',{name:'Keep it open'}).click();
  await expect(tabs).toHaveAccessibleName(/2 open$/);
});

test('report library keeps more than twenty saved reports after reload',async({page})=>{
  const reports=Array.from({length:31},(_,at)=>({...sample,id:crypto.randomUUID(),title:`Retained report ${at+1}`,createdAt:at+1,updatedAt:at+1}));
  await page.addInitScript(values=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:values,selected:values[0].id},version:0})),reports);
  await page.goto('/dashboard/report-studio');await page.getByRole('button',{name:'Reports',exact:true}).click();const library=page.locator('.studio-library');
  await expect(library.getByRole('button',{name:/Retained report /})).toHaveCount(31);await expect(library.getByRole('button',{name:/Retained report 31 /})).toBeAttached();
  await page.reload();await page.getByRole('button',{name:'Reports',exact:true}).click();await expect(library.getByRole('button',{name:/Retained report /})).toHaveCount(31);
});

test('quota failure retains the original report, offers unsaved download and retries without another model call',async({page},info)=>{
  await page.addInitScript(report=>{
    localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[report],selected:report.id},version:0}));
    const set=Storage.prototype.setItem;(window as any).__blockReportSave=true;
    Storage.prototype.setItem=function(key,value){if(key==='gods-eye:report-studio:v1'&&(window as any).__blockReportSave)throw new DOMException('Synthetic quota refusal','QuotaExceededError');return set.call(this,key,value);};
  },sample);
  const chat={id:chatId,projectId:project.id,title:'Quota fixture chat',summary:'',turns:[] as any[],updatedAt:new Date().toISOString()};let calls=0;
  await page.route('**/api/connectors/research/conversations',route=>route.fulfill({json:route.request().method()==='GET'?{projects:[project],conversations:[chat]}:chat}));
  await page.route('**/api/connectors/research/conversations/**',route=>route.fulfill({json:chat}));
  await page.route('**/api/connectors/research/conversations/projects',route=>route.fulfill({json:project}));
  await page.route('**/api/connectors/research/feed/run',route=>{calls++;const input=route.request().postDataJSON(),answer='# Unsaved fixture briefing\n\nEvidence remains in the original chat [C1].';chat.turns.push({id:input.requestKey,engine:'codex',model:'fixture',question:input.question,answer,state:'completed',traces:[],citations:sample.citations});return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'citation',citation:sample.citations[0]})+'\n'+JSON.stringify({type:'completed',runId:'quota-fixture',state:'completed',answer})+'\n'});});
  await page.goto('/dashboard/report-studio');await page.getByRole('button',{name:'New',exact:true}).click();await page.getByRole('menuitem',{name:/^Research report/}).click();
  await page.getByRole('textbox',{name:'Research question'}).fill('Create a synthetic quota fixture');await page.getByRole('button',{name:'Run research'}).click();
  const failure=page.locator('.studio-save-failure');await expect(failure).toContainText('Report not saved');await expect(page.locator('.studio-ready-report')).toHaveCount(0);
  const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:report-studio:v1')!).state.reports);
  expect(await stored()).toEqual([sample]);
  const download=page.waitForEvent('download');await failure.getByRole('button',{name:'Download unsaved report',exact:true}).click();expect((await download).suggestedFilename()).toMatch(/\.json$/);expect(calls).toBe(1);
  await page.screenshot({path:info.outputPath('actual-report-component-synthetic-save-failure.png')});
  await page.evaluate(()=>(window as any).__blockReportSave=false);await failure.getByRole('button',{name:'Retry saving report',exact:true}).click();
  await expect(failure).toHaveCount(0);await expect(page.locator('.studio-ready-report')).toBeVisible();expect(calls).toBe(1);
  const reports=await stored();expect(reports).toHaveLength(2);expect(reports.find((report:any)=>report.id===sample.id)).toEqual(sample);expect(reports.some((report:any)=>report.title==='Unsaved fixture briefing')).toBe(true);
});

test('a new chat in one report tab cannot reuse or overwrite its previous report',async({page})=>{
  const chats=new Map<string,any>();let sequence=0;
  await page.route('**/api/connectors/research/conversations',route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{projects:[project],conversations:[...chats.values()]}});
    const chat={id:crypto.randomUUID(),projectId:project.id,title:'Distinct report chat',summary:'',turns:[],updatedAt:new Date().toISOString()};chats.set(chat.id,chat);return route.fulfill({json:chat});
  });
  await page.route('**/api/connectors/research/conversations/*',route=>route.fulfill({json:chats.get(new URL(route.request().url()).pathname.split('/').at(-1)!)}));
  await page.route('**/api/connectors/research/conversations/projects',route=>route.fulfill({json:project}));
  await page.route('**/api/connectors/research/feed/run',route=>{const input=route.request().postDataJSON(),answer=`# Distinct briefing ${++sequence}\n\nSynthetic report evidence [C1].`;chats.get(input.conversationId).turns.push({id:input.requestKey,engine:'codex',model:'fixture',question:input.question,answer,state:'completed',traces:[],citations:sample.citations});return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'citation',citation:sample.citations[0]})+'\n'+JSON.stringify({type:'completed',runId:'distinct-'+sequence,state:'completed',answer})+'\n'});});
  await page.goto('/dashboard/report-studio');
  await page.getByRole('textbox',{name:'Research question'}).fill('First synthetic briefing');await page.getByRole('button',{name:'Run research'}).click();await expect(page.locator('.studio-ready-report')).toHaveAccessibleName(/Distinct briefing 1/);
  await page.getByRole('button',{name:'New chat',exact:true}).click();await expect(page.locator('.studio-ready-report')).toHaveCount(0);
  await page.getByRole('textbox',{name:'Research question'}).fill('Second separate briefing');await page.getByRole('button',{name:'Run research'}).click();await expect(page.locator('.studio-ready-report')).toHaveAccessibleName(/Distinct briefing 2/);
  const reports=await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:report-studio:v1')!).state.reports);expect(reports).toHaveLength(2);expect(new Set(reports.map((report:any)=>report.id)).size).toBe(2);expect(new Set(reports.map((report:any)=>report.conversationId)).size).toBe(2);expect(reports.map((report:any)=>report.title).sort()).toEqual(['Distinct briefing 1','Distinct briefing 2']);
});

test('exported report import creates a durable independent copy, detaches chat authority and runs no research',async({page},info)=>{
  const original={...sample,conversationId:chatId};let runs=0;
  await page.addInitScript(report=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[report],selected:report.id},version:0})),original);
  await page.route('**/api/connectors/research/feed/run',route=>{runs++;return route.fulfill({status:503,json:{error:'No import-triggered research permitted'}});});
  await page.goto('/dashboard/report-studio');
  const input=page.getByLabel('Import report JSON');await input.setInputFiles({name:'exported-report.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(original))});
  await expect(page.getByRole('status')).toContainText('Report imported and saved');await page.locator('.studio-tab-panel:not([hidden]) .studio-import-provenance>summary').click();await expect(page.locator('.studio-tab-panel:not([hidden]) .studio-import-provenance')).toContainText('were not rerun');
  const reports=await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:report-studio:v1')!).state.reports);expect(reports).toHaveLength(2);
  const imported=reports.find((report:any)=>report.id!==sample.id);expect(imported.conversationId).toBeUndefined();expect(imported.importSourceId).toBe(sample.id);expect(imported.citations).toEqual(sample.citations);expect(reports.find((report:any)=>report.id===sample.id)).toEqual(original);expect(runs).toBe(0);
  await input.setInputFiles({name:'unsupported.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...sample,version:2}))});await expect(page.getByRole('status')).toContainText('does not match');expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:report-studio:v1')!).state.reports.length)).toBe(2);
  await page.screenshot({path:info.outputPath('actual-report-component-imported-synthetic.png')});
});

test('restored long failed research remains scrollable and its failure clears the composer',async({page},info)=>{
  await page.setViewportSize({width:1600,height:900});
  const error='Deep Think did not finish its host-observed expert batch. Retry or disable Deep Think for a normal research turn.';
  const text='# Historical partial briefing\n\n'+Array.from({length:90},(_,at)=>`## Section ${at+1}\n\nThis is retained partial fixture text, not a completed report. Evidence and coverage remain inspectable.\n\n`).join('');
  const turn={id:'a396ac9e-c9c0-41a6-a2d1-4ca32bfcfbf6',engine:'codex',model:'fixture',question:'Earlier failed report question',answer:'',state:'failed',traces:[],citations:[],error,messages:[{id:'partial',kind:'assistant',phase:'commentary',state:'completed',text}]};
  const chat={id:chatId,projectId:project.id,title:'Failed fixture chat',summary:'',turns:[turn],updatedAt:new Date().toISOString()};
  await page.addInitScript(id=>localStorage.setItem('intel-research-last-chat:report-studio',id),chatId);
  await page.route('**/api/connectors/research/conversations/*',route=>route.fulfill({json:chat}));
  await page.route('**/api/connectors/research/conversations/*/goal',route=>route.fulfill({json:{goal:null,note:''}}));
  await page.goto('/dashboard/report-studio');await expect(page.locator('.research-outcome-failed')).toContainText('Saved failed attempt');await expect(page.locator('.research-outcome-failed')).toContainText('This report attempt did not complete its expert review.');await expect(page.locator('.research-outcome-failed')).toContainText('Choose Standard research');await expect(page.getByLabel('Report research mode')).toHaveValue('standard');expect(chat.turns[0].error).toBe(error);
  const scroll=page.locator('.studio-tab-panel:not([hidden]) .research-panel-scroll');await scroll.evaluate(node=>node.scrollTop=node.scrollHeight);
  const failure=await page.locator('.research-outcome-failed').boundingBox(),container=await scroll.boundingBox(),composer=await page.locator('.studio-tab-panel:not([hidden]) .research-composer').boundingBox();
  const preview=await page.getByRole('button',{name:'Preview report draft',exact:true}).boundingBox();expect(preview!.y+preview!.height).toBeLessThanOrEqual(container!.y);
  expect(failure!.y+failure!.height).toBeLessThanOrEqual(container!.y+container!.height+1);expect(failure!.y+failure!.height).toBeLessThan(composer!.y);
  await scroll.evaluate(node=>node.scrollTop=0);await expect(page.getByText('Earlier failed report question',{exact:true})).toBeInViewport();await expect(page.locator('.studio-ready-report')).toHaveCount(0);
  await page.getByRole('button',{name:'Preview report draft',exact:true}).click();await expect(page.locator('.studio-live-preview')).toContainText('Working draft, not certified');await expect(page.getByRole('button',{name:'Close draft preview',exact:true})).toBeVisible();await page.getByRole('button',{name:'Close draft preview',exact:true}).click();await scroll.evaluate(node=>node.scrollTop=node.scrollHeight);await page.screenshot({path:info.outputPath('actual-component-report-controls-clearance-synthetic.png')});
  let runs=0;page.on('request',request=>{if(request.url().endsWith('/research/feed/run'))runs++;});await page.getByRole('button',{name:'Prepare retry',exact:true}).click();await expect(page.getByRole('textbox',{name:'Research question',exact:true})).toHaveValue('Earlier failed report question');await expect(page.locator('.studio-notice')).toContainText('then send when ready');expect(runs).toBe(0);expect(chat.turns[0].error).toBe(error);
});

test('preparation is excluded from expert completion counts and incomplete expert coverage stays visible',async({page})=>{
  const report={...sample,agents:[{id:'deep-context',name:'Parent evidence preparation',task:'Prepare receipts',state:'completed'},{id:'deep-plan',name:'Expert mission planning',task:'Plan batch',state:'completed'},...Array.from({length:8},(_,at)=>({id:'D'+(at+1),name:'Expert '+(at+1),task:'Synthetic contribution',state:at<4?'completed':'failed',summary:at<4?'Observed result':'Native request rate-limited'}))]};
  await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[value],selected:value.id},version:0})),report);await page.goto('/dashboard/report-studio');const cover=page.locator('.studio-report-cover');await expect(cover).toContainText('Expert gaps');await expect(cover).toContainText('4 of 8 expert contributions completed');await expect(page.locator('.studio-draft-disclaimer')).toContainText('4 expert contributions did not complete');await expect(page.locator('.studio-expert-receipts')).toContainText('Expert contribution receipts · 8');
});

test('actual eight-expert Luna output renders its precise chronology and independent expert counts',async({page},info)=>{
  test.skip(!fs.existsSync('artifacts/refinement-oct12-report/native-eight-expert-fictional-report.json'),'Explicit native fictional qualification has not been run; no automatic model call.');
  const record=JSON.parse(fs.readFileSync('artifacts/refinement-oct12-report/native-eight-expert-fictional-report.json','utf8'));
  expect(record.agents.filter((agent:any)=>/^D\d+$/.test(agent.id)&&agent.state==='completed')).toHaveLength(8);
  await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[value],selected:value.id},version:0})),record);
  await page.goto('/dashboard/report-studio');await expect(page.locator('.studio-report-preface')).toContainText('Fictional case');await expect(page.locator('.studio-report-cover')).toContainText('8 of 8 expert contributions completed');await expect(page.getByRole('heading',{name:'Executive overview',exact:true})).toHaveCount(1);
  await chooseSection(page,'Chronology');const timeline=page.getByRole('region',{name:'Harbor Laboratory fictional case chronology',exact:true});await expect(timeline).toBeVisible();
  await expect(timeline.locator('time').first()).toHaveText('2018 · year only');await expect(timeline.locator('time').nth(1)).toContainText('March 2022 · month only');await expect(timeline.locator('.research-timeline-sequence')).toContainText('Review recommended independent retesting');await expect(timeline.locator('.research-timeline-sequence')).toContainText('subsequent retest result');await expect(timeline.getByRole('button',{name:'Open source C3: 2023 review',exact:true})).toBeVisible();
  await expect(timeline.getByLabel('Find in this view')).toHaveCount(0);await expect(timeline.locator('time')).toHaveCount(4);await expect(timeline.locator('.research-timeline-sequence>li')).toHaveCount(4);
  await page.screenshot({path:info.outputPath('actual-component-native-luna-eight-expert-chronology.png')});
  await page.setViewportSize({width:760,height:900});await expect(page.locator('.studio-share-toggle')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});


test('actual standard Luna report keeps source-backed structure and timeline controls without expert claims',async({page},info)=>{
  const path='artifacts/refinement-oct12-report/native-standard-fictional-report.json';test.skip(!fs.existsSync(path),'Explicit isolated standard native qualification has not been run; no automatic model call.');
  const record=JSON.parse(fs.readFileSync(path,'utf8'));expect(record.agents).toEqual([]);
  await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[value],selected:value.id},version:0})),record);
  await page.goto('/dashboard/report-studio');await expect(page.locator('.studio-report-cover')).toContainText('3 sources');await expect(page.locator('.studio-report-cover')).not.toContainText('expert contributions');await expect(page.locator('.studio-report-cover')).not.toContainText('Expert gaps');
  await chooseSection(page,'Chronology');const timeline=page.getByRole('region',{name:'Harbor Laboratory fictional qualification chronology',exact:true});await expect(timeline).toBeVisible();await expect(timeline.locator('time').first()).toHaveText('2018 · year only');await expect(timeline.locator('time').nth(1)).toContainText('March 2022 · month only');
  const lastSection=await page.locator('.studio-report-chapter').last().boundingBox(),reading=await page.locator('.studio-report-reading').boundingBox(),sources=await page.locator('.studio-document-sources').boundingBox();expect(lastSection!.y+lastSection!.height).toBeLessThanOrEqual(reading!.y+reading!.height+1);expect(sources!.y).toBeGreaterThanOrEqual(reading!.y+reading!.height-1);
  await timeline.scrollIntoViewIfNeeded();await expect(timeline).toBeInViewport();const collapse=timeline.getByRole('button',{name:'Collapse',exact:true});expect(await collapse.evaluate(node=>{const range=document.createRange();range.selectNodeContents(node);return range.getClientRects().length;})).toBe(1);await page.screenshot({path:info.outputPath('actual-component-native-standard-fictional-report.png')});
  await page.getByRole('button',{name:'Back to creation',exact:false}).click();await expect(page.getByLabel('Report research mode')).toHaveValue('standard');await expect(page.getByRole('textbox',{name:'Research question',exact:true})).toHaveValue('');
});

test('a timed-out report keeps broad receipts and commentary, offers an explicit retry and never claims Building or a finished report',async({page},info)=>{
  const chat={id:chatId,projectId:project.id,title:'Synthetic deadline report',summary:'',turns:[],updatedAt:new Date().toISOString()};
  await page.route('**/api/connectors/research/conversations',route=>route.fulfill({json:route.request().method()==='GET'?{projects:[],conversations:[]}:chat}));
  await page.route('**/api/connectors/research/conversations/**',route=>route.fulfill({json:chat}));
  await page.route('**/api/connectors/research/conversations/projects',route=>route.fulfill({json:project}));
  let runs=0,requested:Record<string,any>={};
  await page.route('**/api/connectors/research/feed/run',route=>{runs++;requested=route.request().postDataJSON();const events=[{type:'started',runId:'synthetic-deadline'},{type:'message',message:{id:'update',kind:'assistant',phase:'commentary',state:'completed',text:'Inspected several public records. This is synthetic progress, not a report.'}},...Array.from({length:18},(_,i)=>({type:'trace',trace:{id:'synthetic-web-'+i,tool:'codex_web_search',summary:'Synthetic public search receipt',state:'completed'}})),...Array.from({length:262},(_,i)=>({type:'citation',citation:{id:'W:synthetic:'+i,provider:'news',remoteId:'source-'+i,title:'Synthetic public candidate '+i,url:'https://example.com/evidence/'+i}})),{type:'completed',runId:'synthetic-deadline',state:runs===1?'failed':'cancelled',answer:'',error:runs===1?'Report research reached its 600-second host time limit before a verified final answer. Retrieved evidence and partial output are retained. Review the question and prepare a narrower retry.':'Research was stopped. Retrieved evidence is retained; no final answer was received.'}];return route.fulfill({contentType:'application/x-ndjson',body:events.map(event=>JSON.stringify(event)).join('\n')+'\n'});});
  await page.goto('/dashboard/report-studio');await page.getByRole('textbox',{name:'Research question',exact:true}).fill('Create a synthetic broad public report');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await expect(page.locator('.research-outcome-failed')).toContainText('600-second host time limit');await expect(page.getByRole('button',{name:/^Tabs:/})).not.toContainText('Building');await expect(page.locator('.studio-ready-report')).toHaveCount(0);expect(requested).toMatchObject({purpose:'report',surface:'intel',intelWorkflow:{deepThink:{enabled:false}}});
  await expect(page.locator('.research-turn')).toContainText('262 sources');await expect(page.locator('.research-turn')).toContainText('Partial output');
  await page.locator('.research-panel-scroll').evaluate(node=>node.scrollTop=node.scrollHeight);await expect(page.locator('.research-outcome-failed')).toBeInViewport();
  await page.screenshot({path:info.outputPath('actual-report-component-synthetic-deadline-retained-evidence.png')});
  await page.getByRole('button',{name:'Prepare retry',exact:true}).click();await expect(page.getByRole('textbox',{name:'Research question',exact:true})).toHaveValue('Create a synthetic broad public report');expect(runs).toBe(1);
  await page.getByRole('button',{name:'Run research',exact:true}).click();await expect(page.locator('.research-outcome-cancelled')).toContainText('Research was stopped');await expect(page.getByRole('button',{name:'Prepare retry',exact:true})).toBeEnabled();await expect(page.getByRole('button',{name:/^Tabs:/})).not.toContainText('Building');await expect(page.locator('.studio-ready-report')).toHaveCount(0);expect(runs).toBe(2);
});

test('a restored legacy cancellation explains its unknown reason without changing the original attempt',async({page})=>{
  const error='Research stopped or reached its time limit.';
  const chat={id:chatId,projectId:project.id,title:'Earlier report',summary:'',updatedAt:new Date().toISOString(),turns:[{id:'earlier-cancelled',engine:'codex',model:'fixture',question:'Earlier broad report',answer:'',state:'cancelled',error,traces:[],citations:[],messages:[{id:'earlier-update',kind:'assistant',phase:'commentary',state:'completed',text:'Earlier partial commentary.'}]}]};
  await page.addInitScript(value=>localStorage.setItem('intel-research-last-chat:report-studio',value),chatId);
  await page.route('**/api/connectors/research/conversations',route=>route.fulfill({json:{projects:[project],conversations:[{...chat,turns:[]}]}}));await page.route('**/api/connectors/research/conversations/**',route=>route.fulfill({json:chat}));
  let runs=0;page.on('request',request=>{if(request.url().endsWith('/research/feed/run'))runs++;});
  await page.goto('/dashboard/report-studio');await expect(page.locator('.research-outcome-cancelled')).toContainText('Saved incomplete attempt');await expect(page.locator('.research-outcome-cancelled')).toContainText('does not distinguish Stop from timeout');await expect(page.locator('.research-outcome-cancelled')).not.toContainText('Saved failed attempt');
  await page.getByRole('button',{name:'Prepare retry',exact:true}).click();await expect(page.getByRole('textbox',{name:'Research question',exact:true})).toHaveValue('Earlier broad report');expect(runs).toBe(0);expect(chat.turns[0].error).toBe(error);expect(chat.turns[0].state).toBe('cancelled');
});

test('actual public-world Luna/max report renders its complete document and exports a reviewable PDF',async({page},info)=>{
  const path='artifacts/refinement-oct12-report/native-public-max-report.json';test.skip(!fs.existsSync(path),'Explicit real public native qualification has not been run; no model call from this replay.');const record=JSON.parse(fs.readFileSync(path,'utf8'));await page.setViewportSize({width:1600,height:1050});
  await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[value],selected:value.id},version:0})),record);
  await page.goto('/dashboard/report-studio');await expect(page.locator('.studio-document h1')).toHaveText(record.title);await expect(page.locator('.studio-report-cover')).not.toContainText('expert contributions');expect(await page.locator('.studio-report-chapter').count()).toBeGreaterThanOrEqual(4);
  const visualSection=reportSections(record.answer).find(section=>section.text.includes('```godseye-ui'));expect(visualSection).toBeTruthy();await chooseSection(page,visualSection!.title);const timeline=page.locator('.research-visual').first();await timeline.scrollIntoViewIfNeeded();await expect(timeline.locator('time').first()).toBeVisible();expect(await timeline.locator('time').count()).toBeGreaterThan(2);await expect(timeline.getByRole('button',{name:/Open source/}).first()).toBeVisible();await page.screenshot({path:info.outputPath('actual-component-native-public-max-report-timeline.png')});
  await chooseSection(page,'Executive overview');await page.locator('.studio-rich-document').evaluate(node=>node.scrollTop=0);await page.screenshot({path:info.outputPath('actual-component-native-public-max-report-cover.png')});
  const download=page.waitForEvent('download');await shareFile(page, 'PDF');await (await download).saveAs(info.outputPath('actual-native-public-max-report-replay.pdf'));
});

test('report owns desktop width; drawers, focus, continuous chapters and visual selection survive reading changes',async({page},info)=>{
  await page.setViewportSize({width:1600,height:1000});await page.addInitScript(report=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[report],selected:report.id},version:0})),sample);await page.goto('/dashboard/report-studio');
  const document=page.locator('.studio-rich-document');await expect(page.locator('.studio-library')).toBeHidden();expect((await document.boundingBox())!.width).toBeGreaterThan(1600*.8);// There is room for the outline here: it stands beside the report, and the button for it is not needed.
  await expect(page.locator('.studio-contents-drawer')).toBeVisible();await expect(page.getByRole('button',{name:'Contents',exact:true})).toBeHidden();await expect(page.locator('.studio-report-chapter')).toHaveCount(reportSections(sample.answer).length);
  await chooseSection(page,'Connections');const graph=page.getByRole('group',{name:'Recorded fixture connections connections'});await graph.getByRole('button',{name:'Report record',exact:true}).click();await expect(graph.getByRole('button',{name:'Report record',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Focus',exact:true}).click();expect((await document.boundingBox())!.width).toBeGreaterThan(1600*.95);await expect(graph.getByRole('button',{name:'Report record',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Reports',exact:true}).click();await expect(page.locator('.studio-library')).toBeVisible();expect((await document.boundingBox())!.width).toBeGreaterThan(1600*.95);await page.getByRole('button',{name:'Close report library',exact:true}).click();await expect(page.locator('.studio-library')).toBeHidden();
  await chooseSection(page,'Comparison');await chooseSection(page,'Connections');await expect(graph.getByRole('button',{name:'Report record',exact:true})).toHaveAttribute('aria-pressed','true');await page.screenshot({path:info.outputPath('actual-report-component-focused-editorial-synthetic.png')});
  await page.getByRole('button',{name:'Exit focus',exact:true}).press('Escape');await expect(page.getByRole('button',{name:'Focus',exact:true})).toHaveAttribute('aria-pressed','false');
  await page.getByRole('button',{name:'Ask about this report',exact:true}).click();await expect(page.getByRole('textbox',{name:'Research question',exact:true})).toBeVisible();
});

// Retained real model output; exact captured publisher bytes, no model call or operator-profile import.
test('actual Webb report renders real source photographs, qualitative comparisons and a compact chronology',async({page},info)=>{
  test.setTimeout(90000);const root='artifacts/refinement-oct12-report',path=root+'/native-webb-public-max-report.json';test.skip(!fs.existsSync(path),'The explicitly qualified public report is not available.');
  const record=JSON.parse(fs.readFileSync(path,'utf8')),manifest=JSON.parse(fs.readFileSync(root+'/webb-public-images/manifest.json','utf8'));
  await page.route('**/api/connectors/research/image?**',route=>{const entry=manifest.find((item:any)=>item.url===new URL(route.request().url()).searchParams.get('url'));return entry?route.fulfill({contentType:entry.mime,body:fs.readFileSync(root+'/webb-public-images/'+entry.file)}):route.fulfill({status:404});});
  await page.setViewportSize({width:1600,height:1100});await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[value],selected:value.id},version:0})),record);await page.goto('/dashboard/report-studio');
  await expect(page.locator('.studio-document h1')).toHaveText(record.title);await page.getByRole('button',{name:'Focus',exact:true}).click();await page.screenshot({path:info.outputPath('real-native-webb-report-cover.png')});
  await expect(page.getByRole('button',{name:'Jump to images',exact:true})).toHaveText('3 images');await expect(page.getByRole('button',{name:'Jump to interactive views',exact:true})).toHaveText('2 interactive views');await page.getByRole('button',{name:'Jump to images',exact:true}).click();const images=page.locator('.studio-rich-document .research-inline-image');await expect(images).toHaveCount(3);
  for(let index=0;index<3;index++){await images.nth(index).scrollIntoViewIfNeeded();await expect(images.nth(index)).toHaveAttribute('data-loaded','true');await expect(images.nth(index).getByRole('link',{name:'Open original image'})).toHaveAttribute('href',manifest[index].url);}
  await images.first().scrollIntoViewIfNeeded();await expect(images.first().getByRole('img')).toBeVisible();await expect.poll(()=>images.first().getByRole('img').evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBe(manifest[0].width);await expect(images.first().getByRole('link',{name:/Source:/})).toHaveAttribute('href',manifest[0].sourcePage);await page.screenshot({path:info.outputPath('real-native-webb-report-source-photo.png')});
  await chooseSection(page,'Webb and Hubble: complementary instruments');const comparison=page.getByRole('region',{name:'Hubble and Webb: different windows on the universe',exact:true});await comparison.scrollIntoViewIfNeeded();await expect(comparison.locator('.research-comparison-value')).toHaveCount(3);await expect(comparison.locator('.research-visual-items i')).toHaveCount(0);await expect(comparison.getByRole('button',{name:/Open source/}).first()).toBeVisible();await page.screenshot({path:info.outputPath('real-native-webb-report-qualitative-comparison.png')});
  await chooseSection(page,'A short chronology');const timeline=page.getByRole('region',{name:'From Hubble to Webb’s early science',exact:true});await timeline.scrollIntoViewIfNeeded();const rows=timeline.locator('.research-timeline-sequence>li');expect(await rows.count()).toBeGreaterThan(2);await expect(rows.last().locator('h5')).not.toBeEmpty();await expect(timeline.locator('.research-visual-detail')).toHaveCount(0);await expect(timeline.getByLabel('Find in this view')).toHaveCount(0);await page.screenshot({path:info.outputPath('real-native-webb-report-timeline.png')});
  const download=page.waitForEvent('download');await shareFile(page, 'PDF');await(await download).saveAs(info.outputPath('real-native-webb-illustrated-report.pdf'));
});

test('explicit model and effort survive reload while an unavailable saved choice cannot silently substitute',async({page})=>{
  let available=true,runs=0;await page.route('**/api/connectors/research/engines?**',route=>route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:available?[{id:'fixture',name:'Fixture',efforts:['low','high']},{id:'gpt-6-luna',name:'Luna fixture',efforts:['xhigh','max']}]:[{id:'fixture',name:'Fixture',efforts:['low','high']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}}));page.on('request',request=>{if(request.url().endsWith('/research/feed/run'))runs++;});
  await page.goto('/dashboard/report-studio');await page.getByRole('button',{name:'Model and reasoning picker'}).click();await chooseEffort(page,'high');await page.getByRole('button',{name:'Close picker',exact:true}).click();await page.reload();await expect(page.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Fixture · high');await page.getByRole('button',{name:'Model and reasoning picker'}).click();await page.getByRole('button',{name:'Choose model',exact:true}).click();await page.getByRole('button',{name:'Luna fixture',exact:true}).click();await chooseEffort(page,'max');await page.getByRole('button',{name:'Close picker',exact:true}).click();await expect(page.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Luna fixture · max');
  await page.reload();await expect(page.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Luna fixture · max');await page.getByRole('button',{name:'Model and reasoning picker'}).click();await page.getByRole('button',{name:'Choose model',exact:true}).click();await expect(page.getByRole('group',{name:'Research engine'}),'one installed engine is not offered as a choice (16 Dec 2026)').toHaveCount(0);await page.getByRole('button',{name:'Luna fixture',exact:true}).click();await page.getByRole('button',{name:'Close picker',exact:true}).click();await expect(page.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Luna fixture · max');await page.getByRole('textbox',{name:'Research question'}).fill('Keep this local unsent question');available=false;await page.reload();await page.getByRole('textbox',{name:'Research question'}).fill('Do not substitute another model');await expect(page.getByText('Your selected model or reasoning level is unavailable. Choose an available model; no substitution was made.',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Run research'})).toBeDisabled();expect(runs).toBe(0);
});

test('asking about a detached report stages its complete historical context and preserves an unsent draft and attachment',async({page})=>{
  await page.addInitScript(report=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[report],selected:report.id},version:0})),sample);let runs=0;const contents:string[]=[];
  await page.route('**/api/connectors/research/attachments',route=>{const body=route.request().postData()||'';contents.push(body);const name=decodeURIComponent(route.request().headers()['x-research-filename']||'attachment.txt');return route.fulfill({json:{id:crypto.randomUUID(),name,size:body.length,mime:'text/plain',kind:'text'}});});page.on('request',request=>{if(request.url().endsWith('/research/feed/run'))runs++;});
  await page.goto('/dashboard/report-studio');await page.getByRole('button',{name:'Back to creation',exact:false}).click();await page.getByRole('textbox',{name:'Research question'}).fill('My unsent follow-up');await page.getByLabel('Attach research files').setInputFiles({name:'my-existing-source.txt',mimeType:'text/plain',buffer:Buffer.from('Existing private local draft fixture')});await expect(page.getByLabel('Attached files',{exact:true})).toContainText('my-existing-source.txt');
  await page.getByRole('button',{name:'Reports',exact:true}).click();await page.locator('.studio-library').getByRole('button',{name:new RegExp(sample.title)}).click();await page.getByRole('button',{name:'Ask about this report',exact:true}).click();await expect(page.getByRole('textbox',{name:'Research question'})).toHaveValue('My unsent follow-up');await expect(page.getByLabel('Attached files',{exact:true})).toContainText('my-existing-source.txt');await expect(page.getByLabel('Attached files',{exact:true})).toContainText('report-'+sample.id);expect(contents).toHaveLength(2);expect(contents[1]).toContain(sample.answer);expect(contents[1]).toContain('Historical source receipts');expect(runs).toBe(0);
});

test('a valid single Report context chapter stays readable without an empty contents crash',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));const record={...sample,title:'Single retained chapter',answer:'## Report context\n\nThe complete supplied report context.'};await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[value],selected:value.id},version:0})),record);await page.goto('/dashboard/report-studio');await expect(page.locator('.studio-document h1')).toHaveText(record.title);await expect(page.locator('.studio-report-chapter')).toHaveCount(1);await expect(page.locator('.studio-rich-document')).toContainText('The complete supplied report context.');expect(errors).toEqual([]);
});

test('independent report exports keep separate file identities and a refused export never announces a saved file',async({page})=>{
 await enableStudioOwner(page);
 const first={...sample,id:'71000000-0000-4000-8000-000000000001',title:'Independent briefing one',answer:'# Independent briefing one\n\nRetained first conclusion.',citations:[]};
 const second={...first,id:'71000000-0000-4000-8000-000000000002',title:'Independent briefing two',answer:'# Independent briefing two\n\nRetained second conclusion.'};
 const large={...first,id:'71000000-0000-4000-8000-000000000003',title:'Oversized retained source set',citations:Array.from({length:240},(_,i)=>({id:'C'+i,provider:'news',remoteId:'R'+i,title:'Retained source '+i+' '+ 'x'.repeat(930),url:'https://example.test/'+i+'/'+ 'x'.repeat(3900)}))};
 const library=JSON.stringify({version:0,state:{reports:[first,second,large],selected:first.id}});await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',value),library);await page.goto('/dashboard/report-studio');
 const select=async(title:string)=>{
   await page.getByRole('button',{name:'Reports',exact:true}).click();
   await page.locator('.studio-library').getByRole('button',{name:title,exact:false}).click();
 };
 const save=async(id:string)=>{
   await shareFile(page,'Save to Unified Files');
   await expect(page.getByRole('status')).toContainText('Saved to Unified Files',{timeout:12000});
   return confirmedEdition(page,id);
 };
 const a=await save(first.id);
 await select(second.title);
 const b=await save(second.id);
 expect(a.recordId).not.toBe(b.recordId);
 expect([a.title,b.title]).toEqual([first.title,second.title]);
 const snapshot=()=>page.evaluate(()=>localStorage.getItem('gods-eye:report-studio:v1'));
 const before=JSON.parse((await snapshot())!);
 expect(before.state.reports).toEqual(JSON.parse(library).state.reports);
 expect(before.state.bases[first.id].pin).toBe(a.pin);
 expect(before.state.bases[second.id].pin).toBe(b.pin);
 await select(large.title);
 await shareFile(page, 'Save to Unified Files');
 await expect(page.getByRole('status')).toContainText('could not confirm this report',{timeout:12000});
 expect(await confirmedEdition(page,first.id)).toEqual(a);
 expect(await confirmedEdition(page,second.id)).toEqual(b);
 const denied=await page.request.post('/api/world-memory/studio/status',{data:{reportId:large.id}});
 expect(await denied.json()).toMatchObject({state:'absent'});
 expect(JSON.parse((await snapshot())!).state.reports).toEqual(before.state.reports);

});

test('restoring a saved brief chat never rewrites the document and follow-up uses the chosen report',async({page})=>{
 const report={...sample,conversationId:chatId},library=JSON.stringify({state:{reports:[report],selected:report.id},version:0});let reads=0,runs=0;const contents:string[]=[];
 await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',value),library);
 await page.route('**/api/connectors/research/conversations/'+chatId,route=>{reads++;return route.fulfill({json:{id:chatId,projectId:project.id,title:'Later saved conversation',summary:'',updatedAt:'2026-10-17T00:00:00Z',turns:[{id:'later-turn',engine:'codex',model:'fixture',question:'A different historical question',answer:'# A different saved answer\n\nThis belongs to a later turn, not the chosen brief.',state:'completed',traces:[],citations:[]}]}});});
 await page.route('**/api/connectors/research/attachments',route=>{const body=route.request().postData()||'';contents.push(body);return route.fulfill({json:{id:crypto.randomUUID(),name:decodeURIComponent(route.request().headers()['x-research-filename']||'attachment.txt'),size:body.length,mime:'text/plain',kind:'text'}});});
 page.on('request',request=>{if(request.url().endsWith('/research/feed/run'))runs++;});
 await page.goto('/dashboard/report-studio');await expect(page.locator('.studio-document h1')).toHaveText(report.title);await page.getByRole('button',{name:'Back to creation',exact:false}).click();await expect(page.locator('.studio-compose')).toContainText('This belongs to a later turn');await expect.poll(()=>reads).toBe(1);
 expect(await page.evaluate(()=>localStorage.getItem('gods-eye:report-studio:v1'))).toBe(library);await page.getByRole('button',{name:'Reports',exact:true}).click();await page.locator('.studio-library').getByRole('button',{name:new RegExp(report.title)}).click();await expect(page.locator('.studio-document h1')).toHaveText(report.title);
 await page.getByRole('button',{name:'Ask about this report',exact:true}).click();await expect(page.getByLabel('Attached files',{exact:true})).toContainText('report-'+report.id);expect(contents.join('')).toContain(report.answer);expect(contents.join('')).not.toContain('This belongs to a later turn');expect(runs).toBe(0);expect(await page.evaluate(()=>localStorage.getItem('gods-eye:report-studio:v1'))).toBe(library);
});

test('long chronology keeps filtering, keyboard navigation and exact sources after short-sequence simplification',async({page})=>{
 const items=Array.from({length:9},(_,i)=>({id:'day-'+i,label:'Observed entry '+(i+1),date:'2026-10-'+String(i+1).padStart(2,'0'),detail:'Retained detail '+(i+1),citationIds:['C1']}));
 const report={...sample,answer:'# Monitoring record\n\n## Chronology\n```godseye-ui\n'+JSON.stringify({version:1,kind:'timeline',title:'Nine captured observations',items})+'\n```'};
 await page.addInitScript(value=>localStorage.setItem('gods-eye:report-studio:v1',JSON.stringify({state:{reports:[value],selected:value.id},version:0})),report);
 await page.goto('/dashboard/report-studio');await chooseSection(page,'Chronology');const timeline=page.getByRole('region',{name:'Nine captured observations',exact:true});
 await timeline.getByLabel('Find in this view').fill('Observed entry 7');await expect(timeline.locator('[data-timeline-id]')).toHaveCount(1);await expect(timeline.locator('.research-visual-detail')).toContainText('Retained detail 7');
 await timeline.getByLabel('Find in this view').fill('');await timeline.locator('[data-timeline-id]').first().focus();await page.keyboard.press('End');await expect(timeline.locator('[data-timeline-id]').last()).toHaveAttribute('aria-pressed','true');await expect(timeline.locator('.research-visual-detail')).toContainText('Retained detail 9');
 await expect(timeline.getByRole('button',{name:/Open source C1:/})).toBeVisible();await timeline.getByRole('button',{name:'Previous milestone',exact:true}).click();await expect(timeline.locator('.research-visual-detail')).toContainText('Retained detail 8');
 const saved=await page.evaluate(()=>localStorage.getItem('gods-eye:report-studio:v1'));const share=await openShare(page);await expect(share.getByRole('button',{name:'PDF',exact:true})).toBeVisible();await page.keyboard.press('Escape');await expect(share).toHaveCount(0);await expect(page.locator('.studio-share-toggle')).toBeFocused();expect(await page.evaluate(()=>localStorage.getItem('gods-eye:report-studio:v1'))).toBe(saved);
});

test('a report saved by another host becomes discoverable without replacing a dirty draft',async({page})=>{
 await page.goto('/dashboard/report-studio');
 await page.evaluate(report=>{const key='gods-eye:report-studio:v1';const newValue=JSON.stringify({state:{reports:[report],selected:report.id},version:0});localStorage.setItem(key,newValue);window.dispatchEvent(new StorageEvent('storage',{key,newValue}));},sample);
 await expect(page.locator('.studio-document h1')).toHaveText(sample.title);
 await page.getByRole('button',{name:'New',exact:true}).click();await page.getByRole('menuitem',{name:/^Research report/}).click();
 await page.getByRole('textbox',{name:'Research question'}).fill('Keep my unsent draft');
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await expect(page.getByRole('textbox',{name:'Research question'})).toHaveValue('Keep my unsent draft');
});

test('closing the last report tab leaves a blank report and the closed report does not come back',async({page})=>{
 // Owner, 6 Dec 2026: the X flashed and the same report returned at once, so the tab could not be closed.
 await page.addInitScript(report=>{const key='gods-eye:report-studio:v1';if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({state:{reports:[report],selected:report.id},version:0}));},sample);
 await page.goto('/dashboard/report-studio');
 const heading=page.locator('.studio-tab-panel:not([hidden]) .studio-document h1');
 await expect(heading).toHaveText(sample.title);
 const tabs=page.getByRole('button',{name:/^Tabs:/});
 await tabs.click();await page.getByRole('button',{name:'Close '+sample.title+' tab',exact:true}).click();
 await expect(tabs).toHaveAccessibleName('Tabs: New report. 1 open');
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await page.waitForTimeout(600);
 await expect(tabs).toHaveAccessibleName('Tabs: New report. 1 open');
 await expect(heading).toHaveCount(0);
 // Owner, 11 Dec 2026: closing the one blank report again and again opened "New report 37". It has no close button.
 await tabs.click();await expect(page.locator('.studio-tabs-close')).toHaveCount(0);await page.keyboard.press('Escape');
 await expect(tabs).toBeFocused();
 // The saved report stays in Reports and opens again on request.
 await page.getByRole('button',{name:'Reports',exact:true}).click();
 await page.getByRole('button', { name: sample.title, exact: false }).filter({has:page.locator('strong')}).first().click();
 await expect(heading).toHaveText(sample.title);
});

// Gap 9 (7 Dec 2026): a report written as of a thesis view's date names the sources dated after it and those with no
// date; nothing is hidden or rewritten. SYNTHETIC dates on the fixture's citations.
test('a report as of a date names later and undated sources', async ({ page }, info) => {
  const base = sample.citations[0], { date: _date, ...undated } = base;
  const citations = [base, { ...base, id: 'synthetic-later', remoteId: 'synthetic-later', title: 'Synthetic later report', date: '2026-12-02T09:00:00Z' },
    { ...undated, id: 'synthetic-undated', remoteId: 'synthetic-undated', title: 'Synthetic undated report' }];
  const report = { ...sample, citations, asOf: '2026-11-30T18:00:00.000Z' };
  await page.addInitScript(value => localStorage.setItem('gods-eye:report-studio:v1', JSON.stringify({ state: { reports: [value], selected: value.id }, version: 0 })), report);
  await page.goto('/dashboard/report-studio');
  const note = page.locator('.studio-tab-panel:not([hidden]) .studio-document').getByRole('region', { name: 'Sources and the report date' });
  await expect(note).toContainText('As of November 30, 2026.');
  await expect(note).toContainText('must not support this report');
  await expect(note).toContainText('Published after November 30, 2026 · 1');
  await expect(note.getByRole('button', { name: 'Synthetic later report' })).toBeVisible();
  await expect(note).toContainText('No publication date · 1');
  await expect(note.getByRole('button', { name: 'Synthetic undated report' })).toBeVisible();
  await expect(note.getByRole('button', { name: base.title })).toHaveCount(0);
  await note.screenshot({ path: info.outputPath('report-as-of-note.png') });
});

test('Word and PowerPoint exports download with the report sections and numbered sources', async ({ page }, info) => {
  const apiCalls: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/citations')) apiCalls.push(request.url()); });
  await page.addInitScript(report => localStorage.setItem('gods-eye:report-studio:v1', JSON.stringify({ state: { reports: [report], selected: report.id }, version: 0 })), sample);
  await page.goto('/dashboard/report-studio');
  const document = page.locator('.studio-tab-panel:not([hidden]) .studio-document');
  await expect(document.getByRole('heading', { name: sample.title, exact: true })).toBeVisible();
  const share = await openShare(page);
  await expect(share.getByRole('button', { name: 'Word', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('report-share-file.png') });
  for (const [name, extension, part] of [['Word', 'docx', 'word/document.xml'], ['PowerPoint', 'pptx', 'ppt/presentation.xml']] as const) {
    const download = page.waitForEvent('download');
    await shareFile(page, name);
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${extension}$`));
    const saved = info.outputPath(`synthetic-report.${extension}`);
    await file.saveAs(saved);
    const bytes = fs.readFileSync(saved);
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(bytes.includes(Buffer.from(part))).toBe(true);
    expect(bytes.includes(Buffer.from('synthetic export qualification'))).toBe(true);
    expect(bytes.includes(Buffer.from('Sources'))).toBe(true);
  }
  expect(apiCalls, 'an export asks nothing of the citation route').toEqual([]);
});
