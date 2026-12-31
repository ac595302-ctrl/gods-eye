import {test,expect} from '@playwright/test';

for (const surface of ['feed','neural'] as const) test(surface+' Desk citation opens a checked excerpt and releases it on withdrawal',async({page},info)=>{
 const neural=surface==='neural';
 const project={id:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',name:'Sports',workspace:neural?'Neural Map':'Global Feed'};
 const chat={id:'46b272bc-0341-4933-88c9-c4c89b717e6c',projectId:project.id,title:'Sports test',turns:[],updatedAt:'2026-12-01T12:00:00Z'};
 const deskAccess={key:'7e943b66-4e5e-4c34-9324-766748a3c995',expiresAt:Date.now()+300_000};
 const citation={id:'C1',provider:'memory',remoteId:'observation',title:'Harbor United at River City',author:'Sports Desk · Match report'};
 const description='River City took the lead in the 64th minute. Harbor United equalized in added time.';
 let reads=0,runs=0,historyRequests=0;
 const errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.setViewportSize({width:neural?1152:1360,height:neural?720:860});
 if(neural)await page.addInitScript(()=>localStorage.setItem('ge-app-look','dark'));
 await page.route('**/api/**',route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname.endsWith('/world-memory/analyses')){
     historyRequests++;
     const url=new URL(route.request().url());
     const record={...Object.fromEntries(url.searchParams),id:'synthetic-1',createdAt:'2026-12-01T09:00:00Z',status:'succeeded',
       summaryMarkdown:'Original match notes',graphRevision:31};
     const analyses=historyRequests===2?[{...record,workspaceId:'elsewhere'}]:[record];
     return route.fulfill({json:historyRequests===1?{}:{analyses}});
   }
   if(pathname.endsWith('/feed/run')){
     runs++;
     expect(route.request().postDataJSON().surface).toBe(surface);
     return route.fulfill({contentType:'application/x-ndjson',body:[
       {type:'citation',citation,deskAccess},
       {type:'completed',runId:'fixture',state:'completed',answer:'The match ended level after a late goal [C1].'},
     ].map(x=>JSON.stringify(x)).join('\n')+'\n'});
   }
   if(pathname.endsWith(neural?'/neural/read':'/memory/read')){
     const body=route.request().postDataJSON();
     expect(body.deskAccess).toEqual({key:deskAccess.key,citationId:'C1'});
     expect(body.id).toBe(citation.remoteId);
     expect(body.scope).toEqual(neural?{sourceIds:['source-a']}:{});
     reads++;
     if(reads>(neural?2:1))return route.fulfill({status:404,json:{error:'Withdrawn'}});
     return route.fulfill({json:{deskExcerpt:true,expiresAt:deskAccess.expiresAt,graphRevision:37,
       object:{id:citation.remoteId,description,reviewStatus:'unreviewed',epistemicClass:'observed_evidence'},
       textPage:{offset:0,end:description.length,total:description.length,nextOffset:null,revision:'1'.repeat(64)},peers:[]}});
   }
   expect(route.request().postData()||'').not.toContain(deskAccess.key);
   if(pathname==='/api/citations/check'){
     const checkedAt=new Date().toISOString();
     return route.fulfill({json:{checkedAt,checks:[{key:'C1',quote:{verdict:'no-quote'},link:{verdict:'not-checked',checkedAt}}],
       summary:{checked:1,exact:0,notFound:0,broken:0,unverified:1}}});
   }
   if(pathname.endsWith('/conversations'))return route.fulfill({json:route.request().method()==='GET'?{projects:[project],conversations:[chat]}:chat});
   if(pathname.includes('/conversations/'))return route.fulfill({json:chat});
   return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}],
     scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},text:'',enabled:false,tools:[],items:[],servers:[],automations:[]}});
 });
 await page.goto('/tests/e2e/fixtures/feed-research.html'+(neural?'?neural':''));
 if(!neural)await page.getByRole('button',{name:'Toggle Ask Feed'}).click();
 await page.getByLabel('Research question',{exact:true}).fill('How did the match finish?');
 await page.getByRole('button',{name:'Run research',exact:true}).click();
 await expect(page.locator('.research-assistant-message')).toContainText('ended level');
 await page.locator('.research-sources-section > button').click();
 await page.getByRole('button',{name:/Harbor United at River City.*Memory/i}).first().click();
 const dialog=page.getByRole('dialog',{name:'Memory citation'});
 await expect(dialog).toContainText(description);
 await expect(dialog).not.toContainText(/eligible neighbors|revision|observation/);
 await expect(dialog.getByRole('button')).toHaveCount(1);
 await expect(dialog.getByRole('button',{name:'Close memory citation'})).toBeFocused();
 expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 await expect(page.getByText(/citation check answered in an unexpected form/)).toHaveCount(0);
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated',
    {detail:{type:'invalidated',version:1,scope:'feed-media',kind:'seen',at:Date.now()}})));
 await expect(dialog).toContainText(description);
 await dialog.screenshot({path:info.outputPath(surface+'-excerpt.png')});
 await page.screenshot({path:info.outputPath(surface+'-checked-desk.png')});
 await page.setViewportSize({width:neural?720:790,height:510});
 await expect(dialog.getByRole('button',{name:'Close memory citation'})).toBeInViewport({ratio:1});
 expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 if(neural){
   await page.getByRole('button',{name:'Saved reports',exact:true}).click();
   await expect(dialog).toHaveCount(0);
   for(const expected of [1,2]){
     const warning=page.getByRole('alert').filter({hasText:'Couldn’t open saved analyses'});
     await expect(warning).toBeVisible();
     expect(historyRequests).toBe(expected);
     await expect(page.getByText('Original match notes')).toHaveCount(0);
     await warning.getByRole('button',{name:'Try again'}).click();
     await expect.poll(()=>historyRequests).toBe(expected+1);
   }
   await expect(page.getByText('Original match notes')).toBeVisible();
   await page.getByRole('button',{name:'Saved reports open',exact:true}).click();
   await expect(dialog).toHaveCount(0);
   await page.getByRole('button',{name:/Harbor United at River City.*Memory/i}).first().click();
   await expect(dialog).toContainText(description);
 }
 await page.evaluate(()=>window.dispatchEvent(new Event('world-memory:invalidated')));
 await expect(dialog).not.toContainText(description);
 await dialog.getByRole('button',{name:'Check access'}).click();
 await expect(dialog).toContainText('no longer available');
 await page.keyboard.press('Escape');
 await expect(dialog).toHaveCount(0);
 expect(runs).toBe(1);
 expect(reads).toBe(neural?3:2);
 expect(errors).toEqual([]);
});
