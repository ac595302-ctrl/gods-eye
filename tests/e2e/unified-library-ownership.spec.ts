import {test,expect} from '@playwright/test';
test('Library collection ownership survives delayed reads, stale detail and refresh',async({page})=>{
 const base={updatedAt:'2026-10-23T12:00:00Z',aliases:[],identifiers:{},metadata:{},epistemicClass:'raw_observation',reviewStatus:'unreviewed',sensitivity:'public'};
 const objects={
  sources:{...base,id:'ownership-article',kind:'evidence',subtype:'article',displayLabel:'Harbor inspection report',description:'Publisher account of the inspection.'},
  people:{...base,id:'ownership-person',kind:'entity',subtype:'person',displayLabel:'Mira Solano'},
  events:{...base,id:'ownership-event',kind:'event',subtype:'article-event',displayLabel:'Pier reopening'},
 };
 let releasePeople:()=>void=()=>{},releaseEvents:()=>void=()=>{},releasePersonDetail:()=>void=()=>{},releaseRefresh:()=>void=()=>{};
 let holdPeople=true,holdEvents=true,holdRefresh=false;
 const peopleGate=new Promise<void>(r=>releasePeople=r),eventsGate=new Promise<void>(r=>releaseEvents=r),personGate=new Promise<void>(r=>releasePersonDetail=r);
 let refreshGate=Promise.resolve();
 const reads:string[]=[];
 await page.route('**/api/**',async route=>{
  const u=new URL(route.request().url()),path=u.pathname;
  if(path==='/api/world-memory/library/reconcile')return route.fulfill({json:{objects:[],hasMore:false}});
  if(path==='/api/world-memory/objects'){
   const key=u.searchParams.get('collection') as keyof typeof objects;reads.push(key);
   if(key==='people'&&holdPeople)await peopleGate;
   if(key==='events'&&holdEvents)await eventsGate;
   if(holdRefresh)await refreshGate;
   return route.fulfill({json:{objects:objects[key]?[objects[key]]:[],hasMore:false}}).catch(()=>{});
  }
  if(path.endsWith('/dossier'))return route.fulfill({status:404,json:{error:'Not modelled by this fixture.'}});
  if(path.endsWith('/follow'))return route.fulfill({json:{following:false}}).catch(()=>{});
  if(path.includes('/api/world-memory/records/')){
   const object=Object.values(objects).find(r=>path.endsWith(r.id))!;
   if(object.id===objects.people.id)await personGate;
   return route.fulfill({json:{object,sources:[],chunks:[],relations:[],payloads:[],neighbours:[],selectedSource:null}}).catch(()=>{});
  }
  return route.fulfill({json:{objects:[]}});
 });
 await page.goto('/tests/e2e/fixtures/unified-library.html');
 const results=page.getByRole('region',{name:'Library results'}),detail=page.getByRole('complementary',{name:'Selected library record'});
 await expect(detail.getByRole('heading',{name:objects.sources.displayLabel})).toBeVisible();
 await page.getByRole('button',{name:'People & organizations',exact:true}).click();
 await expect(results.getByRole('button',{name:new RegExp(objects.sources.displayLabel)})).toHaveCount(0);
 await expect(detail.getByRole('heading')).toHaveCount(0);
 await expect(detail).toHaveText('');await expect(results.getByText(/^Loading people/)).toBeVisible(); // One place says what is read.
 releasePeople();holdPeople=false;
 await expect(detail.getByRole('heading',{name:objects.people.displayLabel})).toBeVisible();
 await expect(detail.getByText('Reading record…')).toBeVisible();
 await page.getByRole('button',{name:'Events',exact:true}).click();
 await expect(detail.getByRole('heading')).toHaveCount(0);
 await expect(results.getByRole('button',{name:new RegExp(objects.people.displayLabel)})).toHaveCount(0);
 releasePersonDetail();
 await expect(detail.getByRole('heading',{name:objects.people.displayLabel})).toHaveCount(0);
 releaseEvents();holdEvents=false;
 await expect(detail.getByRole('heading',{name:objects.events.displayLabel})).toBeVisible();
 // Same-scope refresh keeps its owned content readable instead of flashing a
 // different collection or discarding an already loaded inspector.
 refreshGate=new Promise<void>(r=>releaseRefresh=r);holdRefresh=true;
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await expect(detail.getByRole('heading',{name:objects.events.displayLabel})).toBeVisible();
 await expect(results.getByRole('button',{name:new RegExp(objects.events.displayLabel)})).toBeVisible();
 releaseRefresh();holdRefresh=false;
 await expect(results).toHaveAttribute('aria-busy','false');
 expect(reads).toContain('people');expect(reads).toContain('events');
 // Start two collection reads and return the abandoned one last.
 holdPeople=true;
 const latePeople=new Promise<void>(r=>releasePeople=r);
 let markLateStarted:()=>void=()=>{};const lateStarted=new Promise<void>(r=>markLateStarted=r);
 await page.route('**/api/world-memory/objects?**',async route=>{
  const u=new URL(route.request().url());
  if(u.searchParams.get('collection')==='people'){markLateStarted();await latePeople;return route.fulfill({json:{objects:[objects.people],hasMore:false}}).catch(()=>{});}
  return route.fallback();
 });
 await page.getByRole('button',{name:'People & organizations',exact:true}).click();
 await lateStarted;
 await page.getByRole('button',{name:'Sources & saved work',exact:true}).click();
 await expect(detail.getByRole('heading',{name:objects.sources.displayLabel})).toBeVisible();
 releasePeople();await expect(detail.getByRole('heading',{name:objects.people.displayLabel})).toHaveCount(0);
});

test('Topic imagery and Reader handoff retain the selected publication identity',async({page})=>{
 const base={updatedAt:'2026-10-23T12:00:00Z',aliases:[],identifiers:{},metadata:{},epistemicClass:'raw_observation',reviewStatus:'unreviewed',sensitivity:'public'};
 const topic={...base,revision:7,quarantineStatus:'clear',id:'topic-navigation',kind:'entity',subtype:'topic',displayLabel:'Maritime safety'};
 const publication={...base,id:'publication-navigation',kind:'evidence',subtype:'article',displayLabel:'Coast guard completes harbor inspection',description:'Retained publisher summary.'};
 const source={id:'selected-off-page-source',sourceApp:'global-feed',contentHash:'9'.repeat(16),quarantineStatus:'clear',sensitivity:'public',
  title:publication.displayLabel,metadata:{policyEnvelope:{version:1,allowedApplications:['global-feed'],approvedAt:'2026-10-23T12:00:00Z',
  retention:'indefinite',sensitivity:'public',approvedBy:'server_policy_v1'},normalizedUrl:'https://example.com/harbor-inspection',imageUrl:'https://example.com/harbor.jpg',publisher:'Harbor Gazette'},chunkCount:1};
 await page.route('**/api/**',route=>{
  const u=new URL(route.request().url());
  if(u.pathname==='/api/world-memory/library/reconcile')return route.fulfill({json:{objects:[],hasMore:false}});
  if(u.pathname==='/api/world-memory/objects')return route.fulfill({json:{objects:u.searchParams.get('collection')==='topics'?[topic]:[],hasMore:false}});
  if(u.pathname.endsWith('/dossier'))return route.fulfill({status:404,json:{error:'Not modelled by this fixture.'}});
  if(u.pathname.includes('/api/world-memory/records/'))return route.fulfill({json:{
   object:topic,selectedPublication:publication,selectedSource:source.id,selectedSourceRecord:source,
   sources:[{source:{id:'other-source',title:'A different publication',metadata:{normalizedUrl:'https://example.com/wrong'}},role:'mentioned_in'}],
   chunks:[{id:'a-selected-passage',sourceId:source.id,text:'Exact coast guard statement.'}],relations:[],payloads:[],neighbours:[]}});
  // A photo that loads: a record whose photo is missing shows no figure and no caption.
  if(u.pathname.includes('/image'))return route.fulfill({contentType:'image/gif',body:Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64')});
  return route.fulfill({json:{}});
 });
 await page.goto('/tests/e2e/fixtures/unified-library.html');
 await page.getByRole('button',{name:'Topics & hashtags',exact:true}).click();
 await expect(page.locator('figcaption')).toHaveText('Source image · '+publication.displayLabel);
 await page.getByRole('button',{name:'Read article',exact:true}).click();
 const launch=await page.evaluate(()=>((window as any).__libraryWindowState()).at(-1));
 expect(launch.data.id).toBe(publication.id);expect(launch.data.title).toBe(publication.displayLabel);
 expect(launch.data.link).toBe(source.metadata.normalizedUrl);expect(launch.data.contentSnippet).toBeUndefined();
 // Reader resolves the pinned source instead of trusting blended topic text.
 expect(launch.data.readerAccess).toBe('retained-display/v1');
 expect(launch.data.retainedReaderRecord).toEqual({recordId:topic.id,recordRevision:topic.revision,sourceId:source.id,sourceHash:source.contentHash});
 const reader=await page.evaluate(async data=>{
    const identity='/src/features/article-reader/runtime/readerLaunchIdentity.ts',receiver='/src/features/article-reader/runtime/readOnlyReader.ts';
    const {readerLaunchMode}=await import(/* @vite-ignore */ identity);
    const {retainedReaderView}=await import(/* @vite-ignore */ receiver);
    const mode=readerLaunchMode(data);
    const record=await (await fetch('/api/world-memory/records/'+mode.locator.recordId+'?sourceId='+mode.locator.sourceId)).json();
    const view=retainedReaderView(record,mode);
    let refused=false;
    record.selectedSourceRecord.contentHash='8'.repeat(16);
    try {retainedReaderView(record,mode);} catch {refused=true;}
    return {view,refused};
 },launch.data);
 expect(reader.view.title).toBe(publication.displayLabel);
 expect(reader.view.paragraphs).toEqual(['Exact coast guard statement.']);
 expect(reader.refused).toBe(true);
});
