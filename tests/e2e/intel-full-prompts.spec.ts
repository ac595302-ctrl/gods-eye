import { test, expect } from '@playwright/test';
import { intelRoleProfile } from '../../src/features/ask-ai/server/research/intelPromptCompiler';
import type { INTEL_ROLE_IDS } from '../../src/shared/intelWorkflow';
import { closeIntelMore, deepThink, intelExperts, intelMore, intelPlace, openIntelStep, setDeepThink } from './helpers/intelBar';
const main = { id:'fixture',name:'Main fixture',efforts:['low','high'] };
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path=new URL(route.request().url()).pathname;
    if(path.includes('/intel/roles/')) {
      const role=path.split('/').at(-2) as typeof INTEL_ROLE_IDS[number], profile=intelRoleProfile(role);
      return route.fulfill({json:{role,text:profile.stablePrefix,hash:profile.staticPrefixHash,version:profile.staticProfileVersion,boundary:'Host permissions remain separately enforced.'}});
    }
    return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[main,{id:'gpt-6-luna',name:'Luna fixture',efforts:['xhigh','max']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],text:'',enabled:false,items:[],servers:[],tools:[],automations:[]}});
  });
});
test('Canvas edits the actual complete V5 role text, persists it and restores the untouched default', async ({page},info)=>{
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await intelPlace(page,'Workflow').click(); await openIntelStep(page,'Plan');
  await page.getByRole('button',{name:'Edit the full instructions',exact:true}).click();
  const editor=page.getByRole('textbox',{name:'Full instructions',exact:true});
  const original=intelRoleProfile('alco-executive-orchestrator').stablePrefix;
  await expect(editor).toHaveValue(original); expect(original.length).toBeGreaterThan(40000);
  await editor.fill(original+'\nOperator fixture refinement: compare primary sources.');
  await page.getByRole('button',{name:'Use these instructions',exact:true}).click();
  await page.getByRole('button',{name:'Save workflow',exact:true}).click();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:intel-prompt-graph:v1')!).nodes[0].basePrompt)).toBe(original+'\nOperator fixture refinement: compare primary sources.');
  await page.reload(); await intelPlace(page,'Workflow').click(); await openIntelStep(page,'Plan');
  await page.getByRole('button',{name:/Edit the full instructions/}).click();
  await expect(editor).toHaveValue(original+'\nOperator fixture refinement: compare primary sources.');
  await page.getByRole('button',{name:'Go back to the original',exact:true}).click();
  await expect(editor).toHaveValue(original);
  await page.getByRole('button',{name:'Save workflow',exact:true}).click();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:intel-prompt-graph:v1')!).nodes[0].basePrompt)).toBeUndefined();
  await page.screenshot({path:info.outputPath('full-v5-prompt.jpg')});
});
test('Deep Think child count and effort are explicit and independent of the main model', async ({page},info)=>{
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await setDeepThink(page,true);
  await intelPlace(page,'Workflow').click();
  await intelExperts(page);
  await page.getByRole('button',{name:'One expert more'}).click();await page.getByRole('button',{name:'One expert more'}).click();await expect(page.getByRole('button',{name:'One expert more'})).toBeDisabled();
  await page.getByRole('button',{name:'Model and reasoning of the team'}).click();await page.getByRole('slider',{name:'Reasoning effort'}).press('End');await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Save workflow',exact:true}).click();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:intel-prompt-graph:v1')!).deepThink)).toEqual({enabled:true,count:10,concurrency:2,model:'gpt-6-luna',effort:'max'});
  await intelPlace(page,'Chat').click();
  await expect(page.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Main fixture');
  // A team costs more than one answer: the person sees that it is on beside the question, and one press turns it off.
  const team=page.getByRole('button',{name:'Deep Think with 10 experts: turn off'});await expect(team).toHaveText('Deep Think, 10 experts · ×');
  await page.screenshot({path:info.outputPath('deep-think-on.png')});
  await expect(deepThink(await intelMore(page))).toContainText('10 experts');await page.screenshot({path:info.outputPath('deep-think-menu.png')});await closeIntelMore(page);
  await team.click();await expect(team).toHaveCount(0);await expect(deepThink(await intelMore(page))).toHaveAttribute('aria-checked','false');
});

test('unapplied complete prompts survive closing, role changes, navigation and reload without becoming workflow instructions',async({page},info)=>{
  await page.goto('/tests/e2e/fixtures/intel-search.html');await intelPlace(page,'Workflow').click();await openIntelStep(page,'Plan');await page.getByRole('button',{name:'Edit the full instructions',exact:true}).click();
  const editor=page.getByRole('textbox',{name:'Full instructions',exact:true}),original=intelRoleProfile('alco-executive-orchestrator').stablePrefix,first=original+'\nUnapplied coordinator recovery fixture.';
  await editor.fill(first);await page.getByRole('button',{name:'Close the full instructions',exact:true}).click();await page.getByRole('button',{name:/Edit the full instructions/}).click();await expect(editor).toHaveValue(first);
  await openIntelStep(page, 'Find sources');const scout=intelRoleProfile('discovery-search-scout').stablePrefix+'\nDistinct unapplied scout fixture.';await expect(editor).toHaveValue(intelRoleProfile('discovery-search-scout').stablePrefix);await editor.fill(scout);
  await intelPlace(page,'Chat').click();await expect(page.getByText(/You changed the instructions of 2 steps/)).toBeVisible();
  // An unapplied draft is not a workflow change, so there is nothing to save.
  await expect((await intelMore(page)).getByRole('menuitem',{name:'Save as a workflow',exact:true})).toBeDisabled();await closeIntelMore(page);
  expect(await page.evaluate(()=>(JSON.parse(localStorage.getItem('gods-eye:intel-prompt-graph:v1')||'{}').nodes||[]).every((node:any)=>node.basePrompt===undefined))).toBe(true);
  await page.reload();await intelPlace(page,'Workflow').click();await openIntelStep(page,'Plan');await page.getByRole('button',{name:/Edit the full instructions/}).click();await expect(editor).toHaveValue(first);
  await openIntelStep(page, 'Find sources');await expect(editor).toHaveValue(scout);await expect(page.getByText('Kept on this device, not used yet.',{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('actual-canvas-component-unapplied-prompt-recovery-synthetic.png')});
  await page.getByRole('button',{name:'Use these instructions',exact:true}).click();await page.getByRole('button',{name:'Save workflow',exact:true}).click();
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:intel-prompt-graph:v1')!));expect(saved.nodes[0].basePrompt).toBeUndefined();expect(saved.nodes[1].basePrompt).toBe(scout);
  const recovery=await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:intel-full-prompt-drafts:v1')!));expect(recovery.entries).toHaveLength(1);expect(recovery.entries[0].text).toBe(first);
  await openIntelStep(page, 'Plan');await expect(editor).toHaveValue(first);await page.getByText('Instructions not used yet · 1',{exact:true}).click();await page.getByRole('button',{name:'Delete',exact:true}).click();await expect(editor).toHaveValue(original);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:intel-full-prompt-drafts:v1')!).entries)).toEqual([]);expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:intel-prompt-graph:v1')!))).toEqual(saved);

});

test('a refused prompt recovery write stays downloadable and retries without changing the workflow',async({page},info)=>{
  await page.addInitScript(()=>{const original=Storage.prototype.setItem;(window as any).__refusePromptRecovery=true;Storage.prototype.setItem=function(key,value){if(key==='gods-eye:intel-full-prompt-drafts:v1'&&(window as any).__refusePromptRecovery)throw new DOMException('Fixture quota refusal','QuotaExceededError');return original.call(this,key,value);};});
  await page.goto('/tests/e2e/fixtures/intel-search.html');await intelPlace(page,'Workflow').click();await openIntelStep(page,'Plan');await page.getByRole('button',{name:'Edit the full instructions',exact:true}).click();const editor=page.getByRole('textbox',{name:'Full instructions',exact:true}),text=intelRoleProfile('alco-executive-orchestrator').stablePrefix+'\nRecovery quota fixture.';await editor.fill(text);
  await expect(page.getByText(/changed instructions could not be kept/).first()).toBeVisible();await page.getByRole('button',{name:'Close the full instructions',exact:true}).click();await page.getByRole('button',{name:/Edit the full instructions/}).click();await expect(editor).toHaveValue(text);
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download',exact:true}).click();const file=await download;expect(file.suggestedFilename()).toContain('intel-prompt-draft-');
  await page.evaluate(()=>(window as any).__refusePromptRecovery=false);await page.getByRole('button',{name:'Try again',exact:true}).first().click();await expect(page.getByText('Kept on this device, not used yet.',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:intel-full-prompt-drafts:v1')!).entries[0].text)).toBe(text);
  await page.screenshot({path:info.outputPath('actual-canvas-component-prompt-recovery-retry-synthetic.png')});
});
