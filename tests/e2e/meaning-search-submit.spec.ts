import {test,expect} from '@playwright/test';

test('First explicit search survives lazy loading, while mode changes do not replay it',async({page})=>{
  let release!:()=>void,loaded!:()=>void;let searches=0;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  const requested=new Promise<void>(resolve=>{loaded=resolve;});
  const object={id:'fixture-harbor',kind:'evidence',subtype:'saved_file',displayLabel:'Synthetic harbor record',description:'',aliases:[],identifiers:{},metadata:{},updatedAt:'2026-10-28T12:00:00Z'};
  await page.route('**/SemanticLibrarySearch.tsx*',async route=>{loaded();await wait;await route.continue();});
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/embeddings/status'))return route.fulfill({json:{sources:1,vectorBackend:'fixture',counts:[{modality:'text',status:'indexed',count:1}],settings:{enabled:true,allowModelDownload:false},runtime:{available:true},indexing:false}});
    if(path.endsWith('/embeddings/search')){searches++;return route.fulfill({json:{results:[{objectId:object.id,sourceId:'fixture-source',score:.8,matches:[{modality:'text',locator:{chunkIndex:0},score:.8}]}]}});}
    if(path.endsWith('/objects/by-ids'))return route.fulfill({json:{objects:[object],graphRevision:1}});
    return route.fulfill({json:{objects:[],relations:[],hasMore:false,graphRevision:1}});
  });
  await page.goto('/tests/e2e/fixtures/unified-library.html');
  await page.getByRole('button',{name:'Meaning',exact:true}).click();
  await requested;
  await page.getByLabel('Search your library').fill('ships docking');
  await page.getByLabel('Search your library').press('Enter');
  await expect(page.getByText('Opening meaning search…')).toBeVisible();release();
  await expect(page.getByRole('button',{name:/Synthetic harbor record text/i})).toBeVisible({timeout:3000});
  expect(searches).toBe(1);
  await page.getByRole('button',{name:'Keywords',exact:true}).click();
  await page.getByRole('button',{name:'Meaning',exact:true}).click();
  await expect(page.getByText('Enter a description above and press Search, or search with a media file. A result opens the record.')).toBeVisible();
  expect(searches,'returning to the view must not invoke the model automatically').toBe(1);
  await page.getByRole('button',{name:'Search',exact:true}).click();
  await expect(page.getByRole('button',{name:/Synthetic harbor record text/i})).toBeVisible();expect(searches).toBe(2);
});

test('The From filter reaches meaning search and repeats only a search already run',async({page})=>{
  const searched:Array<string|null>=[];
  const object={id:'fixture-harbor',kind:'evidence',subtype:'saved_file',displayLabel:'Synthetic harbor record',description:'',aliases:[],identifiers:{},metadata:{},updatedAt:'2026-10-28T12:00:00Z'};
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    if(path.endsWith('/library/origins'))return route.fulfill({json:{origins:['global-feed','analytics']}});
    if(path.endsWith('/embeddings/status'))return route.fulfill({json:{sources:1,vectorBackend:'fixture',counts:[{modality:'text',status:'indexed',count:1}],settings:{enabled:true,allowModelDownload:false},runtime:{available:true}}});
    if(path.endsWith('/embeddings/search')){searched.push(url.searchParams.get('origin'));return route.fulfill({json:{results:[{objectId:object.id,sourceId:'fixture-source',score:.8,matches:[{modality:'text',locator:{chunkIndex:0},score:.8}]}]}});}
    if(path.endsWith('/objects/by-ids'))return route.fulfill({json:{objects:[object],graphRevision:1}});
    return route.fulfill({json:{objects:[],relations:[],hasMore:false,graphRevision:1}});
  });
  await page.goto('/tests/e2e/fixtures/unified-library.html');
  await page.getByRole('button',{name:'Meaning',exact:true}).click();
  const from=page.getByLabel('Filter by the app a record came from');
  await from.selectOption({index:1});
  expect(searched,'choosing a filter before searching starts no search').toEqual([]);
  const chosen=await from.inputValue();
  await page.getByLabel('Search your library').fill('ships docking');
  await page.getByLabel('Search your library').press('Enter');
  await expect(page.getByRole('button',{name:/Synthetic harbor record text/i})).toBeVisible();
  expect(searched).toEqual([chosen]);
  await from.selectOption('');
  await expect.poll(()=>searched.length,{message:'a changed filter repeats the search rather than relabel old results'}).toBe(2);
  expect(searched[1]).toBeNull();
});

test('Failed and partial source coverage remains visible when the scheduler is caught up',async({page})=>{
  await page.clock.install();let statusReads=0,searches=0;
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/embeddings/status')){statusReads++;return route.fulfill({json:{sources:4,vectorBackend:'fixture',counts:[{modality:'text',status:'indexed',count:3}],coverage:{complete:1,partial:1,failed:2},settings:{enabled:true,allowModelDownload:false,autoIndex:true},autoIndex:{state:'up-to-date'},runtime:{available:true},indexing:false}});}
    if(path.endsWith('/embeddings/search')){searches++;return route.fulfill({json:{results:[]}});}
    return route.fulfill({json:{objects:[],relations:[],hasMore:false,graphRevision:1}});
  });
  await page.goto('/tests/e2e/fixtures/unified-library.html');
  await page.getByRole('button',{name:'Meaning',exact:true}).click();
  await expect(page.getByText('2 sources could not be indexed at the last check',{exact:false})).toBeVisible();
  await expect(page.getByText('1 long source partly indexed',{exact:false})).toBeVisible();
  await page.getByRole('button',{name:'Search settings'}).click();
  await expect(page.getByText('Some sources could not be indexed.')).toBeVisible();
  await expect(page.getByText('All eligible records are indexed.')).toHaveCount(0);
  await page.clock.fastForward(60_000);
  expect(statusReads).toBe(1);expect(searches).toBe(0);
});

test('Text results disclose keyword fallback while and after the meaning lane runs',async({page})=>{
  let release!:()=>void;
  const waiting=new Promise<void>(resolve=>{release=resolve;});
  const object={id:'fixture-keyword',kind:'evidence',subtype:'article',displayLabel:'Cycling safety study',description:'Protected lanes',aliases:[],identifiers:{},metadata:{},updatedAt:'2026-10-28T12:00:00Z'};
  await page.route('**/api/**',async route=>{
    const pathname=new URL(route.request().url()).pathname;
    if(pathname.endsWith('/embeddings/status'))return route.fulfill({json:{controlsOnly:true,settings:{enabled:true,allowModelDownload:false},runtime:{available:true},indexing:false}});
    if(pathname.endsWith('/embeddings/search')){
      await waiting;
      return route.fulfill({json:{lanes:{keyword:'used',meaning:'empty'},results:[{objectId:object.id,label:object.displayLabel,score:null,matches:[],lanes:['keyword']}]}});
    }
    if(pathname.endsWith('/world-memory/search'))return route.fulfill({json:{hits:[{object,score:0.02,lanes:['keyword']}],lanes:{keyword:'used',meaning:'skipped'}}});
    return route.fulfill({json:{objects:[],relations:[],hasMore:false,graphRevision:1}});
  });
  await page.goto('/tests/e2e/fixtures/unified-library.html');
  await page.getByRole('button',{name:'Meaning',exact:true}).click();
  await page.getByLabel('Search your library').fill('Cycling safety');
  await page.getByLabel('Search your library').press('Enter');
  await expect(page.getByText('Keyword matches while meaning search runs',{exact:false})).toBeVisible();
  await expect(page.getByRole('button',{name:/Cycling safety study Keyword match/i})).toBeVisible();
  await expect(page.getByText('Similarity 0.000')).toHaveCount(0);
  release();
  await expect(page.getByText('No current indexed meaning matches. Showing keyword matches.',{exact:false})).toBeVisible();
  await expect(page.getByRole('button',{name:/Cycling safety study Keyword match/i})).toBeVisible();
  await expect(page.getByText('Similarity 0.000')).toHaveCount(0);
});


test('First-time setup requires one consent action, reports progress, retries and makes an empty index ready',async({page})=>{
  let attempts=0,state='idle',polled=0,enabled=false;
  await page.route('**/api/**',async route=>{
    const pathname=new URL(route.request().url()).pathname;
    if(pathname.endsWith('/embeddings/status'))return route.fulfill({json:{sources:0,counts:[],coverage:{},settings:{enabled,allowModelDownload:enabled},runtime:{available:enabled,downloadRequired:!enabled,setupRequired:!enabled},setup:{state,...(state==='failed'?{reason:'Fixture connection interrupted. Retry to reuse cached files.'}:{})},autoIndex:{state:'waiting'},indexing:false}});
    if(pathname.endsWith('/embeddings/setup')){
      if(route.request().method()==='POST'){
        expect(route.request().postDataJSON()).toEqual({consent:true});attempts++;polled=0;state='downloading';
        return route.fulfill({json:{state,progress:{completedFiles:2,totalFiles:12}}});
      }
      polled++;
      if(attempts===1){state='failed';return route.fulfill({json:{state,reason:'Fixture connection interrupted. Retry to reuse cached files.'}});}
      if(polled===1){state='initializing';return route.fulfill({json:{state}});}
      state='ready';enabled=true;return route.fulfill({json:{state}});
    }
    return route.fulfill({json:{objects:[],relations:[],hasMore:false,graphRevision:1}});
  });
  await page.goto('/tests/e2e/fixtures/unified-library.html');
  await page.getByRole('button',{name:'Meaning',exact:true}).click();
  await page.getByRole('button',{name:'Search settings'}).click();
  await expect(page.getByText(/about 500 MB if uncached/)).toBeVisible();
  if(process.env.GE_SHOTS)await page.locator('.unified-semantic').screenshot({path:process.env.GE_SHOTS+'/meaning.png'});
  expect(attempts).toBe(0);
  await page.getByRole('button',{name:'Download model and enable meaning search'}).click();
  await expect(page.getByText('Preparing model files (2 of 12)')).toBeVisible();
  await expect(page.getByText(/Fixture connection interrupted/)).toBeVisible();
  await page.getByRole('button',{name:'Retry model setup'}).click();
  await expect(page.getByText('Initializing the local model and checking that it works…')).toBeVisible();
  await expect(page.getByText(/Local model ready/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Index up to 25 records and sources'})).toBeEnabled();
  expect(attempts).toBe(2);
});
