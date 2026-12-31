import {expect,test,type Page} from '@playwright/test';
import { intelChats, intelNewChat, intelPlace } from './helpers/intelBar';
/** The chats beside the conversation of Intel Search (23 Dec 2026). SYNTHETIC chats; no model runs. */
const home={id:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',name:'Investigations',workspace:'Intel Search'};
const desk={id:'01df548a-9824-41e9-ab9a-c0ea4d96bb65',name:'Stock Desk research',workspace:'Stock Desk'};
const at=(days:number)=>new Date(Date.now()-days*86_400_000).toISOString(),id=(value:number)=>`46b272bc-0341-4933-88c9-${String(value).padStart(12,'0')}`;
type Chat={id:string;projectId:string;title:string;summary:string;updatedAt:string;turns:unknown[];archived?:boolean};
const chat=(value:number,title:string,days:number,more:Partial<Chat>={}):Chat=>({id:id(value),projectId:home.id,title,summary:'',updatedAt:at(days),turns:[],...more});
const first=()=>[chat(1,'Which ports reopened after the storm, and who confirmed it?',0),chat(2,'Compare the carbon price of Canada and the EU',1),chat(3,'Who owns the new cable to the islands?',40),
  chat(4,'What did the chip maker say about its second plant?',2,{projectId:desk.id}),chat(5,'An old question about ferry routes',90,{archived:true})];
async function answers(page:Page,chats=first(),failing=false){
  const state={chats,projects:[home,desk] as Array<{id:string;name:string;workspace:string}>,trash:[] as Chat[],reads:[] as string[],runs:0,made:0,failing};
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname,base='/api/connectors/research/conversations',body=route.request().method()==='POST'?route.request().postDataJSON():undefined;
    if(path.endsWith('/feed/run'))state.runs++;
    if(path.endsWith('/trash/restore')){const back=state.trash.filter(item=>body.chats.some((entry:{id:string;trashVersion:string})=>entry.id===item.id&&entry.trashVersion===id(888)));state.chats.push(...back);return route.fulfill({json:{restored:back.length,report:{chats:[]}}});}
    if(path===base&&!body)return state.failing?route.fulfill({status:503,json:{error:'Temporary list failure'}}):route.fulfill({json:{projects:[...state.projects].reverse(),conversations:state.chats}});
    if(path===base){const made=chat(90+state.chats.length,body.title,0,{projectId:body.projectId});state.chats.push(made);return route.fulfill({json:made});}
    if(path===base+'/projects'){const made={id:id(900+(++state.made)),name:body.name,workspace:body.workspace};state.projects.push(made);for(const item of state.chats)if(body.conversationIds?.includes(item.id))item.projectId=made.id;return route.fulfill({json:made});}
    const [,which,change]=/projects\/([a-f0-9-]{36})\/(update|delete)$/.exec(path)||[],folder=state.projects.find(item=>item.id===which);
    if(folder&&change==='update'){folder.name=body.name;return route.fulfill({json:folder});}
    if(folder){const moved=state.chats.filter(item=>item.projectId===which);for(const item of moved)item.projectId=body.into;state.projects=state.projects.filter(item=>item!==folder);return route.fulfill({json:{project:folder,moved:moved.map(item=>item.id)}});}
    const [,own,action]=/conversations\/([a-f0-9-]{36})(?:\/(.+))?$/.exec(path)||[],found=state.chats.find(item=>item.id===own);
    if(found){
      if(!action){state.reads.push(own);return route.fulfill({json:found});}
      if(action==='update'){Object.assign(found,body);return route.fulfill({json:found});}
      if(action==='fork'){const copy=chat(80+state.chats.length,found.title+' (copy)',0,{projectId:found.projectId});state.chats.push(copy);return route.fulfill({json:copy});}
      if(action==='export')return route.fulfill({json:{schema:'synthetic',conversation:found}});
      if(action==='delete'){state.trash.push(found);state.chats=state.chats.filter(item=>item!==found);return route.fulfill({json:{status:'trashed',trashVersion:id(888)}});}
    }
    return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},items:[],enabled:false,tools:[],servers:[],automations:[]}});
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');return state;
}
const row=(page:Page,title:string|RegExp)=>page.getByRole('complementary',{name:'Saved chats'}).getByRole('button',{name:title,exact:typeof title==='string'});
async function act(page:Page,title:string,action:string){await row(page,title).hover();await page.getByRole('button',{name:`Actions for ${title}`,exact:true}).click();await page.getByRole('menuitem',{name:action,exact:true}).click();}

for(const width of [1440,620])test(`the chats stand beside the conversation, are searched and open at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:900});const state=await answers(page),beside=width>900,chats=await intelChats(page);
  await expect(chats.getByRole('heading')).toHaveText(['Today','Yesterday',new Date(at(40)).toLocaleDateString('en-US',new Date(at(40)).getFullYear()===new Date().getFullYear()?{month:'long'}:{month:'long',year:'numeric'}),'Projects']);
  for(const look of ['blue','dark'] as const){await page.evaluate(value=>document.documentElement.classList.toggle('theme-dark',value==='dark'),look);await page.waitForTimeout(250);await page.screenshot({path:info.outputPath(`intel-chats-${width}-${look}.png`)});}
  await expect(page.getByRole('textbox',{name:'Research question'})).toBeVisible();
  const search=chats.getByRole('textbox',{name:'Search saved chats'});
  await search.fill('chip');await expect(chats.getByRole('navigation',{name:'Chat results'})).toContainText('Stock Desk research');await expect(chats.locator('.intel-chat')).toHaveCount(1);
  await search.fill('unmatched');await expect(chats.getByText('No chat has these words.')).toBeVisible();await chats.getByRole('button',{name:'Clear the search'}).click();
  await chats.getByRole('button',{name:/^Stock Desk research/}).click();await expect(row(page,'What did the chip maker say about its second plant?')).toBeVisible();
  await chats.getByRole('button',{name:/^Archive/}).click();await expect(row(page,'An old question about ferry routes')).toBeVisible();
  await row(page,'Compare the carbon price of Canada and the EU').click();
  if(beside){await expect(chats).toBeVisible();await expect(row(page,'Compare the carbon price of Canada and the EU')).toHaveAttribute('aria-current','page');await expect(page.locator('.intel-search-toolbar').getByRole('heading')).toHaveText('Compare the carbon price of Canada and the EU');}
  else await expect(chats).toHaveCount(0);
  expect(state.reads).toEqual([id(2)]);expect(state.runs).toBe(0);
  if(beside){await page.reload();await expect(chats).toBeVisible();}
});

test('a chat is renamed, moved, copied, archived and removed on its own row, and Undo brings it back',async({page},info)=>{
  await page.setViewportSize({width:1440,height:900});const state=await answers(page),chats=await intelChats(page),title='Who owns the new cable to the islands?',renamed='The cable to the islands';
  await row(page,title).click();await expect(row(page,title)).toHaveAttribute('aria-current','page');
  await row(page,title).hover();await page.getByRole('button',{name:`Actions for ${title}`,exact:true}).click();await expect(page.getByRole('menuitem',{name:'Rename',exact:true})).toBeFocused();
  await page.screenshot({path:info.outputPath('intel-chat-actions.png')});await page.keyboard.press('Escape');await expect(page.getByRole('menu')).toHaveCount(0);
  await act(page,title,'Rename');const field=chats.getByRole('textbox',{name:'Chat name'});await field.fill(renamed);await field.press('Enter');
  await expect(row(page,renamed)).toBeVisible();await expect(page.locator('.intel-search-toolbar').getByRole('heading')).toHaveText(renamed);
  await act(page,renamed,'Rename');await field.fill('Not this name');await field.press('Escape');await expect(row(page,renamed)).toBeVisible();
  await act(page,renamed,'Move to a project');await page.getByRole('menuitem',{name:'Stock Desk research',exact:true}).click();
  await expect(chats.getByRole('button',{name:/^Stock Desk research/})).toContainText('2');
  await act(page,'Compare the carbon price of Canada and the EU','Make a copy');await expect(row(page,'Compare the carbon price of Canada and the EU (copy)')).toHaveAttribute('aria-current','page');
  await act(page,'Compare the carbon price of Canada and the EU','Archive');await expect(row(page,'Compare the carbon price of Canada and the EU')).toHaveCount(0);await chats.getByRole('button',{name:'Undo'}).click();await expect(row(page,'Compare the carbon price of Canada and the EU')).toBeVisible();
  await act(page,'Compare the carbon price of Canada and the EU (copy)','Move to Recycle Bin');await expect(chats.getByRole('status')).toContainText('The chat is in the Recycle Bin.');
  await expect(page.locator('.intel-search-toolbar').getByRole('heading')).toHaveCount(0);expect(state.trash).toHaveLength(1);
  await page.screenshot({path:info.outputPath('intel-chat-undo.png')});
  await chats.getByRole('button',{name:'Undo'}).click();await expect(row(page,'Compare the carbon price of Canada and the EU (copy)')).toBeVisible();expect(state.runs).toBe(0);
});

test('a project is made, named again and removed with Undo; a chat begins in it, and New chat leaves the open one',async({page},info)=>{
  await page.setViewportSize({width:1440,height:900});const state=await answers(page),chats=await intelChats(page);
  await chats.getByRole('button',{name:'New project',exact:true}).click();await chats.getByRole('textbox',{name:'Project name'}).fill('Harbour');await chats.getByRole('button',{name:'Create',exact:true}).click();
  await expect(chats.getByText('No chat yet.')).toBeVisible();
  const project=chats.locator('.intel-project').filter({hasText:'Harbour'});const actions=async(name:string,action:string)=>{await chats.getByRole('button',{name:new RegExp(`^${name}`)}).hover();await chats.getByRole('button',{name:`Actions for ${name}`,exact:true}).click();await page.getByRole('menuitem',{name:action,exact:true}).click();};
  // The older project stays the home of the chats that belong to no project.
  await expect(row(page,'Compare the carbon price of Canada and the EU')).toBeVisible();await actions('Harbour','New chat in this project');
  await expect(project.getByRole('button',{name:'New chat',exact:true})).toHaveAttribute('aria-current','page');expect(state.chats.at(-1)!.projectId).toBe(state.projects.at(-1)!.id);
  await intelNewChat(page).click();await expect(chats.locator('[aria-current=page]')).toHaveCount(0);await intelPlace(page,'Tasks').click();await expect(chats).toBeVisible();
  await actions('Harbour','Rename');await chats.getByRole('textbox',{name:'Project name'}).fill('Ports');await page.keyboard.press('Enter');await expect(chats.getByRole('button',{name:/^Ports/})).toContainText('1');
  await chats.getByRole('button',{name:/^Ports/}).hover();await chats.getByRole('button',{name:'Actions for Ports',exact:true}).click();await page.screenshot({path:info.outputPath('intel-project-actions.png')});await page.getByRole('menuitem',{name:'Remove the project',exact:true}).click();
  await expect(chats.getByRole('status')).toContainText('Its chat stands with your other chats.');await expect(chats.getByRole('button',{name:/^Ports/})).toHaveCount(0);await expect(row(page,'New chat')).toBeVisible();
  await chats.getByRole('button',{name:'Undo'}).click();await expect(chats.getByRole('button',{name:/^Ports/})).toContainText('1');
  // The project of another feature can be named, not removed.
  await chats.getByRole('button',{name:/^Stock Desk research/}).hover();await chats.getByRole('button',{name:'Actions for Stock Desk research',exact:true}).click();await expect(page.getByRole('menuitem',{name:'Rename',exact:true})).toBeVisible();await expect(page.getByRole('menuitem',{name:'Remove the project',exact:true})).toHaveCount(0);
  expect(state.runs).toBe(0);
});

test('a list that cannot be read says so and answers on Try again',async({page})=>{
  const state=await answers(page,first(),true),chats=await intelChats(page);
  await expect(chats.getByRole('alert')).toContainText('Your chats could not be read');state.failing=false;
  await chats.getByRole('button',{name:'Try again',exact:true}).click();await expect(row(page,'Compare the carbon price of Canada and the EU')).toBeVisible();await expect(chats.getByRole('alert')).toHaveCount(0);expect(state.runs).toBe(0);
});

test('a long history shows the newest first, the rest on one press, and scrolls inside its own panel',async({page},info)=>{
  await page.setViewportSize({width:1000,height:650});await answers(page,Array.from({length:30},(_,index)=>chat(index+1,`Saved source review ${index+1}, with a question that needs a second line`,index*3)));
  const chats=await intelChats(page);await expect(chats.locator('.intel-chat-open')).toHaveCount(12);
  await chats.getByRole('button',{name:'Show 18 older chats',exact:true}).click();await expect(chats.locator('.intel-chat-open')).toHaveCount(30);
  await chats.locator('.intel-chat-open').last().scrollIntoViewIfNeeded();await expect(chats.locator('.intel-chat-open').last()).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(650);await page.screenshot({path:info.outputPath('intel-chats-long.png')});
});
