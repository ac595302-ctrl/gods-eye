import {test,expect} from '@playwright/test';
import { intelExperts, intelPlace, setDeepThink } from './helpers/intelBar';
test('unsaved Canvas profile survives reload independently of the accepted workflow and can be discarded',async({page},info)=>{
  const engines={engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};let runs=0;
  await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(!path.startsWith('/api/'))return route.continue();if(path.endsWith('/feed/run'))runs++;if(path.endsWith('/goal'))return route.fulfill({json:{goal:null,note:'No model or native goal runs in this fixture.'}});return route.fulfill({json:{...engines,projects:[],conversations:[],text:'',enabled:false,sources:[]}});});
  await page.goto('/tests/e2e/fixtures/intel-search.html');await intelPlace(page,'Workflow').click();
  const name=page.getByLabel('Workflow name',{exact:true}),original=await name.inputValue();await name.fill('Recovered local workflow draft');
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('gods-eye:intel-prompt-graph:v1:draft'))).toContain('Recovered local workflow draft');
  await page.reload();await intelPlace(page,'Workflow').click();await expect(name).toHaveValue('Recovered local workflow draft');await expect(page.getByRole('button',{name:'Discard',exact:true})).toBeVisible();await expect(page.getByRole('button', { name: 'Save workflow', exact: true })).toBeEnabled();
  await page.screenshot({path:info.outputPath('canvas-recovered-draft.png')});await page.getByRole('button',{name:'Discard',exact:true}).click();await expect(name).toHaveValue(original);await expect(page.getByRole('button',{name:'Save workflow',exact:true})).toHaveCount(0);
  await name.fill('Explicitly accepted workflow');await page.getByRole('button',{name:'Save workflow',exact:true}).click();await page.reload();await intelPlace(page,'Workflow').click();await expect(name).toHaveValue('Explicitly accepted workflow');await expect(page.getByRole('button',{name:'Save workflow',exact:true})).toHaveCount(0);expect(runs).toBe(0);
});

test('DeepThink keeps its expert count and reasoning while its explicit parallel limit survives saving',async({page},info)=>{
  let runs=0;await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path.endsWith('/feed/run'))runs++;return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],goal:null,note:'Fixture only',text:'',enabled:false,sources:[]}});});
  await page.goto('/tests/e2e/fixtures/intel-search.html');await setDeepThink(page,true);await intelPlace(page,'Workflow').click();
  const experts=()=>intelExperts(page),together=(count:string)=>page.getByRole('group',{name:'Working together'}).getByRole('button',{name:count,exact:true}),number=page.getByRole('group',{name:'Number of experts'}).getByRole('status');
  await experts();await expect(number).toHaveText('8');await expect(page.getByRole('alert')).toContainText('The team of experts uses gpt-6-luna · xhigh. Your account does not offer this now.');await expect(together('2 at a time')).toHaveAttribute('aria-pressed','true');
  await together('One at a time').click();await page.getByRole('button',{name:'Save workflow',exact:true}).click();await page.reload();await intelPlace(page,'Workflow').click();await experts();await expect(together('One at a time')).toHaveAttribute('aria-pressed','true');await expect(number).toHaveText('8');expect(runs).toBe(0);
  await together('8 at a time').click();await expect(together('8 at a time')).toHaveAttribute('aria-pressed','true');
  await page.screenshot({path:info.outputPath('actual-canvas-component-parallel-limit-synthetic.png')});
});
