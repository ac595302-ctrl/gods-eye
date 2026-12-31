import {memoryRecordType} from '../../src/shared/memoryRecordPresentation';
import {test,expect} from '@playwright/test';
for(const width of [1100,390])test('Canonical library and exact-ID map handoff at '+width+'px',async({page},info)=>{
 await page.setViewportSize({width,height:1000});const requests:string[]=[];
 const base={updatedAt:'2026-10-23T12:00:00Z',aliases:[],identifiers:{},metadata:{sourceApp:'global-feed'},epistemicClass:'raw_observation',reviewStatus:'unreviewed',sensitivity:'public'};
 const article={...base,id:'synthetic-pier',kind:'evidence',subtype:'article',displayLabel:'Eastern pier reopens after inspection',description:'The Harbor Gazette reports that repairs to the eastern pier are complete.',metadata:{sourceApp:'global-feed',publisher:'Harbor Gazette',canonicalRevisionId:'revision-pier'}};
 const audio={...base,id:'synthetic-audio',kind:'evidence',subtype:'saved_file',displayLabel:'Synthetic interview.wav',description:'Retained interview recording.',metadata:{sourceApp:'files',originalId:'original-interview'}};
 const person={...base,id:'synthetic-person',kind:'entity',subtype:'person',displayLabel:'Mira Solano',description:'Chair of the Harbor Council, as reported in retained sources.'};
 const topic={...base,id:'synthetic-topic',kind:'entity',subtype:'topic',displayLabel:'Maritime security',description:'Source-supported subject grouping.'};
 const objects=[article,audio,person,topic];
 await page.route('**/api/**',route=>{
  const u=new URL(route.request().url());requests.push(u.pathname);
  if(u.pathname==='/api/world-memory/library/reconcile')return route.fulfill({json:{objects:[],hasMore:false}});
  if(u.pathname==='/api/world-memory/objects'){
   const collection=u.searchParams.get('collection');
   const kinds=u.searchParams.get('kinds')?.split(','),query=u.searchParams.get('query')?.toLowerCase();
   return route.fulfill({json:{objects:objects.filter(row=>(!collection||collection==='all'||collection==='sources'&&['source','evidence','investigation_run'].includes(row.kind)||collection==='people'&&['person','organization'].includes(memoryRecordType(row))||collection==='topics'&&memoryRecordType(row)==='topic')&&(!kinds||kinds.includes(row.kind))&&(!query||row.displayLabel.toLowerCase().includes(query))),hasMore:false}});
  }
  if(u.pathname==='/api/world-memory/objects/by-ids')return route.fulfill({json:{objects:objects.filter(row=>u.searchParams.get('ids')?.split(',').includes(row.id))}});
  if(u.pathname.endsWith('/dossier'))return route.fulfill({status:404,json:{error:'Not modelled by this fixture.'}});
  if(u.pathname.endsWith('/follow'))return route.fulfill({json:{following:false}});
  if(u.pathname.includes('/world-memory/records/')){
   const object=objects.find(row=>u.pathname.endsWith(row.id))!;
   return route.fulfill({json:{object,sources:object.id===article.id?[{source:{id:'pier-source',title:'Harbor Gazette · Pier repairs complete',sourceApp:'global-feed',chunkCount:1,metadata:{normalizedUrl:'https://example.com/pier',publisher:'Harbor Gazette'}},role:'reported_by'}]:[],readerBody:object.id===article.id?{text:'Retained publisher text: the eastern pier reopened after repairs were inspected.'}:undefined,chunks:object.id===article.id?[{id:'pier-passage',chunkIndex:0,title:'Publisher passage',text:'The eastern pier reopened following the council inspection. Mira Solano announced that scheduled ferry service would resume on Monday.'}]:[],relations:object.id===article.id?[{id:'pier-mention',sourceObjectId:article.id,targetObjectId:person.id,relationType:'mentions',description:'The article names Mira Solano as the council chair.',epistemicStatus:'observed',validationStatus:'unreviewed',evidence:[{text:'Mira Solano announced the reopening.'}]}]:[],neighbours:[person],sourceHasMore:false,chunkHasMore:false,relationHasMore:false,selectedSource:null,analysis:null,sourceFile:object.id===audio.id?{id:'original-interview',name:audio.displayLabel,mimeType:'audio/wav',bytes:1200}:null}});
  }
  return route.fulfill({json:{}});
 });
 await page.goto('/tests/e2e/fixtures/unified-library.html');
 await expect(page.getByRole('heading',{name:article.displayLabel,exact:true})).toBeVisible();
 for(const label of ['Manage records','Saved files','Memory records','Originals','System Blackboard'])await expect(page.getByRole('button',{name:label,exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Read article',exact:true}).click();
 const reader=await page.evaluate(()=>((window as any).__libraryWindowState()).at(-1));expect(reader.type).toBe('reader');expect(reader.data.link).toBe('https://example.com/pier');expect(reader.data.source).toBe('Harbor Gazette');expect(reader.data.contentSnippet).toBe('Retained publisher text: the eastern pier reopened after repairs were inspected.');
 await page.getByRole('button',{name:/Mira Solano.*Mentions/}).click();await expect(page.getByRole('heading',{name:person.displayLabel,exact:true})).toBeVisible();
 await page.getByRole('button',{name:/Synthetic interview.wav/}).click();await expect(page.locator('audio')).toHaveCount(1);await expect(page.getByRole('link',{name:'Download source file'})).toHaveAttribute('href','/api/workspace/originals/original-interview/content?download=1');
 await page.getByRole('button',{name:'Topics & hashtags',exact:true}).click();await expect(page.getByRole('heading',{name:topic.displayLabel,exact:true})).toBeVisible();await expect(page.getByRole('button',{name:/Mira Solano/})).toHaveCount(0);
 await page.getByRole('button',{name:'People & organizations',exact:true}).click();await expect(page.getByRole('button',{name:/Maritime security/})).toHaveCount(0);await expect(page.getByRole('heading',{name:'Mira Solano',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Show in Neural Map',exact:true}).click();
 const launch=await page.evaluate(()=>((window as any).__libraryWindowState()).at(-1));expect(launch.data.initialEntityId).toBe('synthetic-person');expect(launch.data.initialIncludeNeighbours).toBe(true);
 await page.getByLabel('Search your library').fill('missing');await expect(page.getByRole('heading',{name:'No matching records'})).toBeVisible();
 await page.getByRole('button',{name:'Clear library search'}).click();await page.getByRole('button',{name:'Sources & saved work',exact:true}).click();
 await expect(page.getByRole('heading',{name:article.displayLabel,exact:true})).toBeVisible();await page.getByLabel('Search your library').focus();
 const input=page.getByLabel('Search your library');expect(await input.evaluate(e=>getComputedStyle(e).boxShadow)).toBe('none');
 expect(requests).not.toContain('/api/workspace/originals');expect(requests).not.toContain('/api/workspace/artifacts');
 const bounds=await page.locator('main').evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth}));expect(bounds.scroll).toBeLessThanOrEqual(bounds.width+1);
 await page.screenshot({path:info.outputPath('synthetic-canonical-library-'+width+'.png'),fullPage:true});
});
