import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import express from 'express';
import { registerNewsRoutes } from '../src/features/global-feed/server/newsRoutes';
import { registerSportsRoutes } from '../src/features/global-feed/server/sportsRoutes';
import { registerWorldMapProxyRoutes } from '../src/features/world-map/server/proxyRoutes';
import { createStockDeskRuntime } from '../src/features/stock-desk/server/legacyRuntime';
import { setQuoteFetchForTests } from '../src/features/stock-desk/server/quotes/service';
import { sanitizeProxyPath } from '../src/features/world-map/server/proxyInput';

// Actual Express handlers and sockets, isolated injected providers. No server
// import, native engine, credentials, persistent DB, browser or public network.
const app = express(); app.use(express.json());
const order: string[] = [], quotes: string[] = [], calls: any[] = [];
const guard = (name: string): express.RequestHandler => (req,res,next) => {
  order.push(name);
  if (name === 'root' && req.get('x-fixture') !== 'approved') { res.status(403).json({error:'fixture denied'}); return; }
  next();
};
app.use(guard('root'));
// /api/quote is a compatibility alias of the canonical real-time service (24 Nov 2026); its network is injected here.
setQuoteFetchForTests(async (url) => {
  if (url.includes('/SPY/info?assetclass=stocks')) return { data: null };
  if (url.includes('/SPY/info?assetclass=etf')) { quotes.push('SPY'); return { data: { symbol: 'SPY', companyName: 'Fixture', marketStatus: 'Market Open', primaryData: { lastSalePrice: '$10.00', netChange: '+1.00', percentageChange: '+11.11%', lastTradeTimestamp: 'Nov 24, 2026 10:00 AM ET', isRealTime: true } } }; }
  if (url.includes('/SPY/summary')) return { data: null };
  throw Error('Unexpected quote upstream ' + url);
}, undefined, () => Date.parse('2026-11-24T15:00:10Z'));
const stock = createStockDeskRuntime({
  getEnv: () => '', requireSensitiveRead: guard('sensitive'),
  yahooFinance: { quote: async (symbol: string) => { quotes.push(symbol); return {shortName:'Fixture',regularMarketPrice:10,regularMarketPreviousClose:9,regularMarketChange:1,regularMarketChangePercent:11,regularMarketDayHigh:12,regularMarketDayLow:8,regularMarketOpen:9,regularMarketVolume:100}; },
    search: async () => ({quotes:[{symbol:'SPY',shortname:'Fixture',quoteType:'ETF',exchange:'NYSE',exchDisp:'NYSE'}]}) } as any,
  safeExternalFetch: async () => { throw Error('Unexpected upstream'); },
  readLimitedJson: async () => { throw Error('Unexpected provider body'); },
  getMarketNewsFeed: async () => ({articles:[],generatedAt:'fixture'} as any),
  toLegacyMarketArticle: article => article as any,
});
stock.registerAlcoRoutes(app);
const league = {id:'NFL',label:'Football',endpoint:'football/nfl'};
registerSportsRoutes(app, {
  expensiveApiLimiter: guard('sports-limit'), SPORTS_LEAGUES: {NFL:league} as any,
  resolveSportsLeague: id => id === 'NFL' ? league as any : null,
  getSportsHealthReport: async () => ({ok:true} as any),
  getSportsLeagueBundle: async () => ({league} as any),
  getSportsScoreboard: async () => [] as any, getSportsStandings: async () => [] as any,
  getSportsTeams: async () => [] as any, getSportsTeamDetails: async () => null, getSportsLeagueMoves: async () => ({injuries:[],moves:[],generatedAt:"",errors:[]}),
  getSportsAthleteDetails: async () => null, getSportsMatchDetails: async () => null,
  getSportsNews: async () => ({articles:[]} as any),
  getSportsRssFeed: async url => ({fixture:url} as any),
  searchSportsNews: async (query,limit) => ({query,limit} as any),
});
const article = {id:'fixture',title:'Complete fixture title',image:'https://publisher.test/photo.jpg',summary:'Complete original text'};
const feed = {articles:[article],analysis:{},diagnostics:{},generatedAt:'2026-10-06T12:00:00Z',pagination:{imagesEnriched:true}};
const indexed: unknown[] = []; let abandonedSignal: AbortSignal | undefined;
let announceAbort!: () => void; const abortStarted = new Promise<void>(resolve => { announceAbort=resolve; });
registerNewsRoutes(app, {
  newsApiLimiter: guard('news-limit'),searchApiLimiter: guard('search-limit'),requireSensitiveRead: guard('sensitive'),
  getUnifiedNewsSources: () => [{id:'fixture'}] as any,
  getUnifiedNewsFeedPage: async (...args) => {calls.push(args);return feed as any;},
  getUnifiedNewsFeed: async (topic,_limit,options) => {
    if(topic !== 'ABORT')return feed as any;
    abandonedSignal=options?.signal;announceAbort();
    return new Promise((_resolve,reject) => abandonedSignal!.addEventListener('abort',()=>reject(abandonedSignal!.reason),{once:true})) as any;
  },
  toLegacyGlobalArticle: value => value as any,
  feedResearchSources: {register: values => {indexed.push(values);},search: () => [{id:'fixture',title:'Original',url:'https://publisher.test/article',date:'fixture',publisher:'Fixture',summary:'Full',image:''}] as any},
  searchGlobalFeedAcrossTopics: async (query,topic,limit,rapid,signal) => {calls.push({query,topic,limit,rapid,signal});return {...feed,topic,topicsSearched:['WORLD']} as any;},
  translateNewsTextBatch: async () => [] as any,
});
// Use the unchanged exported production path validator, not a test imitation.
const upstreams: string[] = [];
let fixtureOpenSkyGrant = '';
registerWorldMapProxyRoutes(app, {
  expensiveApiLimiter: guard('map-limit'),requireSensitiveRead: guard('sensitive'),
  getEnv: key => key === 'GODS_EYE_OPENSKY_OPERATIONAL_LICENSE' ? fixtureOpenSkyGrant : '',sanitizeProxyPath,parseCsvRecords:()=>[],
  readLimitedText: async response => response.text(),
  safeExternalFetch: async url => {upstreams.push(url);return {response:new Response(JSON.stringify([{code:'AUS',name:'Austin',geometry:'not retained'}])),finalUrl:url};},
  proxyFixedUpstream: async (res,url,label,options) => {upstreams.push(url);return res.json({url,label,options});},
});
const server=http.createServer(app); await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+String((server.address() as any).port);
const request=(path:string,init:RequestInit={})=>fetch(origin+path,{...init,headers:{'x-fixture':'approved',...init.headers},signal:init.signal||AbortSignal.timeout(3000)});
try {
  for(const path of ['/api/quote?symbol=SPY','/api/sports/leagues','/api/news/sources','/api/txdot/districts']){
    assert.equal((await fetch(origin+path)).status,403,'root authorization precedes every extracted family');
  }
  assert.equal(quotes.length,0);assert.equal(upstreams.length,0);
  assert.equal((await request('/api/quote')).status,400);
  assert.equal((await request('/api/quote?symbol=bad!')).status,400);
  const q=await (await request('/api/quote?symbol=spy')).json();assert.equal(q.symbol,'SPY');assert.equal(q.c,10);
  await request('/api/quote?symbol=SPY');assert.deepEqual(quotes,['SPY'],'the canonical quote cache is reused through the alias');
  assert.equal(q.sourceQuality,'live');assert.equal(q.provider,'nasdaq-last-sale');
  assert.equal((await request('/api/quote?symbol=%5EVIX')).status,404,'no free real-time source is a clear 404, never a delayed price');
  const aliases=await Promise.all(['/api/market/search?q=spy','/api/search?q=spy'].map(async path=>(await request(path)).json()));
  assert.deepEqual(aliases[0],aliases[1],'GET search aliases preserved');
  order.length=0;assert.equal((await request('/api/alco/level2/status')).status,200);assert.deepEqual(order,['root','sensitive']);
  assert.equal((await request('/api/sports/league/invalid')).status,400);
  for(const path of ['/api/sports/health','/api/sports/league/NFL','/api/sports/scoreboard/NFL','/api/sports/standings/NFL','/api/sports/teams/NFL','/api/sports/news/NFL','/api/sports/moves/NFL','/api/sports/rss?url=https%3A%2F%2Fpublisher.test%2Ffeed']){
    order.length=0;assert.equal((await request(path)).status,200);assert.deepEqual(order,['root','sports-limit']);
  }
  for(const path of ['/api/sports/team/NFL/absent','/api/sports/athlete/NFL/absent','/api/sports/summary/NFL/absent'])assert.equal((await request(path)).status,404);
  for (const query of ['date=2026-02-30', 'date=oops', 'date=', 'date=2026-09-11&date=2026-09-11']) {
    assert.equal((await request('/api/sports/scoreboard/NFL?' + query)).status,400);
  }
  assert.equal((await request('/api/sports/search')).status,400);
  assert.equal((await (await request('/api/sports/search?q=fixture&limit=999')).json()).limit,100);
  const first=await request('/api/news/feed?page=0&pageSize=36');assert.equal(first.status,200);const etag=first.headers.get('etag')!;
  assert.equal((await first.json()).articles[0].title,article.title);
  assert.equal((await request('/api/news/feed?page=0&pageSize=36&refresh=1',{headers:{'If-None-Match':etag}})).status,304);
  assert.equal(calls[1][4],true,'refresh reaches retrieval before conditional response');
  assert.equal((await request('/api/news/search')).status,400);
  await request('/api/news/search?q=fixture&topic=AUTO&mode=ai&limit=999');
  assert.equal(calls.at(-1).rapid,false);assert.equal(calls.at(-1).limit,220);assert.ok(calls.at(-1).signal instanceof AbortSignal);
  order.length=0;await request('/api/news/feed/articles/search?q=fixture');assert.deepEqual(order,['root','sensitive']);
  assert.equal((await request('/api/news/translate',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"items":[]}'})).status,400);
  order.length=0;const districts=await (await request('/api/txdot/districts')).json();
  assert.deepEqual(districts,[{code:'AUS',name:'Austin'}]);assert.deepEqual(order,['root','map-limit','sensitive']);
  await request('/api/txdot/districts');assert.equal(upstreams.length,1,'specific compact cached route wins over wildcard');
  const deniedAircraft = await request('/api/opensky/states/all');
  assert.equal(deniedAircraft.status, 403);
  assert.equal((await deniedAircraft.json()).code, 'OPENSKY_LICENSE_REQUIRED');
  assert.equal(upstreams.length, 1, 'No aircraft requests before the fixture grant');
  fixtureOpenSkyGrant = '1'; // Injected proxy fixture only. No external access or operator settings.
  for(const [path,host] of [['/api/txdot/Main/cameras','its.txdot.gov'],['/api/opensky/states/all','opensky-network.org'],['/api/adsb/v2/point/1/2/3','api.adsb.lol'],['/api/usgs/query','earthquake.usgs.gov'],['/api/nasa/events','eonet.gsfc.nasa.gov'],['/api/tfl/Line','api.tfl.gov.uk'],['/api/iss/satellites','api.wheretheiss.at'],['/api/firms/country/test','firms.modaps.eosdis.nasa.gov']]){
    const result=await request(path);assert.equal(result.status,200,path);const data=await result.json();assert.equal(new URL(data.url).hostname,host);
  }
  for(const path of ['/api/world-bank/countries','/api/world-bank/indicator/SP.POP.TOTL']){
    const result=await request(path);assert.equal(result.status,200,path);assert.equal(new URL((await result.json()).url).hostname,'api.worldbank.org');
  }
  assert.equal((await request('/api/world-bank/indicator/..%2Fsources')).status,400,'only an indicator code can vary');
  assert.equal((await request('/api/nasa/unsupported')).status,400);
  assert.equal((await request('/api/tfl/https%3Aevil')).status,500,'existing invalid-path error contract preserved');
  assert.equal((await request('/api/firms/fires')).status,503,'specific packaged route wins over wildcard and keeps key server-side');
  const before=indexed.length,controller=new AbortController(),pending=request('/api/news/feed?topic=ABORT',{signal:controller.signal});
  await abortStarted;controller.abort();await assert.rejects(pending);
  for(let i=0;i<30&&!abandonedSignal?.aborted;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(abandonedSignal?.aborted,true);assert.equal(indexed.length,before,'disconnect cannot publish a late feed result');
} finally {
  stock.clearCaches();server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
}
console.log('Extracted feature HTTP routes preserve authorization, middleware order, aliases, payloads, cache ownership, ETags, refresh, validation, fixed hosts, specific-route priority and disconnect cleanup.');
