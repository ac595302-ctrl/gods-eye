import {test,expect} from '@playwright/test';
import fs from 'node:fs';

// The shared record inspector's event chain, on isolated SYNTHETIC data. The chain and review
// responses are exact server output from tests/connectedAnalysisAcceptance.test.ts.
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/event-chain-fixture.json',import.meta.url),'utf8'));
const chainKey='source-record:wm_app_data_analysis-chains_'+fixture.chainId;
const record=(id:string)=>{
 const node=fixture.upstream.nodes.find((item:any)=>item.id===id);
 const object=id===fixture.recordId?{id,kind:'evidence',subtype:'evidence_bundle',canonicalKey:chainKey,displayLabel:'Event chain: Brook plant output fell'}
  :{id,kind:'event',subtype:'',canonicalKey:'event:'+id,displayLabel:node?.label||'Synthetic event'};
 return {schema:'gods-eye.memory-record/v1',object:{...object,description:'Synthetic fixture.',aliases:[],identifiers:{},epistemicClass:'raw_observation',reviewStatus:'unreviewed',sensitivity:'internal',updatedAt:'2026-11-22T12:00:00Z',metadata:{}},
  sources:[],selectedSource:'',sourceHasMore:false,chunks:[],chunkHasMore:false,relations:[],neighbours:[],relationHasMore:false,graphRevision:7,analysis:null};
};
for(const width of [1100,390])test(`Event chain inspector reads, saves and rechecks a chain at ${width}px`,async({page},info)=>{
 await page.setViewportSize({width,height:1100});const calls:string[]=[];
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url()),method=route.request().method();calls.push(method+' '+url.pathname+url.search);
  if(url.pathname.startsWith('/api/world-memory/records/'))return route.fulfill({json:record(decodeURIComponent(url.pathname.split('/').pop()!))});
  if(url.pathname==='/api/world-memory/analysis/chain')return route.fulfill({json:url.searchParams.get('direction')==='upstream'?fixture.upstream
   :{...fixture.upstream,direction:'downstream',nodes:fixture.upstream.nodes.filter((node:any)=>node.id===fixture.subjectId),edges:[],paths:[],explanations:[],gaps:[]}});
  if(url.pathname==='/api/world-memory/analysis/chains'&&method==='POST')return route.fulfill({status:201,json:{created:true,recordId:fixture.recordId,bundle:{bundleId:fixture.chainId}}});
  if(url.pathname==='/api/world-memory/analysis/chains/'+encodeURIComponent(fixture.chainId))return route.fulfill({json:fixture.review});
  return route.fulfill({status:503,json:{error:'Outside isolated qualification'}});
 });
 await page.goto('/tests/e2e/fixtures/event-chain.html');
 const chain=page.getByRole('region',{name:'Event chain'});
 await expect(chain.getByRole('button',{name:'What led to this'})).toBeVisible();
 expect(calls.some(call=>call.includes('/analysis/chain')),'opening a record reads no chain until asked').toBe(false);
 await chain.getByRole('button',{name:'What led to this'}).click();
 await expect(chain.getByText('Northgate terminal closed → Supplier shipments delayed → Brook plant output fell',{exact:false})).toBeVisible();
 await expect(chain.getByText('weakest step: hypothesis · has a gap',{exact:false}).first()).toBeVisible();
 await expect(chain.getByText(/Competing explanations for “Brook plant output fell”/)).toBeVisible();
 await expect(chain.getByText('No source says how this happened.')).toBeVisible();
 await expect(chain.getByText('How, according to the source: Containers could not be unloaded.')).toBeVisible();
 await expect(chain.getByText(/Reported by the source/).first()).toBeVisible();
 await expect(chain.getByText(/Hypothesis/).first()).toBeVisible();
 await expect(chain.getByText(/No source states how “Supplier shipments delayed” led to “Brook plant output fell”/)).toBeVisible();
 await expect(chain.locator('blockquote').filter({hasText:'closed on 2 September'})).toBeVisible();
 await page.screenshot({path:info.outputPath(`synthetic-event-chain-${width}.png`),fullPage:true});
 await chain.getByRole('button',{name:'What followed'}).click();
 await expect(chain.getByText('No recorded consequence or later step for this record.')).toBeVisible();
 await chain.getByRole('button',{name:'What led to this'}).click();
 await chain.getByRole('button',{name:'Save this chain for review'}).click();
 await expect(chain.getByText(/Saved to Unified Memory/)).toBeVisible();
 await chain.getByRole('button',{name:'Open saved chain'}).click();
 const saved=page.getByRole('region',{name:'Saved event chain'});
 await expect(saved.getByText(/1 of 3 steps need review/)).toBeVisible();
 await expect(saved.getByText('The date of “Northgate terminal closed” changed from 2026-09-02 to 2026-09-06.')).toBeVisible();
 await expect(saved.getByText(/was revised and the passage for this step changed/)).toBeVisible();
 const bounds=await page.locator('main').evaluate(element=>({width:element.clientWidth,scroll:element.scrollWidth}));expect(bounds.scroll).toBeLessThanOrEqual(bounds.width+1);
 await page.screenshot({path:info.outputPath(`synthetic-saved-chain-${width}.png`),fullPage:true});
});

// The path view over the same chain, on the same SYNTHETIC fixture; people, sub-events and search answers are invented.
const event=(name:string)=>new RegExp('^'+name+', ');
for(const [width,dark] of [[1440,false],[1440,true],[1000,false],[390,false]] as const)test(`Event chain path view reads, decides and adds steps at ${width}px${dark?' in the dark look':''}`,async({page},info)=>{
 await page.setViewportSize({width,height:900});if(dark)await page.addInitScript(()=>{localStorage.setItem('gods-eye-theme','dark');new MutationObserver(()=>document.documentElement?.classList.add('theme-dark')).observe(document,{childList:true,subtree:true});});
 const reads:string[]=[],writes:Array<{method:string;id:string;body:any}>=[];
 const state=structuredClone(fixture.upstream);for(const edge of state.edges){edge.status='draft';edge.epistemicStatus=edge.review==='hypothesized'?'hypothesis':'reported';}
 const shot=(name:string)=>page.screenshot({path:info.outputPath(`chain-${width}-${dark?'dark':'blue'}-${name}.png`)});
 await page.route('**/api/**',route=>{
  const request=route.request(),url=new URL(request.url()),method=request.method(),id=decodeURIComponent(url.pathname.split('/').pop()!);
  if(url.pathname.startsWith('/api/world-memory/records/')){const value:any=record(id);
   if(id===fixture.subjectId)Object.assign(value,{neighbours:[{id:'p1',kind:'entity',subtype:'person',displayLabel:'Ada Quill',metadata:{}},{id:'l1',kind:'entity',subtype:'place',displayLabel:'Ferris',metadata:{}}],
    hierarchy:{parents:{links:[{parentId:'big',parentLabel:'Autumn supply shortage',childId:id}]},children:{links:[{childId:'s2',childLabel:'Second line stopped',parentId:id},{childId:'s1',childLabel:'Night shift cancelled',parentId:id}]}}});
   return route.fulfill({json:value});}
  if(url.pathname==='/api/world-memory/timeline-dates')return route.fulfill({json:{dates:[{id:'s1',eventTime:'2026-09-08'},{id:'s2',eventTime:'2026-09-17'}]}});
  if(url.pathname==='/api/world-memory/search')return route.fulfill({json:{query:'crane',hits:[{object:{id:'crane',displayLabel:'Crane collapse at Northgate'},score:1,lanes:['keyword']}],lanes:{},graphRevision:1}});
  if(url.pathname==='/api/world-memory/relations'&&method==='POST'){const body=request.postDataJSON();writes.push({method,id:'new',body});
   state.nodes.push({id:'crane',label:'Crane collapse at Northgate',kind:'event',subtype:'',revision:1,time:{basis:'unknown'},challenges:[]});state.edges.push({id:'new',relationType:body.relationType,edgeClass:'causal',from:body.sourceObjectId,to:body.targetObjectId,review:'reviewed',status:'verified',epistemicStatus:'operator_stated',mechanism:body.metadata.mechanism,sources:[],independentSources:0,withdrawnSources:0,namedAlternatives:[]});
   return route.fulfill({status:201,json:{relation:{id:'new'}}});}
  if(url.pathname.startsWith('/api/world-memory/relations/')){const body=request.postDataJSON();writes.push({method,id,body});const edge=state.edges.find((item:any)=>item.id===id);
   if(method==='DELETE'){state.edges=state.edges.filter((item:any)=>item.id!==id);state.nodes=state.nodes.filter((item:any)=>item.id!=='crane');}
   else{Object.assign(edge,{status:body.status||edge.status,epistemicStatus:body.epistemicStatus||edge.epistemicStatus});edge.review=/disput/.test(edge.epistemicStatus)?'disputed':edge.status==='verified'?'reviewed':/hypoth/.test(edge.epistemicStatus)?'hypothesized':'reported';}
   return route.fulfill({json:{relation:{id}}});}
  if(url.pathname==='/api/world-memory/analysis/chains')return route.fulfill({status:201,json:{created:true,recordId:fixture.recordId}});
  if(url.pathname==='/api/world-memory/analysis/chain'){const subject=url.searchParams.get('subjectId')!;reads.push(subject+':'+url.searchParams.get('direction'));
   const live={...state,direction:url.searchParams.get('direction'),edges:state.edges.filter((item:any)=>item.status!=='rejected')};
   if([fixture.subjectId,'fixture-output-fell'].includes(subject))return route.fulfill({json:live});
   const node=state.nodes.find((item:any)=>item.id===subject)||{id:subject,label:'Autumn supply shortage',time:{basis:'unknown'},challenges:[]},near=live.edges.filter((item:any)=>item.from===subject||item.to===subject);
   return route.fulfill({json:{...live,subject:{id:subject,label:node.label,kind:'event'},nodes:[node,...state.nodes.filter((item:any)=>item.id!==subject&&near.some((edge:any)=>edge.from===item.id||edge.to===item.id))],edges:near,paths:[],explanations:[],gaps:[]}});}
  return route.fulfill({status:503,json:{error:'Outside isolated qualification'}});
 });
 await page.goto('/tests/e2e/fixtures/event-chain.html');
 const chain=page.getByRole('region',{name:'Event chain'}),opener=chain.getByRole('button',{name:'Open path view'});await opener.click();
 const view=page.getByRole('dialog',{name:/Event chain path view/}),side=view.getByRole('complementary',{name:'Details'}),card=(name:string)=>view.getByRole('button',{name:event(name)});
 await expect(view.getByRole('button',{name:/^Brook plant output fell, September 2026, the chain centre, 2 rival explanations/})).toBeVisible();
 for(const label of ['Northgate terminal closed','Supplier shipments delayed','Brook plant strike'])await expect(card(label)).toBeAttached();
 expect(reads[0]).toBe('fixture-output-fell:both');
 // What came first stands to the left of what it led to.
 const x=async(label:string)=>(await card(label).boundingBox())!.x;
 expect(await x('Northgate terminal closed')).toBeLessThan(await x('Supplier shipments delayed'));expect(await x('Supplier shipments delayed')).toBeLessThan(await x('Brook plant output fell'));
 await expect(side.getByRole('region',{name:'What does not fit'})).toContainText('2 explanations for one event');await expect(side.getByRole('region',{name:'Paths'})).toContainText('the weakest one is a hypothesis');
 await shot('whole');
 // Every word stands inside its card, and no two words on lines lie on each other.
 expect(await view.evaluate(root=>{const boxes=[...root.querySelectorAll('.ec-step')].map(node=>node.getBoundingClientRect());return boxes.some((a,i)=>boxes.some((b,j)=>i<j&&a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1))||[...root.querySelectorAll('.ec-card')].some(node=>node.scrollWidth>node.clientWidth+1||node.scrollHeight>node.clientHeight+1);})).toBe(false);
 // A path: its events stay bright.
 const path=side.getByRole('button',{name:/^Northgate terminal closed → Supplier shipments delayed → Brook plant output fell/});await path.click();await expect(path).toHaveAttribute('aria-pressed','true');await expect(view.locator('.ec-card[data-dim]')).toHaveCount(1);
 // A step: how, the passage, and a decision that can be taken back.
 const step=view.getByRole('button',{name:/^Northgate terminal closed is said to have caused Supplier shipments delayed\./});await step.click();
 await expect(side.getByText('Containers could not be unloaded.',{exact:true})).toBeVisible();await expect(side.locator('blockquote').filter({hasText:'closed on 2 September'})).toBeVisible();
 await side.getByRole('button',{name:'Confirm'}).click();await expect(side.getByText('Confirmed.')).toBeVisible();await expect(step).toHaveAccessibleName(/Reviewed\./);await expect(side.getByRole('button',{name:'Confirm'})).toHaveCount(0);
 await shot('step');
 await side.getByRole('button',{name:'Undo'}).click();await expect(step).toHaveAccessibleName(/Reported by the source\./);
 expect(writes.map(item=>[item.method,item.body.status])).toEqual([['PATCH','verified'],['PATCH','draft']]);
 await side.getByRole('button',{name:'Remove'}).click();await expect(step).toHaveCount(0);await side.getByRole('button',{name:'Undo'}).click();await expect(step).toHaveCount(1);
 // An event: its rival explanations, the events inside it in the order of time, and who it names.
 await card('Brook plant output fell').click();const page1=side.getByRole('region',{name:'Event'});
 await expect(page1.getByRole('heading',{name:/2 explanations/})).toBeVisible();await expect(page1.getByRole('button',{name:/^Night shift cancelled/})).toBeVisible();await expect(page1.getByRole('button',{name:'Ada Quill Person'})).toBeVisible();
 const inside=await page1.locator('.ec-names').first().getByRole('button').allTextContents();expect(inside.map(value=>value.replace(/\d.*/,''))).toEqual(['Night shift cancelled','Second line stopped']);
 await shot('event');
 // Another cause from Memory, stated in words, and taken back.
 await page1.getByRole('button',{name:'Add a step'}).click();const form=side.getByRole('form',{name:'Add a step'});await form.getByRole('textbox',{name:'The other event'}).fill('crane');await form.getByRole('button',{name:'Crane collapse at Northgate'}).click();
 await form.getByLabel('How it happened, if you know').fill('The crane blocked the only berth.');await shot('add');await form.getByRole('button',{name:'Add step'}).click();
 await expect(side.getByText('Step added.')).toBeVisible();await expect(card('Crane collapse at Northgate')).toBeAttached();await expect(side.getByText('The crane blocked the only berth.')).toBeVisible();
 expect(writes.at(-1)!.body).toMatchObject({sourceObjectId:'crane',targetObjectId:fixture.subjectId,relationType:'causes',metadata:{statedBy:'operator',mechanism:'The crane blocked the only berth.'}});
 await side.getByRole('button',{name:'Undo'}).click();await expect(card('Crane collapse at Northgate')).toHaveCount(0);
 // Another centre, its record, and back. Escape leaves one thing at a time.
 await card('Supplier shipments delayed').click();await side.getByRole('button',{name:'Centre the chain here'}).click();
 const centres=view.getByRole('navigation',{name:'Chain centres'});await expect(centres.getByRole('button',{name:'Brook plant output fell'})).toBeVisible();expect(reads.at(-1)).toBe('wmobj_c2e2366de57d1b92f6f8caf3:both');
 await card('Northgate terminal closed').click();await side.getByRole('button',{name:'Open record and sources'}).click();await expect(side.getByRole('button',{name:'Back to the path'})).toBeVisible();
 await page.keyboard.press('Escape');await expect(side.getByRole('button',{name:'Centre the chain here'})).toBeVisible();
 await centres.getByRole('button',{name:'Brook plant output fell'}).click();await expect(view.getByRole('button',{name:/the chain centre, 2 rival explanations/})).toBeVisible();
 await view.getByRole('button',{name:'Save chain'}).click();await expect(view.getByText('Saved',{exact:false}).first()).toBeVisible();
 await page.keyboard.press('Escape');await expect(view).toHaveCount(0);await expect(opener).toBeFocused();
});

test('a step whose own dates contradict it runs backwards in time and says so first',async({page},info)=>{
 await page.setViewportSize({width:1440,height:900});const state=structuredClone(fixture.upstream);
 const named=(label:string)=>state.nodes.find((item:any)=>item.label===label),late=named('Northgate terminal closed');late.time={...late.time,value:'2026-09-06',iso:'2026-09-06'};
 const edge=state.edges.find((item:any)=>item.from===late.id);state.gaps.push({kind:'time-conflict',edgeId:edge.id,text:'“Northgate terminal closed” (2026-09-06) is dated after “Supplier shipments delayed” (2026-09-05), so this order cannot hold as recorded.'});
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());
  if(url.pathname.startsWith('/api/world-memory/records/'))return route.fulfill({json:record(decodeURIComponent(url.pathname.split('/').pop()!))});
  if(url.pathname==='/api/world-memory/analysis/chain')return route.fulfill({json:state});return route.fulfill({status:503,json:{error:'Outside isolated qualification'}});});
 await page.goto('/tests/e2e/fixtures/event-chain.html');await page.getByRole('button',{name:'Open path view'}).click();const view=page.getByRole('dialog',{name:/Event chain path view/});
 const box=async(name:string)=>(await view.getByRole('button',{name:event(name)}).boundingBox())!;await expect(view.getByRole('button',{name:event('Supplier shipments delayed')})).toBeVisible();
 expect((await box('Supplier shipments delayed')).x,'the earlier date stands left').toBeLessThan((await box('Northgate terminal closed')).x);
 await expect(view.locator('.ec-step[data-back]')).toContainText('dates conflict');
 const first=view.getByRole('region',{name:'What does not fit'}).getByRole('button').first();await expect(first).toContainText('The dates contradict the order');await first.click();
 await expect(view.getByRole('complementary',{name:'Details'}).getByText(/\(6 September 2026\) is dated after .* so this order cannot hold as recorded/)).toBeVisible();
 const words=await view.locator('.ec-step').evaluateAll(items=>items.map(item=>item.getBoundingClientRect().toJSON()));expect(words.some((a:any,i)=>words.some((b:any,j)=>i<j&&a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom)),'no two words lie on each other').toBe(false);
 await page.screenshot({path:info.outputPath('chain-1440-blue-conflict.png')});
});

