import { expect, test } from '@playwright/test';
import { intelMore, closeIntelMore } from './helpers/intelBar';

const project = { id:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',name:'Synthetic UI qualification',workspace:'Intel Search' };
const chat = { id:'46b272bc-0341-4933-88c9-c4c89b717e6c',projectId:project.id,title:'Visual qualification',turns:[],updatedAt:'2026-10-08T12:00:00Z' };
const engines = {engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};
const visual = { version:1,kind:'scenario',title:'Illustrative capacity comparison',unit:'units',note:'Synthetic qualification. Linear scaling is not a forecast.',items:[{id:'a',label:'Option A',value:40,detail:'Baseline option',citationIds:['C1']},{id:'b',label:'Option B',value:65,detail:'Alternative baseline'},{id:'c',label:'Option C',value:80,detail:'Higher baseline'}] };

test('relevant interactive view filters, scales, cites, collapses and obeys manual media mode',async({page},info)=>{
  let requests=0,submissions:any[]=[];
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/feed/run')){
      submissions.push(route.request().postDataJSON());
      return route.fulfill({contentType:'application/x-ndjson',body:[{type:'trace',trace:{id:'native-web:fixture',tool:'codex_web_search',summary:'Open page · https://example.test/synthetic-baselines',state:'completed'}},{type:'citation',citation:{id:'C1',provider:'memory',remoteId:'fixture',title:'Synthetic baseline source'}},{type:'completed',runId:'fixture',state:'completed',answer:'Synthetic qualification only.\n\n```godseye-ui\n'+JSON.stringify(visual)+'\n```'}].map(item=>JSON.stringify(item)).join('\n')+'\n'});
    }
    // The citation dialog reads through the research Memory route (MemoryCitation.tsx, since f9c94c4d).
    if(path.endsWith('/research/memory/read')){requests++;return route.fulfill({json:{object:{description:'Synthetic baseline source',reviewStatus:'verified',epistemicClass:'fact'},peers:[],graphRevision:1}});}
    if(path.endsWith('/goal'))return route.fulfill({json:{goal:null,note:'No goal in visual-only qualification.'}});
    if(path.endsWith('/conversations'))return route.fulfill({json:route.request().method()==='GET'?{projects:[project],conversations:[]}:chat});
    if(path.includes('/conversations/'))return route.fulfill({json:chat});
    return route.fulfill({json:{...engines,text:'',enabled:false,items:[],servers:[],automations:[]}});
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await expect(page.getByRole('heading', {name: 'What do you want to find out?'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Run research'})).toBeDisabled();
  expect(submissions).toHaveLength(0);
  const media=page.getByRole('menuitemcheckbox',{name:'More pictures',exact:true});
  const pictures=async(on:boolean)=>{await intelMore(page);if(await media.getAttribute('aria-checked')!==String(on))await media.click();await expect(media).toHaveAttribute('aria-checked',String(on));await closeIntelMore(page);};
  await pictures(true);
  await page.getByLabel('Research question').fill('Compare these synthetic capacities.');
  await page.getByRole('button',{name:'Run research'}).click();
  const view=page.getByRole('region',{name:visual.title});
  await expect(view.getByLabel('Baseline multiplier')).toBeVisible();
  await view.getByLabel('Baseline multiplier').fill('1.5');
  await expect(view.getByRole('button',{name:/Option A/})).toContainText('60');await expect(view).toContainText('units');
  // Three records need no filter field (22 Dec 2026).
  await expect(view.getByPlaceholder('Filter displayed records…')).toHaveCount(0);
  await view.getByRole('button',{name:/Option B/}).click();
  await expect(view.locator('.research-visual-detail')).toContainText('Alternative baseline');
  await view.getByRole('button',{name:/Option A/}).click();
  await view.getByRole('button',{name:/^Open source \d+: Synthetic baseline source$/}).click();
  await expect(page.getByRole('dialog',{name:'Memory citation'})).toContainText('Synthetic baseline source');
  expect(requests).toBe(1);await page.keyboard.press('Escape');
  await page.setViewportSize({width:1440,height:1000});
  await view.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('interactive-synthetic-qualified.png')});
  const run = page.getByTestId('research-run-card');
  await run.getByRole('button', {name: 'All steps and sources'}).click(); // a finished run is one line
  await expect(run.getByTestId('research-run-details')).toContainText('Open page · https://example.test/synthetic-baselines');
  await page.screenshot({path:info.outputPath('tool-activity-qualified.png')});
  await view.getByRole('button',{name:'Collapse',exact:true}).click();
  await expect(view.getByLabel('Baseline multiplier')).toHaveCount(0);
  await pictures(false);
  await page.getByLabel('Research question').fill('Second synthetic qualification with automatic media off.');
  await page.getByRole('button',{name:'Run research'}).click();
  await expect(page.getByRole('region',{name:visual.title})).toHaveCount(2);
  await expect(page.getByRole('region',{name:visual.title}).last().getByRole('button',{name:'Open view'})).toBeVisible();
  expect(submissions[0].mediaMode).toBe('rich');expect(submissions[1].mediaMode).toBe('standard');
});

test('native goal commands use metadata, prevent concurrent submission and preserve failed drafts',async({page},info)=>{
  let goals:any[]=[],objective='',runs=0,release!:()=>void,wait:Promise<void>|undefined,failed=false;
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/goal')){
      const command=route.request().postDataJSON();goals.push(command);if(command.objective)objective=command.objective;
      if(wait)await wait;
      if(failed)return route.fulfill({status:409,json:{error:'Synthetic thread binding failed'}});
      return route.fulfill({json:{goal:command.action==='clear'?null:{objective,status:command.action==='pause'?'paused':'active',tokenBudget:null,tokensUsed:0,timeUsedSeconds:0},note:'Persistent native objective. No unattended runs are started.'}});
    }
    if(path.endsWith('/feed/run')){runs++;return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'completed',runId:'fixture',state:'completed',answer:'Saved synthetic reply.'})+'\n'});}
    if(path.endsWith('/conversations'))return route.fulfill({json:route.request().method()==='GET'?{projects:[project],conversations:[]}:chat});
    if(path.includes('/conversations/'))return route.fulfill({json:chat});
    return route.fulfill({json:{...engines,text:'',enabled:false,items:[],servers:[],automations:[]}});
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  const question=page.getByLabel('Research question'),send=page.getByRole('button',{name:'Run research'});
  await question.fill('Create a saved synthetic native thread.');await send.click();
  await expect(page.locator('.research-outcome-completed')).toBeVisible();
  await expect(page.getByText('Checking the goal…')).toHaveCount(0);
  // Opening the chat and answering ask for no goal: only a command of the person does.
  expect(goals).toEqual([]);
  wait=new Promise(resolve=>{release=resolve;});
  await question.fill('/goal Compare options and identify assumptions');await send.click();
  await expect(page.getByText('Checking the goal…')).toBeVisible();
  await question.fill('Must not submit while metadata request is active.');await expect(send).toBeDisabled();
  expect(runs).toBe(1);release();wait=undefined;
  const goal=page.getByRole('region',{name:'Goal of this chat'});await expect(goal).toContainText('Compare options and identify assumptions');
  await expect(goal,'no counts before the engine reports any').not.toContainText('tokens used');
  await goal.getByRole('button',{name:'Pause',exact:true}).click();await expect(goal).toContainText('paused');
  await goal.getByRole('button',{name:'Resume',exact:true}).click();await expect(goal).toContainText('active');
  await page.screenshot({path:info.outputPath('native-goal-qualified.png')});
  await question.fill('/goal');await send.click();await expect(question).toHaveValue('');await expect(goal).toContainText('active');
  await goal.getByRole('button',{name:'Clear',exact:true}).click();await expect(goal).toContainText('No goal is set');
  // A goal that is a question of this chat already stands in the chat.
  await question.fill('/goal Create a saved synthetic native thread.');await send.click();
  await expect(goal).toContainText('active');await expect(goal).not.toContainText('Create a saved synthetic native thread.');
  failed=true;await question.fill('/goal Keep this draft on error');await send.click();
  await expect(question).toHaveValue('/goal Keep this draft on error');await expect(page.getByRole('alert')).toContainText('Synthetic thread binding failed');
  expect(goals.map(item=>item.action)).toEqual(['set','pause','resume','get','clear','set','set']);expect(runs).toBe(1);
  expect(goals.every(item=>!('threadId' in item))).toBe(true);
});
