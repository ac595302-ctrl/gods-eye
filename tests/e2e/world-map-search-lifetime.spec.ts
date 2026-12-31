import { expect, test, type Page } from '@playwright/test';
import { openLiveFeed } from './liveFeed';

type Source = 'search' | 'geo' | 'catalog';
type Call = { source: Source; query: string; aborted: boolean; settled: boolean; mode?: string };
type SearchFixture = {
  calls: Call[];
  release: (source: Source, query: string, payload: unknown) => void;
};

const search = (page: Page) => page.getByRole('combobox', { name: '' });
const options = (page: Page) => page.locator('#world-map-search-suggestions').getByRole('option');

async function installFixture(page: Page, stallMapsSdk = false) {
  // Renderer startup owns a timer from mount; capture it before navigation.
  if (stallMapsSdk) await page.clock.install({ time: Date.now() });
  // Only application assets reach the server. No provider scripts, tiles, or
  // background API reads/writes may touch a real account or database.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (stallMapsSdk && url.hostname === 'maps.googleapis.com' && url.pathname === '/maps/api/js') {
      // An inert local fixture never calls the SDK-ready callback. Aborting
      // this script instead tests the separate library-load error boundary,
      // which already unmounts GlobeView before its renderer deadline.
      return route.fulfill({ contentType: 'application/javascript', body: '/* isolated SDK stall; no provider code or network */' });
    }
    if (url.origin !== new URL(page.url()).origin && !url.hostname.match(/^(127\.0\.0\.1|localhost)$/)) {
      return route.abort();
    }
    if (url.pathname === '/api/config/client-env.json') {
      return route.fulfill({ json: { GOOGLE_MAPS_API_KEY: 'world-map-e2e-not-a-real-key' } });
    }
    // News places are decided by the isolated test server from the article text and its bundled city catalogue
    // (news program pass 2); this reads no account and writes nothing.
    if (url.pathname === '/api/world-map/article-places') return route.continue();
    if (url.pathname.startsWith('/api/')) {
      return route.fulfill({ status: 503, json: { error: 'Outside isolated search fixture' } });
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    const calls: Call[] = [];
    const pending: Array<{ call: Call; resolve: (response: Response) => void }> = [];
    const originalFetch = window.fetch.bind(window);
    // Observe the actual signal passed to fetch, not merely disappearance of
    // the dropdown. Deliberately permit late completion after abort to exercise
    // the UI's stale-generation guard as well as transport cancellation.
    // Records by ID (neighbour lookups) come from the catalog records already released, as the real store would
    // answer them; otherwise a 503 starts a retry on the paused test clock and the search never settles.
    const released: { objects: Array<{ id: string }>; graphRevision: number } = { objects: [], graphRevision: 0 };
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname === '/api/world-memory/objects/by-ids') {
        const ids = new Set((url.searchParams.get('ids') || '').split(',').filter(Boolean));
        return Promise.resolve(new Response(JSON.stringify({ objects: released.objects.filter(object => ids.has(object.id)), graphRevision: released.graphRevision }), { headers: { 'Content-Type': 'application/json' } }));
      }
      const source = url.pathname === '/api/world-memory/search' ? 'search'
        : url.pathname === '/api/geo/search' ? 'geo'
          : url.pathname === '/api/world-memory/objects' ? 'catalog' : null;
      if (!source) return originalFetch(input, init);
      const query = source === 'search' ? JSON.parse(String(init?.body || '{}')).query
        : url.searchParams.get(source === 'geo' ? 'q' : 'query');
      const signal = init?.signal || (input instanceof Request ? input.signal : undefined);
      const call: Call = { source, query: query || '', aborted: Boolean(signal?.aborted), settled: false,
        ...(source === 'search' ? { mode: JSON.parse(String(init?.body || '{}')).mode } : {}),
      };
      calls.push(call);
      signal?.addEventListener('abort', () => { call.aborted = true; }, { once: true });
      return new Promise<Response>(resolve => pending.push({ call, resolve }));
    };
    const fixture: SearchFixture = {
      calls,
      release(source, query, payload) {
        if (source === 'catalog' && payload && typeof payload === 'object') {
          const value = payload as { objects?: Array<{ id: string }>; graphRevision?: number };
          released.objects.push(...(value.objects || []));
          released.graphRevision = value.graphRevision ?? released.graphRevision;
        }
        for (const item of pending.filter(item => item.call.source === source && item.call.query === query && !item.call.settled)) {
          item.call.settled = true;
          item.resolve(new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } }));
        }
      },
    };
    Reflect.set(window, '__worldMapSearchFixture', fixture);
  });
  await page.goto('/dashboard/world-map');
  await expect(search(page)).toBeVisible();
  if (stallMapsSdk) {
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1_000);
    return;
  }
  // Advance the real debounce deterministically; remote deadlines stay frozen
  // while assertions run, so a slow runner cannot turn a stall into a timeout.
  // install() without a time keeps ticking, so pauseAt(new Date()) can land
  // behind the clock and throw "Cannot fast-forward to the past".
  const origin = Date.now();
  await page.clock.install({ time: origin - 60_000 });
  await page.clock.pauseAt(origin + 1_000);
}

async function calls(page: Page, query: string): Promise<Call[]> {
  return page.evaluate(query => (Reflect.get(window, '__worldMapSearchFixture') as SearchFixture).calls.filter(call => call.query === query), query);
}

async function query(page: Page, value: string) {
  await search(page).fill(value);
  await page.clock.runFor(200);
  await expect.poll(async () => (await calls(page, value)).map(call => call.source).sort()).toEqual(['catalog', 'geo', 'search']);
}

async function release(page: Page, source: Source, query: string, payload: unknown) {
  await page.evaluate(({ source, query, payload }) => {
    (Reflect.get(window, '__worldMapSearchFixture') as SearchFixture).release(source, query, payload);
  }, { source, query, payload });
}

const geo = (label: string) => ({ results: [{ id: label, label, lat: 30.2672, lng: -97.7431, display_name: label }] });
// Canonical search (meaning lane) replaced the retired 384-d recall (F-002).
const searchResult = (hits: unknown[]) => ({ query: '', hits, lanes: { keyword: 'skipped', meaning: 'used' }, graphRevision: 1, policyProfile: 'legacy-compatible' });
const meaningHit = (id: string, label: string, metadata: Record<string, unknown> = {}, description = 'Fixture meaning match') => ({ object: { id, kind: 'evidence', subtype: 'note', displayLabel: label, description, metadata: { sourceApp: 'fixture', ...metadata }, aliases: [] }, score: 1, lanes: ['meaning'] });
const recall = (label: string) => searchResult([meaningHit('fixture-object-meaning', label, { lat: 31, lng: -97 })]);
const noHits = searchResult([]);

test('a submitted lookup needs coordinates and never replaces the map with an error pin',async({page})=>{
  await installFixture(page);
  const inspections:string[]=[];
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.pathname==='/api/world-map/places/at')inspections.push(url.search);
  });
  const submit=async(term:string,payload:unknown)=>{
    await search(page).fill(term);
    await search(page).press('Enter');
    await expect.poll(async()=>(await calls(page,term)).some(call=>call.source==='search')).toBe(true);
    await release(page,'search',term,noHits);
    await expect.poll(async()=>(await calls(page,term)).some(call=>call.source==='geo')).toBe(true);
    await release(page,'geo',term,payload);
  };
  for(const [term,results] of [['ZzqMiss',[]],['ZzqNull',[{lat:null,lng:null}]],['ZzqRange',[{lat:91,lng:12}]]] as const){
    await submit(term,{results});
    const notice=page.getByRole('status').filter({hasText:'No reliable location'});
    await expect(notice).toContainText(term);
    await expect(page.getByText(/\[NOT FOUND\]|\[ERROR\]/)).toHaveCount(0);
    await page.getByRole('button',{name:'Dismiss search message'}).click();
    await expect(notice).toHaveCount(0);
    expect(inspections).toHaveLength(0);
  }
  await submit('ZzqValidOrigin',{results:[{label:'Test origin',lat:0,lng:0}]});
  await expect.poll(()=>inspections).toHaveLength(1);
  expect(new URLSearchParams(inspections[0]).get('lat')).toBe('0');
  expect(new URLSearchParams(inspections[0]).get('lng')).toBe('0');
});
const catalog = (label: string) => ({ objects: [{ id: 'fixture-object', kind: 'entity', subtype: 'place', displayLabel: label, metadata: { lat: 32, lng: -97 } }], relations: [] });

test.beforeEach(async ({ page }, testInfo) => {
  if(testInfo.title.startsWith('one sidebar scope'))return;
  await installFixture(page, testInfo.title.startsWith('a stalled SDK detaches'));
});

test('the Sports layer reads only league headlines and replaces a corrected publication on explicit refresh',async({page})=>{
 await page.clock.resume();
 const reads:string[]=[];
 let revision=1;
 await page.route('**/api/sports/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   const league=path.split('/').at(-1)!;
   reads.push(path);
   const story={id:'one',leagueId:league,source:'Independent fixture',title:revision===1?'Dallas hosts the exhibition game':'Dallas postpones the exhibition game',
     url:'https://example.test/sports/publication',summary:'The fixture in Dallas, Texas was announced today.',publishedAt:new Date().toISOString(),
     observedAt:new Date(Date.now()+revision*1_000).toISOString(),category:'sports'};
   return route.fulfill({json:{feed:{news:league==='NFL'?[story]:[],headlines:[],videos:[]}}});
 });
 const feed=page.getByRole('region',{name:'Live Geo Feed'});
 const refresh=feed.getByRole('button',{name:'Refresh Flash Wire'});
 await expect(refresh).toBeVisible();
 await refresh.click();
 const expected=['NFL','NBA','MLB','NHL','PL','F1'].map(league=>'/api/sports/news/'+league).sort();
 await expect.poll(()=>[...reads].sort()).toEqual(expected);
 await expect(feed).toContainText('Dallas hosts the exhibition game',{timeout:12_000});
 revision=2;
 await refresh.click();
 await expect.poll(()=>[...reads].sort()).toEqual([...expected,...expected].sort());
 await expect(feed).toContainText('Dallas postpones the exhibition game');
 await expect(feed).not.toContainText('Dallas hosts the exhibition game');
});

test('a stalled SDK detaches its Map3D subtree while search stays usable; retry starts fresh', async ({ page }) => {
  const renderer = page.getByTestId('map-3d');
  await expect(renderer).toHaveCount(1);
  await page.clock.runFor(30_001);
  await expect(page.getByRole('button', { name: 'Retry 3D map' })).toBeVisible();
  await expect(renderer).toHaveCount(0);
  await query(page, 'Austin');
  expect((await calls(page, 'Austin')).find(call => call.source === 'search')?.mode).toBe('meaning');
  await release(page, 'geo', 'Austin', geo('Austin after stopped SDK'));
  await release(page, 'search', 'Austin', noHits);
  await release(page, 'catalog', 'Austin', { objects: [], relations: [] });
  await expect(options(page).filter({ hasText: 'Austin after stopped SDK' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry 3D map' }).click();
  await expect(renderer).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Retry 3D map' })).toHaveCount(0);
  await expect(search(page)).toHaveValue('Austin');
});

test('local lookalikes cannot consume the top-eight slots before a real Austin summary match', async ({ page }, info) => {
  // World Map's App data results come from canonical Memory (the catalog lane), not a browser news cache. Twelve
  // "Faustin" records arrive before the one record whose summary names Austin; the word filter must reject them.
  await query(page, 'Austin');
  await release(page, 'geo', 'Austin', { results: [] });
  await release(page, 'search', 'Austin', noHits);
  await release(page, 'catalog', 'Austin', {
    objects: [
      ...Array.from({ length: 12 }, (_, index) => ({ id: `lookalike-${index}`, kind: 'source', subtype: 'news_article', displayLabel: `Faustin briefing ${index}`, description: 'A separate person and unrelated story.', metadata: {} })),
      { id: 'real-city', kind: 'source', subtype: 'news_article', displayLabel: 'City briefing', description: 'Austin residents discuss the next transport meeting.', metadata: {} },
    ],
    relations: [],
  });
  // When the map tools wrap onto a second row the whole row stays clear of the result tabs.
  const menu = page.locator('.world-unified-search .unified-search-popover');
  await expect(menu).toBeVisible();
  const panel = await menu.boundingBox(), bar = await page.locator('.world-map-bar').boundingBox();
  expect(panel!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height);
  await page.screenshot({ path: info.outputPath('map-results-below-toolbar.png') });
  await page.getByRole('tab', { name: 'App data', exact: true }).click();
  await expect(options(page)).toHaveCount(1);
  await expect(options(page)).toContainText('City briefing');
  await expect(options(page).filter({ hasText: 'Faustin' })).toHaveCount(0);
});

test('same-name geocoder places retain their full regional context', async ({ page }) => {
  await query(page, 'Austn');
  await release(page, 'geo', 'Austn', { results: [
    { id: 'texas', label: 'Austin', name: 'Austin, Travis County, Texas, United States', lat: 30.2, lng: -97.7, type: 'administrative' },
    { id: 'minnesota', label: 'Austin', name: 'Austin, Mower County, Minnesota, United States', lat: 43.6, lng: -93, type: 'administrative' },
  ] });
  await expect(options(page)).toHaveCount(2);
  await expect(options(page).first()).toContainText('Travis County, Texas');
  await expect(options(page).nth(1)).toContainText('Mower County, Minnesota');
});

test('Ask Map source inspection reaches the actual news evidence inspector without a model turn',async({page},info)=>{
  let runs=0;await page.route('**/api/connectors/research/**',route=>{if(new URL(route.request().url()).pathname.endsWith('/feed/run'))runs++;return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],enabled:false,text:''}});});
  // The expanded map reads the same recent Unified Memory projection as the Geo Feed.
  // Exercise a dated, canonical article through that route and the real place resolver.
  const story = {
    id: 'source-inspection-fixture', title: 'Fictional source report in Barcelona, Spain', source: 'Qualification source',
    contentSnippet: 'A synthetic report in Barcelona for source inspector checks; no actual incident.',
    link: 'https://example.test/fictional-barcelona', pubDate: new Date(Date.now() - 90_000).toISOString(),
    category: 'WORLD', image: '', canonicalArticleId: 'source-inspection-canonical',
    canonicalRevisionId: 'source-inspection-revision',
  };
  let publish!: () => void;
  const hold = new Promise<void>(resolve => { publish = resolve; });
  await page.route('**/api/news/feed/articles/published**', async route => {
    await hold;
    await route.fulfill({ json: { articles: [story], nextOffset: null } });
  });
  await page.clock.resume();await page.reload();await page.getByRole('button',{name:'Ask Map',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const draft=page.getByRole('textbox',{name:'Research question'});await draft.fill('Retain the expanded map follow-up');
  publish();
  await page.getByRole('region',{name:'Ask Map view of the map'}).getByRole('button',{name:/Fictional source report in Barcelona/}).first().click();
  await expect(page.getByRole('button',{name:'Dock research sidebar',exact:true})).toBeVisible();await expect(draft).toHaveValue('Retain the expanded map follow-up');
  const popup=page.locator('.world-map-detail-popup');await expect(popup).toBeVisible();expect(await popup.evaluate(node=>{const box=node.getBoundingClientRect(),top=document.elementFromPoint(box.x+box.width/2,box.y+20);return !!top&&node.contains(top);})).toBe(true);
  await expect(page.locator('.map-news-detail')).toContainText('Fictional source report in Barcelona');await expect(page.locator('.map-news-detail')).toContainText('Qualification source');await page.locator('.map-news-evidence summary').click();await expect(page.locator('.map-news-evidence')).toContainText('Barcelona');await expect(page.locator('.map-news-evidence')).toContainText('source-inspection-canonical');await expect(page.locator('.map-news-evidence')).toContainText('not a calibrated probability');expect(runs).toBe(0);
  await page.screenshot({path:info.outputPath('ask-map-news-source-inspector.png')});
  await page.getByRole('button',{name:'Close location details',exact:true}).click();await expect(popup).toHaveCount(0);await expect(draft).toHaveValue('Retain the expanded map follow-up');await expect(draft).toBeVisible();
});

test('bounded connection previews disclose omissions without assigning an arbitrary root location', async ({ page }) => {
  await query(page, 'Austn');
  await release(page, 'geo', 'Austn', { results: [] });
  await release(page, 'search', 'Austn', noHits);
  await release(page, 'catalog', 'Austn', {
    objects: [
      { id: 'root-fixture', kind: 'entity', subtype: 'organization', displayLabel: 'Austn office fixture', metadata: {} },
      { id: 'city-fixture', kind: 'location', displayLabel: 'Recorded city fixture', metadata: { lat: 30, lng: -97 } },
    ],
    graphRevision: 44, relationsHasMore: true,
    relations: [{ id: 'located', sourceObjectId: 'root-fixture', targetObjectId: 'city-fixture', relationType: 'located_in', status: 'verified' }],
  });
  await page.getByRole('tab', { name: 'App data', exact: true }).click();
  await options(page).filter({ hasText: 'Austn office fixture' }).click();
  await expect(page.getByRole('button', { name: 'Place on map', exact: true })).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'Showing a bounded connection preview' })).toBeVisible();
});

test('grouped search places only recorded endpoints and preserves relation revision',async({page},info)=>{
  await query(page,'Austn');
  await release(page,'geo','Austn',{results:[]});
  await release(page, 'search', 'Austn', noHits);
  const objects=[
    {id:'root-fixture',kind:'entity',subtype:'organization',displayLabel:'Austn office fixture',metadata:{lat:30.2,lng:-97.7}},
    {id:'endpoint-fixture',kind:'location',subtype:'place',displayLabel:'Recorded station fixture',metadata:{lat:30.3,lng:-97.8}},
    {id:'unlocated-fixture',kind:'entity',subtype:'person',displayLabel:'Austn unlocated fixture',metadata:{}},
  ];
  await release(page,'catalog','Austn',{objects,graphRevision:44,relations:[{id:'relation-fixture',sourceObjectId:'root-fixture',targetObjectId:'endpoint-fixture',relationType:'linked_to',label:'Recorded link',status:'verified',direction:'symmetric'}]});
  await page.getByRole('tab',{name:'App data',exact:true}).click();
  // Only records whose words match the query are App data; the linked station is reached through Connections.
  await expect(options(page)).toHaveCount(2);
  await expect(options(page).filter({hasText:'Recorded station fixture'})).toHaveCount(0);
  await options(page).filter({hasText:'Austn unlocated fixture'}).click();
  await expect(page.getByRole('button',{name:'Place on map',exact:true})).toBeDisabled();
  await expect(options(page).filter({hasText:'Austn unlocated fixture'})).toContainText('No location recorded');
  await page.getByRole('tab',{name:'Connections',exact:true}).click();
  await expect(options(page)).toHaveCount(1);
  await expect(options(page)).toContainText('Recorded link · Reviewed link');
  await page.screenshot({path:info.outputPath('world-unified-search-qualified.png')});
  await page.getByRole('button',{name:'Inspect connection',exact:true}).click();
  await expect(page.getByRole('region',{name:'Selected app record',exact:true})).toContainText('Recorded relationship, not a travel route or proof of causation.');
  await expect(page.getByRole('status').filter({hasText:'2 record locations · 1 geometric connections · revision 44'})).toBeVisible();
  await page.getByRole('status').filter({hasText:'geometric connections · revision 44'}).getByRole('button',{name:'Clear',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'geometric connections · revision 44'})).toHaveCount(0);
});

test('an unlocated meaning match opens its canonical record in the shared Library without extra map reads',async({page})=>{
  await query(page,'Austn');await release(page,'geo','Austn',{results:[]});await release(page,'catalog','Austn',{objects:[],relations:[]});
  await release(page,'search','Austn',searchResult([meaningHit('only-object','Austn source',{},'A bounded record description, not a full body.')]));
  await expect(options(page)).toHaveCount(1);await expect(page.getByRole('button',{name:'Place on map',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Show record',exact:true}).click();
  // A canonical record is navigation into the shared Library inspector, not a copied preview.
  await expect(page.getByRole('heading',{name:'Unified Files',exact:true})).toBeVisible();await expect(page.getByRole('searchbox').or(page.getByPlaceholder(/search/i)).filter({hasText:''}).first()).toHaveValue('Austn source');expect((await calls(page,'Austn')).length).toBe(3);
});

test('unlocated recorded relationships remain inspectable without fabricated pins or lines',async({page},info)=>{
  await query(page,'Austn');await release(page,'geo','Austn',{results:[]});await release(page, 'search', 'Austn', noHits);
  await release(page,'catalog','Austn',{objects:[{id:'unlocated-a',kind:'entity',displayLabel:'Austn research group',metadata:{}},{id:'unlocated-b',kind:'entity',displayLabel:'Austn review group',metadata:{}}],graphRevision:52,relations:[{id:'unlocated-relation',sourceObjectId:'unlocated-a',targetObjectId:'unlocated-b',label:'Recorded collaboration',relationType:'collaborates_with',direction:'symmetric',status:'draft'}]});
  await page.getByRole('tab',{name:'Connections',exact:true}).click();await expect(options(page)).toHaveCount(1);await expect(options(page)).toContainText('No location recorded');await expect(page.getByRole('button',{name:'Place on map',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Inspect connection',exact:true}).click();const record=page.getByRole('region',{name:'Selected app record',exact:true});await expect(record).toContainText('0 of 2 endpoints have location evidence');await record.getByText('Inspect stored record',{exact:true}).click();await expect(record).toContainText('unlocated-b');await expect(record).toContainText('unlocated-relation');await expect(page.getByRole('status').filter({hasText:'geometric connections'})).toHaveCount(0);
  await page.screenshot({path:info.outputPath('world-search-unlocated-relationship.png')});
});

test('crowded source lanes retain places and disclose omitted result and relation previews',async({page})=>{
  await query(page,'Austn');await release(page,'geo','Austn',{results:Array.from({length:5},(_,i)=>({id:'place-'+i,label:'Austn place '+i,lat:30+i,lng:-97}))});
  await release(page,'search','Austn',searchResult(Array.from({length:8},(_,i)=>meaningHit('meaning-'+i,'Austn receipt '+i))));
  await release(page,'catalog','Austn',{objects:Array.from({length:8},(_,i)=>({id:'catalog-'+i,kind:'entity',displayLabel:'Austn object '+i,metadata:{}})),graphRevision:54,relations:Array.from({length:13},(_,i)=>({id:'relation-'+i,sourceObjectId:'catalog-0',targetObjectId:'catalog-1',label:'Recorded relation '+i,relationType:'related_to',direction:'directed',status:'draft'}))});
  await expect(options(page)).toHaveCount(24);await expect(page.getByRole('status').filter({hasText:'Showing 24 of 33 matching previews across sources.'})).toBeVisible();await expect(page.getByRole('status').filter({hasText:'first 12 recorded relation previews'})).toBeVisible();
  await page.getByRole('tab',{name:'Places',exact:true}).click();await expect(options(page)).toHaveCount(5);await page.getByRole('tab',{name:'Connections',exact:true}).click();expect(await options(page).count()).toBeGreaterThan(0);await page.getByRole('tab',{name:'App data',exact:true}).click();await expect(options(page).filter({hasText:'Austn receipt'}).first()).toBeVisible();
});

test('World Map geocoder publishes Austn while recall and catalog remain stalled', async ({ page }) => {
  await query(page, 'Austn');
  await release(page, 'geo', 'Austn', geo('Austin geocoder fixture'));
  await expect(options(page)).toHaveCount(1);
  await expect(options(page).first()).toContainText('Austin geocoder fixture');
  expect((await calls(page, 'Austn')).filter(call => call.source !== 'geo').every(call => !call.settled && !call.aborted)).toBe(true);
  await release(page, 'search', 'Austn', recall('Austn recall fixture'));
  await expect(options(page)).toHaveCount(2);
  await release(page, 'catalog', 'Austn', catalog('Austn canonical fixture'));
  await expect(options(page)).toHaveCount(3);
  await expect(options(page).nth(0)).toContainText('Austn canonical fixture');
  await expect(options(page).nth(1)).toContainText('Austn recall fixture');
  await expect(options(page).nth(2)).toContainText('Austin geocoder fixture');
});

test('World Map local known location publishes with every remote stalled and retains first rank', async ({ page }) => {
  await query(page, 'Austin');
  await expect(options(page).first()).toContainText('Austin');
  await expect(options(page).first()).toContainText('Places');
  expect((await calls(page, 'Austin')).every(call => !call.settled && !call.aborted)).toBe(true);
  await release(page, 'geo', 'Austin', geo('Austin geocoder fixture'));
  await release(page, 'search', 'Austin', recall('Austin recall fixture'));
  await release(page, 'catalog', 'Austin', catalog('Austin canonical fixture'));
  await expect(options(page)).toHaveCount(4);
  for (const [index, label] of ['Places', 'Austin canonical fixture', 'Austin recall fixture', 'Austin geocoder fixture'].entries()) {
    await expect(options(page).nth(index)).toContainText(label);
  }
});

for (const interaction of ['focus', 'hover'] as const) {
  test(`World Map preserves an option under ${interaction} until interaction leaves, then flushes the latest rank`, async ({ page }) => {
    await query(page, 'Austn');
    await release(page, 'geo', 'Austn', geo('Austin geocoder fixture'));
    const geocoderOption = options(page).filter({ hasText: 'Austin geocoder fixture' });
    await expect(geocoderOption).toBeVisible();
    await expect(page.getByText('Checking app records and locations…', { exact: true })).toBeVisible();
    if (interaction === 'focus') {
      await geocoderOption.focus();
      await expect(geocoderOption).toBeFocused();
      // Catch the former input-blur timer closing the list after focus enters it.
      await page.clock.runFor(250);
      await expect(geocoderOption).toBeVisible();
      await expect(geocoderOption).toBeFocused();
    } else await geocoderOption.hover();
    const initialBox = await geocoderOption.boundingBox();
    expect(initialBox).not.toBeNull();

    // Both higher-ranked sources arrive after interaction starts. Waiting for
    // the ranking indicator to disappear proves the final snapshot was handled,
    // rather than passing a negative assertion before its promise callbacks ran.
    await release(page, 'search', 'Austn', recall('Austn recall fixture'));
    await release(page, 'catalog', 'Austn', catalog('Austn canonical fixture'));
    await expect(page.getByText('Checking app records and locations…', { exact: true })).toHaveCount(0);
    await expect(options(page)).toHaveCount(1);
    await expect(options(page).first()).toContainText('Austin geocoder fixture');
    expect(await geocoderOption.boundingBox()).toEqual(initialBox);
    if (interaction === 'focus') await expect(geocoderOption).toBeFocused();
    else expect(await geocoderOption.evaluate(element => element.matches(':hover'))).toBe(true);

    if (interaction === 'focus') await search(page).focus();
    else await page.mouse.move(0, 0);
    await expect(options(page)).toHaveCount(3);
    await expect(options(page).nth(0)).toContainText('Austn canonical fixture');
    await expect(options(page).nth(1)).toContainText('Austn recall fixture');
    await expect(options(page).nth(2)).toContainText('Austin geocoder fixture');
  });
}

test('World Map spinner hover permits results and moving off an option flushes within the list', async ({ page }) => {
  await query(page, 'Austn');
  const ranking = page.getByText('Checking app records and locations…', { exact: true });
  await ranking.hover();
  await release(page, 'geo', 'Austn', geo('Austin geocoder fixture'));
  await expect(options(page)).toHaveCount(1);
  await options(page).first().hover();
  await release(page, 'search', 'Austn', recall('Austn recall fixture'));
  // Advance to the catalog deadline (10 s for suggestions) to obtain an observable publication barrier
  // while the option is hovered. Geocoder/recall already completed normally.
  await page.clock.runFor(10_000);
  await expect(page.getByRole('status').filter({ hasText: /catalog search did not respond/ })).toBeVisible();
  await expect(options(page)).toHaveCount(1);
  // The status row is inside the same list: this exercises pointermove, not
  // pointerleave, and must apply the pending recall result.
  await page.getByRole('status').filter({ hasText: /catalog search did not respond/ }).hover();
  await expect(options(page)).toHaveCount(2);
  await expect(options(page).first()).toContainText('Austn recall fixture');
});

test('World Map query cleanup drops a snapshot deferred by hover', async ({ page }) => {
  await query(page, 'Austn');
  await release(page, 'geo', 'Austn', geo('Austin geocoder fixture'));
  await options(page).first().hover();
  await release(page, 'search', 'Austn', recall('STALE deferred recall'));
  await release(page, 'catalog', 'Austn', catalog('STALE deferred canonical'));
  await expect(page.getByText('Checking app records and locations…', { exact: true })).toHaveCount(0);
  await expect(options(page)).toHaveCount(1);
  await query(page, 'London');
  await page.mouse.move(0, 0);
  await release(page, 'geo', 'London', geo('London current fixture'));
  await expect(options(page).filter({ hasText: 'London current fixture' })).toBeVisible();
  await expect(options(page).filter({ hasText: /STALE|Austin geocoder fixture/ })).toHaveCount(0);
});

test('World Map query replacement aborts all old sources and ignores late results', async ({ page }) => {
  await query(page, 'Austn');
  await query(page, 'London');
  await expect.poll(async () => (await calls(page, 'Austn')).every(call => call.aborted)).toBe(true);
  await release(page, 'geo', 'Austn', geo('STALE geocoder fixture'));
  await release(page, 'search', 'Austn', recall('STALE recall fixture'));
  await release(page, 'catalog', 'Austn', catalog('STALE canonical fixture'));
  await release(page, 'geo', 'London', geo('London current fixture'));
  await expect(options(page).filter({ hasText: 'London current fixture' })).toBeVisible();
  await expect(options(page).filter({ hasText: 'STALE' })).toHaveCount(0);
  expect((await calls(page, 'London')).filter(call => !call.settled).every(call => !call.aborted)).toBe(true);
});

test('World Map clear button aborts all sources and late completions cannot restore suggestions', async ({ page }) => {
  await query(page, 'Austn');
  await page.getByRole('button', { name: 'Clear map search', exact: true }).click();
  await expect(search(page)).toHaveValue('');
  await expect.poll(async () => (await calls(page, 'Austn')).every(call => call.aborted)).toBe(true);
  await release(page, 'geo', 'Austn', geo('STALE geocoder fixture'));
  await release(page, 'search', 'Austn', recall('STALE recall fixture'));
  await release(page, 'catalog', 'Austn', catalog('STALE canonical fixture'));
  await page.clock.runFor(500);
  await expect(page.locator('#world-map-search-suggestions')).toHaveCount(0);
  await search(page).focus();
  await expect(page.getByText(/STALE|Map intelligence search failed/)).toHaveCount(0);
  expect(await calls(page, 'Austn')).toHaveLength(3);
});

test('World Map SPA navigation aborts in-flight sources on unmount', async ({ page }) => {
  await query(page, 'Austn');
  // Same-document navigation preserves the fixture and signals for inspection;
  // a full page.goto would destroy them and could mask missing React cleanup.
  await page.evaluate(() => {
    history.pushState({}, '', '/dashboard');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(search(page)).toHaveCount(0);
  await expect.poll(async () => (await calls(page, 'Austn')).every(call => call.aborted)).toBe(true);
  await release(page, 'geo', 'Austn', geo('STALE navigation fixture'));
  await release(page, 'search', 'Austn', recall('STALE navigation recall'));
  await release(page, 'catalog', 'Austn', catalog('STALE navigation canonical'));
  await page.clock.runFor(500);
  await expect(page.getByText(/STALE navigation/)).toHaveCount(0);
});

test('one sidebar scope shares retained reporting between Feed and map without a header or a live provider request',async({page},info)=>{
 const id='10000000-0000-4000-8000-000000000001';let retainedReads=0,entityReads=0;
 const chat={id,projectId:'20000000-0000-4000-8000-000000000001',title:'Riyadh airport investigation',summary:'',updatedAt:'2026-10-17T00:00:00Z',turns:[],investigation:{version:'intel-investigation/v1',revision:3,focus:{terms:['Riyadh airport'],entities:[{objectId:'saudi',kind:'location',label:'Saudi Arabia'}]},annotations:[]}};
 const articles=[{id:'linked',title:'Riyadh airport operations resume',link:'https://example.com/retained',source:'Fixture reporting',pubDate:'2026-10-17T14:00:00Z',contentSnippet:'Reporting from Riyadh, Saudi Arabia.',image:'',category:'WORLD'},{id:'wrong',title:'London station opens',link:'https://example.com/wrong',source:'Fixture reporting',pubDate:'2026-10-17T14:00:00Z',contentSnippet:'Reporting from London.',image:'',category:'WORLD'}];
 await page.addInitScript(id=>localStorage.setItem('gods-eye:active-investigation',id),id);
 await page.route('**/*',route=>{const url=new URL(route.request().url());if(!['localhost','127.0.0.1'].includes(url.hostname))return route.abort();const p=url.pathname;
  if(p==='/api/config/client-env.json')return route.fulfill({json:{GOOGLE_MAPS_API_KEY:'isolated-no-real-key'}});
  if(p.endsWith('/research/conversations'))return route.fulfill({json:{conversations:[chat],projects:[]}});
  if(p.endsWith('/'+id))return route.fulfill({json:chat});
  if(p==='/api/world-memory/entity-evidence'){entityReads++;return route.fulfill({json:{graphRevision:19,entities:[{requestedId:'saudi',objectId:'saudi',state:'active',kind:'location',label:'Saudi Arabia',aliases:[],urls:['https://example.com/retained'],sourceCount:1,truncated:false}]}});}
  if(p==='/api/news/feed/articles/scope'){retainedReads++;return route.fulfill({json:{articles,truncated:false}});}
  if(p==='/api/news/feed')return route.fulfill({json:{articles:[],generatedAt:'2026-10-17T15:00:00Z',pagination:{page:0,pageSize:36,hasMore:false,nextPage:null}}});
  if(p==='/api/news/sources')return route.fulfill({json:{sources:[]}});
  // Places are decided by the real server from the article text (news program pass 2).
  if(p==='/api/world-map/article-places')return route.continue();
  if(p.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Outside isolated scope fixture'}});return route.continue();
 });
 await openLiveFeed(page);await expect(page.locator('.global-article-card')).toHaveCount(1);await expect(page.locator('.global-article-card')).toContainText('Riyadh airport operations resume');await expect(page.locator('.investigation-lens-bar')).toHaveCount(0);
 await page.getByRole('button',{name:'Investigation workspace',exact:true}).click();const panel=page.getByRole('region',{name:'Investigation workspace'});await panel.getByRole('button',{name:'Scope',exact:true}).click();await expect(panel).toContainText('1 usable web link');
 await page.getByRole('link',{name:'World Map',exact:true}).click();const geo=page.getByRole('region',{name:'Live Geo Feed'});await expect(geo.getByRole('button',{name:'Show location details: Riyadh airport operations resume',exact:true})).toBeVisible({timeout:20000});await expect(geo).not.toContainText('London station opens');await expect(panel).toContainText('Located reporting only');await expect(page.locator('.investigation-lens-bar')).toHaveCount(0);
 expect(retainedReads).toBe(1);expect(entityReads).toBe(1);await page.screenshot({path:info.outputPath('actual-sidebar-scope-world-map-provider-disabled.png')});
 await page.getByRole('link',{name:'Global Feed',exact:true}).click();await expect(page.locator('.global-article-card')).toHaveCount(1);expect(retainedReads).toBe(1);
 await panel.getByRole('button',{name:'Clear filter',exact:true}).click();await expect(panel).toContainText('Shared filtering cleared. Saved investigation unchanged.');expect(await page.evaluate(()=>localStorage.getItem('gods-eye:active-investigation'))).toBeNull();
});

// F-305 (7 Dec 2026): typing suggestions waited for the 2.2 MB city catalogue before any network lane started. The
// catalogue download is held here; Memory, meaning and geocoder requests must start anyway, and the Places row follows
// when the catalogue arrives.
test('suggestion lanes start while the city catalogue is still loading', async ({ page }) => {
  let releaseCity!: () => void;
  const held = new Promise<void>(resolve => { releaseCity = resolve; });
  let cityRequested = false;
  await installFixture(page);
  await page.route(/cityCatalog|cities\.json/, async route => { cityRequested = true; await held; await route.continue(); });
  await search(page).fill('Austin');
  await page.clock.runFor(200);
  await expect.poll(async () => (await calls(page, 'Austin')).map(call => call.source).sort()).toEqual(['catalog', 'geo', 'search']);
  expect(cityRequested, 'the catalogue was still loading when the lanes started').toBe(true);
  await release(page, 'geo', 'Austin', geo('Austin, Texas'));
  await expect(options(page).filter({ hasText: 'Austin, Texas' })).toHaveCount(1);
  releaseCity();
});
