import {expect,test} from '@playwright/test';

const project={id:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',name:'Synthetic research',workspace:'Intel Search'};
const chat={id:'46b272bc-0341-4933-88c9-c4c89b717e6c',projectId:project.id,title:'Synthetic adaptive answer',turns:[],updatedAt:'2026-10-21T12:00:00Z'};
const common=`const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));`;
// These deliberately different programs are synthetic transport fixtures, not shipping domain templates.
const matchProgram=common+`
const match=JSON.parse(data.view.nodes.find(n=>n.kind==='sports_match').detail);
const s={events:false,...state};if(event?.id==='events')s.events=!s.events;
const team=(t)=>'<div><img width="42" height="42" data-scene-media="'+esc(t.mediaCitationId)+'" alt="'+esc(t.name)+' emblem"><strong>'+esc(t.name)+'</strong></div>';
return{state:s,html:'<article class="ge-answer"><p class="ge-caption">Synthetic provider snapshot</p><div style="display:flex;align-items:center;justify-content:space-around;gap:16px">'+team(match.home)+'<div><h2>'+esc(match.home.score)+'–'+esc(match.away.score)+'</h2><p>'+esc(match.clock)+' · In progress</p></div>'+team(match.away)+'</div><button data-scene-event="events" aria-pressed="'+s.events+'">Key events</button>'+(s.events?'<ol>'+data.view.nodes.filter(n=>n.kind==='sports_event').map(n=>'<li>'+esc(n.label)+'</li>').join('')+'</ol>':'')+'<button data-scene-source="C1">Match source</button></article>'};`;
const comparisonProgram=common+`
const rows=data.view.nodes.map(n=>JSON.parse(n.detail));const s={detail:false,...state};if(event?.id==='detail')s.detail=!s.detail;
return{state:s,html:'<article class="ge-answer"><h2>Patch coverage</h2><table class="ge-table"><thead><tr><th>Release</th><th>Servers patched</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.release)+'</td><td>'+esc(r.patched)+' / '+esc(r.total)+'</td></tr>').join('')+'</tbody></table><button data-scene-event="detail" aria-pressed="'+s.detail+'">Show affected versions</button>'+(s.detail?'<p>Legacy 5.4 requires a supported upgrade.</p>':'')+'<button data-scene-source="C1">Inventory source</button></article>'};`;
const comparisonView={version:1,surface:'intel',capturedAt:1792609200000,truncated:false,note:'Synthetic inventory fixture',nodes:[{id:'stable',citationId:'C1',label:'Stable',kind:'inventory',status:'observed',detail:JSON.stringify({release:'Stable',patched:18,total:24})},{id:'legacy',citationId:'C1',label:'Legacy',kind:'inventory',status:'observed',detail:JSON.stringify({release:'Legacy',patched:4,total:12})}],edges:[],points:[]};
const citation={id:'C1',provider:'news',remoteId:'synthetic-match',title:'Synthetic provider snapshot',url:'https://example.test/match',author:'Fixture provider'};
const matchView={version:1,surface:'intel',capturedAt:1792609200000,truncated:false,note:'Synthetic fixture only',nodes:[{id:'match',citationId:'C1',label:'Northside v Southside',kind:'sports_match',status:'LIVE',detail:JSON.stringify({home:{name:'Northside',score:'2',mediaCitationId:'C2'},away:{name:'Southside',score:'1',mediaCitationId:'C3'},clock:'67:00'})},{id:'event',citationId:'C1',label:'56′ · Northside goal',kind:'sports_event',status:'provider-reported',detail:'{}'}],edges:[],points:[]};

for(const width of [1440,620])test(`Intel renders question-led inline views and keeps source actions/drafts at ${width}px`,async({page},info)=>{
 await page.setViewportSize({width,height:1050});let runs=0;const requests:any[]=[];
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/image'))return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64')});
  if(path.endsWith('/feed/run')){
   const input=route.request().postDataJSON();requests.push(input);runs++;
   const answer=(runs===1?'The fixture provider reports Northside 2–1 Southside [C1].':'The inventory reports distinct patch coverage [C1].')+'\n\n```godseye-scene\n'+(runs===1?matchProgram:comparisonProgram)+'\n```';
   const events=[{type:'citation',citation},...['C2','C3'].map(id=>({type:'citation',citation:{...citation,id,remoteId:id,image:'https://example.test/'+id+'.png',title:id==='C2'?'Northside emblem':'Southside emblem'}})),{type:'view',view:runs===1?matchView:comparisonView},{type:'message',message:{id:'answer-'+runs,kind:'assistant',phase:'final_answer',state:'completed',text:answer}},{type:'completed',runId:'fixture-'+runs,state:'completed',answer}];
   return route.fulfill({contentType:'application/x-ndjson',body:events.map(event=>JSON.stringify(event)).join('\n')+'\n'});
  }
  if(path.endsWith('/conversations'))return route.fulfill({json:route.request().method()==='GET'?{projects:[project],conversations:[]}:chat});
  if(path.includes('/conversations/'))return route.fulfill({json:chat});
  return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},tools:[],items:[],enabled:false,servers:[],automations:[]}});
 });
 await page.goto('/tests/e2e/fixtures/intel-search.html?handoff');
 await page.getByLabel('Research question',{exact:true}).fill('What is the score?');await page.getByRole('button',{name:'Run research',exact:true}).click();
 const frame=page.frameLocator('iframe[title="Model-authored interactive scene"]');
 await expect(frame.getByRole('heading',{name:'2–1',exact:true})).toBeVisible();
 await expect(frame.getByAltText('Northside emblem')).toBeVisible();
 await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveAttribute('aria-busy','false');
 await frame.getByRole('button',{name:'Key events',exact:true}).click();await expect(frame.getByText('56′ · Northside goal',{exact:true})).toBeVisible();
 await frame.getByRole('button',{name:'Match source',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).intelFixtureWindows().some((item:any)=>item.type==='reader'&&item.data?.title==='Synthetic provider snapshot'))).toBe(true);
 await page.getByLabel('Research question',{exact:true}).fill('Compare the patch coverage');
 await page.screenshot({path:info.outputPath(`synthetic-inline-match-${width}.png`)});
 expect(requests[0].surface).toBe('intel');expect(requests[0].sceneMode).toBe('reconstruct');expect(requests[0].neuralScope).toBeUndefined();expect(requests[0].mapContextId).toBeUndefined();
 await page.getByRole('button',{name:'Run research',exact:true}).click();
 await expect(frame.getByRole('heading',{name:'Patch coverage',exact:true})).toBeVisible();
 await expect(frame.getByRole('cell',{name:'18 / 24',exact:true})).toBeVisible();
 await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveAttribute('aria-busy','false');
 await frame.getByRole('button',{name:'Show affected versions',exact:true}).click();await expect(frame.getByText('Legacy 5.4 requires a supported upgrade.',{exact:true})).toBeVisible();
 await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveCount(1);
 await expect(page.getByRole('button',{name:'Open the drawing',exact:true})).toHaveCount(1);
 await page.getByLabel('Research question',{exact:true}).fill('Keep this unsent follow-up');
 await page.getByRole('button',{name:'Workflow',exact:true}).click();await page.getByRole('button',{name:'Chat',exact:true}).click();
 await expect(page.getByLabel('Research question',{exact:true})).toHaveValue('Keep this unsent follow-up');
 await expect(frame.getByRole('heading',{name:'Patch coverage',exact:true})).toBeVisible();expect(runs).toBe(2);
 await page.screenshot({path:info.outputPath(`synthetic-inline-comparison-${width}.png`)});
});
