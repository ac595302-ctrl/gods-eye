import { expect, test } from '@playwright/test';
import { intelNewChat, intelPlace } from './helpers/intelBar';
const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'Investigations', workspace: 'Intel Search' };
const chat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Fixture', summary: '', turns: [], updatedAt: '2026-10-02T12:00:00Z' };
test('Intel graph editor, explicit handoff and separate Codex messages use shared controls', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  let submitted: any;
  let failed = false;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/feed/run')) {
      submitted = route.request().postDataJSON();
      const events = [
        { type: 'message', message: { id: 'scope', kind: 'assistant', phase: 'commentary', text: 'Checking the investigation scope.', state: 'completed' } },
        { type: 'message', message: { id: 'reason', kind: 'reasoning', text: 'Readable reasoning summary.', state: 'completed' } },
        { type: 'message_delta', id: 'final', kind: 'assistant', text: 'The final evidence-backed answer.' },
        { type: 'message', message: { id: 'final', kind: 'assistant', phase: 'final_answer', text: 'The final evidence-backed answer.', state: 'completed' } },
        { type: 'completed', runId: 'fixture', state: failed ? 'failed' : 'completed', answer: failed ? '' : 'The final evidence-backed answer.', ...(failed ? { error: 'Synthetic citation verification failed.' } : {}) },
      ];
      return route.fulfill({ contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event)).join('\n') + '\n' });
    }
    if (path.endsWith('/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [project], conversations: [] } : chat });
    if (path.includes('/conversations/')) return route.fulfill({ json: chat });
    return route.fulfill({ json: { ...engines, text: '', enabled: false, items: [], servers: [], automations: [] } });
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html?handoff');
  const question = page.getByRole('textbox', { name: 'Research question' });
  await expect(question).toHaveValue('Explain this article');
  await expect(page.getByLabel('Attached source context')).toContainText('Publisher story');
  expect(submitted).toBeUndefined();
  await intelPlace(page,'Workflow').click();
  await expect(page.getByRole('region', { name: 'Prompt workflow editor' })).toBeVisible();
  await page.getByRole('button', { name: 'Add a step after Check the evidence' }).click(); await page.getByRole('region', { name: 'Add a step' }).getByRole('button', { name: /Build the timeline/ }).click();
  await page.getByRole('button', { name: 'Rename', exact: true }).click(); await page.getByLabel('Name', { exact: true }).fill('Weather specialist');
  await page.getByRole('button', { name: /^Kind of step/ }).click(); await page.getByRole('menuitemradio', { name: /Study one subject/ }).click();
  await page.getByLabel('What it must do').fill('Check source dates and uncertainty before synthesis.');
  await page.getByRole('radio', { name: 'One model with helpers' }).click();
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'The workflow is saved on this device' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('intel-prompt-canvas.png') });
  await intelPlace(page,'Chat').click();
  await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.research-outcome-completed')).toHaveText('Completed');
  expect(submitted.surface).toBe('intel');
  expect(submitted.attachedContext.text).toContain('Explicit public article');
  expect(submitted.intelWorkflow.nativeExperts).toBe(true);
  expect(submitted.intelWorkflow.nodes).toHaveLength(4);
  // What the model said while it worked stands with the steps of the finished answer, not above it.
  await expect(page.locator('[data-message-id="scope"]')).toHaveCount(0);
  await page.getByRole('button', { name: /^All steps and sources/ }).click(); await page.getByText('Research updates · 1').click();
  await expect(page.locator('[data-message-id="scope"]')).toContainText('Checking the investigation scope.');
  await page.getByRole('button', { name: /^Hide details/ }).click();
  await expect(page.locator('.research-assistant-message').last()).toContainText('The final evidence-backed answer.');
  await expect(page.getByText('The final evidence-backed answer.', { exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Copy assistant message' })).toHaveCount(1);
  await page.getByText('Model reasoning').click(); await expect(page.getByRole('button', { name: 'Copy reasoning message' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Edit as new turn' }).click();
  await expect(question).toHaveValue('Explain this article');
  await expect(page.locator('.research-assistant-message').last()).toBeVisible();
  const composer = await page.locator('.research-composer').boundingBox();
  expect(composer).not.toBeNull();
  expect(composer!.y + composer!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await expect(page.getByRole('button', { name: 'Run research' })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('intel-codex-chat.png') });
  await intelNewChat(page).click();
  failed = true; await question.fill('Verification failure fixture'); await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.getByText('Partial output · this run did not complete or pass verification', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Synthetic citation verification failed.');
  expect(errors).toEqual([]);
});

test('Intel memory citations re-read canonical policy-eligible records and show read failures', async ({ page }) => {
  let failRead = false;
  let request: any;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/memory/read')) {
      request = route.request().postDataJSON();
      return failRead ? route.fulfill({ status: 403, json: { error: 'Not eligible' } }) : route.fulfill({ json: { object: { description: 'Canonical source description.', reviewStatus: 'verified', epistemicClass: 'fact' }, peers: [{}, {}], graphRevision: 12 } });
    }
    if (path.endsWith('/feed/run')) return route.fulfill({ contentType: 'application/x-ndjson', body: [
      { type: 'citation', citation: { id: 'C1', provider: 'memory', remoteId: 'canonical-fixture', title: 'Canonical record' } },
      { type: 'completed', runId: 'fixture', state: 'completed', answer: 'Source-backed finding [C1].' },
    ].map(value => JSON.stringify(value)).join('\n') + '\n' });
    if (path.endsWith('/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [project], conversations: [] } : chat });
    if (path.includes('/conversations/')) return route.fulfill({ json: chat });
    return route.fulfill({ json: { ...engines, text: '', enabled: false, items: [], servers: [], automations: [] } });
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.getByRole('textbox', { name: 'Research question' }).fill('Inspect this canonical record');
  await page.getByRole('button', { name: 'Run research' }).click();
  await page.getByRole('button', { name: 'Open source 1: Canonical record' }).click();
  const dialog = page.getByRole('dialog', { name: 'Memory citation' });
  await expect(dialog).toContainText('Canonical source description.');
  await expect(dialog).toContainText('current revision 12');
  expect(request).toEqual({ id: 'canonical-fixture', scope: {}, textOffset: 0 });
  await expect(page.getByRole('button', { name: 'Close memory citation' })).toBeFocused();
  await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible();
  failRead = true;
  await page.getByRole('button', { name: 'Open source 1: Canonical record' }).click();
  await expect(dialog.getByRole('alert')).toContainText('unavailable in this investigation scope');
  failRead = false; await dialog.getByRole('button', { name: 'Retry memory read', exact: true }).click();
  await expect(dialog).toContainText('Canonical source description.'); await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Close memory citation' })).toBeFocused();
  expect(request).toEqual({ id: 'canonical-fixture', scope: {}, textOffset: 0 });
});

test('long memory descriptions are complete, revision-bound and revoked between pages',async({page})=>{
 const text='First excerpt. '+ 'a'.repeat(2485)+'Middle excerpt. '+ 'b'.repeat(2484)+'Final canonical paragraph.';
 const revision='a'.repeat(64);let changed=false,revoked=false;const reads:any[]=[];
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/memory/read')){
   const input=route.request().postDataJSON();reads.push(input);
   if(revoked)return route.fulfill({status:403,json:{error:'Revoked'}});
   if(changed&&input.expectedTextRevision)return route.fulfill({status:409,json:{error:'Changed'}});
   const offset=input.textOffset||0,end=Math.min(offset+2500,text.length);
   return route.fulfill({json:{object:{description:text.slice(offset,end),reviewStatus:'unreviewed',epistemicClass:'claim'},peers:[],graphRevision:19,textPage:{offset,end,total:text.length,nextOffset:end<text.length?end:null,revision}}});
  }
  if(path.endsWith('/feed/run'))return route.fulfill({contentType:'application/x-ndjson',body:[{type:'citation',citation:{id:'C1',provider:'memory',remoteId:'long-record',title:'Long canonical record'}},{type:'completed',runId:'fixture',state:'completed',answer:'Inspect the recorded description [C1].'}].map(e=>JSON.stringify(e)).join('\n')+'\n'});
  if(path.endsWith('/conversations'))return route.fulfill({json:route.request().method()==='GET'?{projects:[project],conversations:[]}:chat});
  if(path.includes('/conversations/'))return route.fulfill({json:chat});
  return route.fulfill({json:{...engines,text:'',enabled:false,items:[],servers:[],automations:[]}});
 });
 await page.goto('/tests/e2e/fixtures/intel-search.html');expect(reads).toHaveLength(0);
 await page.getByLabel('Research question').fill('Inspect the long record');await page.getByRole('button',{name:'Run research'}).click();
 await page.getByRole('button',{name:'Open source 1: Long canonical record'}).click();const dialog=page.getByRole('dialog',{name:'Memory citation'});
 await expect(dialog).toContainText('First excerpt');await expect(dialog).toContainText('Full text is accessible in pages');
  await dialog.getByRole('button',{name:'Next text'}).click();await expect(dialog).toContainText('Middle excerpt');
  await expect(dialog.getByRole('button',{name:'Close memory citation'})).toBeFocused();
 expect(reads.at(-1)).toEqual({id:'long-record',scope:{},textOffset:2500,expectedTextRevision:revision});
 await dialog.getByRole('button',{name:'Next text'}).click();await expect(dialog).toContainText('Final canonical paragraph');
 await expect(dialog.getByRole('button',{name:'Next text'})).toBeDisabled();
 changed=true;await dialog.getByRole('button',{name:'Previous text'}).click();await expect(dialog.getByRole('alert')).toContainText('changed between pages');
 await expect(dialog).not.toContainText('Final canonical paragraph');
 changed=false;await dialog.getByRole('button',{name:'Retry memory read'}).click();await expect(dialog).toContainText('First excerpt');
 revoked=true;await dialog.getByRole('button',{name:'Next text'}).click();await expect(dialog.getByRole('alert')).toContainText('unavailable');
 await expect(dialog).not.toContainText('First excerpt');
});
