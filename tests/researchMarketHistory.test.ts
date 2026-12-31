import assert from 'node:assert/strict';
import {marketBarsRequest,marketHistoryRequest} from '../src/features/stock-desk/contracts/researchHistory';
import {checkedBars,checkedHistory} from '../src/features/stock-desk/shared/historyAdmission';
import {qualifiedBars,qualifiedHistory,readMarketHistory} from '../src/features/stock-desk/server/history/researchHistory';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import type {ResearchEngine,ResearchEvent} from '../src/shared/externalResearch';
import {sceneViewPreview} from '../src/shared/researchView';
import {sceneProgramSource} from '../src/features/ask-ai/runtime/sceneProgram';
const request=marketHistoryRequest.parse({symbol:'tsla',from:'2024-01-01',to:'2024-03-01',interval:'1wk'}),now=Date.parse('2026-10-11');
const raw={meta:{currency:'USD'},quotes:[{date:new Date('2024-01-05'),close:230,volume:2000},{date:new Date('2024-01-12'),close:221,volume:3001},{date:new Date('2024-01-12'),close:221,volume:3001},{date:new Date('2024-01-19'),close:null},{date:new Date('2024-05-01'),close:99},{date:new Date('2024-01-20'),close:-1}]};
const history=qualifiedHistory(request,raw,now);assert.deepEqual(history.points.map(point=>point.close),[230,221]);assert.equal(history.points[0].time,1704412800);assert.equal(history.basis,'provider_close');
assert.throws(()=>qualifiedHistory(request,{quotes:[]}),/No qualified/);assert.equal(marketHistoryRequest.safeParse({...request,from:'2024-02-30'}).success,false);assert.equal(marketHistoryRequest.safeParse({...request,from:'2020-01-01',interval:'1d'}).success,false);
const index=new FeedResearchSourceIndex(':memory:');let providerReads=0,problem:unknown;
const engine:ResearchEngine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:async input=>{
  try{assert.ok(input.tools.some(tool=>tool.name==='market_history'));assert.match(input.prompt,/ONE integrated chart/);assert.match(input.prompt,/Greetings.*no quote/);const result=await input.callTool('market_history',request) as any;assert.equal(result.history.points[0].close,230);assert.ok(result.history.citationId);const corrected=await input.callTool('market_history',request) as any;assert.equal(corrected.history.points[0].close,231);assert.notEqual(result.history.citationId,corrected.history.citationId);return `Historical closes [${result.history.citationId}].`;}catch(error){problem=error;throw error;}
}};
const service=new ResearchService({engines:[engine],feedSources:index,marketHistory:async(value,signal)=>{signal.throwIfAborted();providerReads++;return qualifiedHistory(value,{...raw,quotes:raw.quotes.map((quote,i)=>i===0&&providerReads>1?{...quote,close:231}:quote)},now);},scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'fixture',invoke:async()=>{throw Error('No private sources');}});
try{const events:ResearchEvent[]=[];await service.runFeed({engine:'codex',model:'fixture',surface:'feed',selectedIds:[],question:'Show TSLA with cited catalysts',requestKey:crypto.randomUUID(),deskContext:{desk:'stock',symbol:'TSLA',watchlist:[]}},event=>events.push(event),new AbortController().signal);assert.ifError(problem);assert.equal(providerReads,2);assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));const view=events.filter(event=>event.type==='view').at(-1);assert.equal(view?.type==='view'&&view.view.marketHistory?.points[1].close,221);}finally{await service.dispose();index.close();}
const cancelled=new AbortController();cancelled.abort(new Error('Stopped before provider access'));await assert.rejects(()=>readMarketHistory(request,cancelled.signal),/Stopped before provider access/);
const longRequest=marketHistoryRequest.parse({symbol:'TSLA',from:'2020-01-01',to:'2025-01-01',interval:'1wk'});
const large=qualifiedHistory(longRequest,{meta:{currency:'USD'},quotes:Array.from({length:260},(_,i)=>({date:new Date(Date.parse('2020-01-01')+i*7*86400000),close:230.123456789+i,volume:123456789123+i}))},now);
assert.ok(Buffer.byteLength(JSON.stringify(large))>7000,'Qualification must exceed the ordinary prose excerpt limit');
const largeView={version:1 as const,surface:'stock' as const,capturedAt:now,truncated:false,note:'Synthetic complete series',nodes:[],edges:[],points:[],marketHistory:large};
assert.equal(sceneViewPreview(largeView,new Set(),18000)?.marketHistory?.points.length,260);
const completeProgram=sceneProgramSource('return {html:"<p>Complete qualified series</p>",state:{}};',[],'stock',{},null,undefined,largeView);assert.match(completeProgram,/"marketHistory"/);assert.ok(Buffer.byteLength(completeProgram)<=32*1024,'The existing computation input ceiling is unchanged');
const largeIndex=new FeedResearchSourceIndex(':memory:');let largeProblem:unknown;
const largeService=new ResearchService({engines:[{...engine,run:async input=>{try{const result=await input.callTool('market_history',longRequest) as any;assert.equal(result.history.points.length,260);assert.ok(result.history.citationId);return `Full history [${result.history.citationId}].`;}catch(error){largeProblem=error;throw error;}}}],feedSources:largeIndex,marketHistory:async()=>large,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'fixture',invoke:async()=>{throw Error('No private sources');}});
try{const events:ResearchEvent[]=[];await largeService.runFeed({engine:'codex',model:'fixture',surface:'feed',selectedIds:[],question:'Inspect the complete synthetic history',requestKey:crypto.randomUUID(),deskContext:{desk:'stock',symbol:'TSLA',watchlist:[]}},event=>events.push(event),new AbortController().signal);assert.ifError(largeProblem);assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));const view=events.filter(event=>event.type==='view').at(-1);assert.equal(view?.type==='view'&&view.view.marketHistory?.points.length,260);}finally{await largeService.dispose();largeIndex.close();}
console.log('Market history uses atomic bounded closes, cancellation, qualified units/source, current citations and one shared view; no pseudo-prices.');

// Long price tables for measurements (26 Dec 2026): a multi-year test ran out of the text budget. Expected rows are written out.
const barsRequest=marketBarsRequest.parse({symbol:'TSLA',from:'2019-01-01',to:'2026-12-27'});assert.equal(barsRequest.fields,'ohlc');assert.equal(marketBarsRequest.safeParse({...barsRequest,from:'2010-01-01'}).success,false);
// 14:30 UTC and 21:00 UTC are the same New York day; a bar stamped 01:00 UTC belongs to the day before.
const bars=qualifiedBars(barsRequest,{meta:{currency:'USD',exchangeTimezoneName:'America/New_York'},events:{splits:[{date:new Date('2022-08-25T13:30:00Z'),numerator:3,denominator:1}]},quotes:[
 {date:new Date('2019-01-03T14:30:00Z'),open:20.466999,high:20.626667,low:19.825333,close:20.024,volume:5},{date:new Date('2019-01-02T14:30:00Z'),open:20.40667,high:21.00866,low:19.92,close:20.674667,volume:7},
 {date:new Date('2019-01-05T01:00:00Z'),open:.123456789,high:.2,low:.1,close:.15},{date:new Date('2019-01-07T14:30:00Z'),open:null,high:1,low:1,close:22},{date:new Date('2027-01-02T14:30:00Z'),open:1,high:1,low:1,close:1}]},Date.parse('2026-12-26'));
assert.equal(bars.rows,'2019-01-02,20.40667,21.00866,19.92,20.674667\n2019-01-03,20.466999,20.626667,19.825333,20.024\n2019-01-04,0.123456789,0.2,0.1,0.15');
assert.deepEqual([bars.columns.join(','),bars.count,bars.first,bars.last,bars.missing,bars.splits],['date,open,high,low,close',3,'2019-01-02','2019-01-04',1,[{date:'2022-08-25',ratio:'3:1'}]]);
assert.equal(qualifiedBars({...barsRequest,fields:'close'},{quotes:[{date:new Date('2019-01-02'),close:5}]},now).rows,'2019-01-02,5');
const daily=marketHistoryRequest.parse({...request,interval:'1d'});
const meta={symbol:'TSLA',currency:'USD',exchangeTimezoneName:'America/New_York',instrumentType:'EQUITY',dataGranularity:'1d'};
const exact={date:new Date('2024-01-05T14:30:00Z'),open:.000001,high:1.0000001,low:.0000003,close:.00000043,volume:11};
const snapshot={meta,quotes:[exact]};
const dayRead=qualifiedHistory(daily,snapshot,now), fullDay={...daily,fields:'ohlcv' as const},table=qualifiedBars(fullDay,snapshot,now);
const beforeClose=Date.parse('2024-01-05T20:59:59Z');
assert.deepEqual(checkedHistory(dayRead,daily,beforeClose+1000).dates,['2024-01-05']);
assert.deepEqual(checkedBars(table,fullDay,beforeClose+1000),[table.rows]);
assert.throws(()=>checkedBars(table,fullDay,beforeClose));
assert.throws(()=>checkedHistory(dayRead,daily,beforeClose));
const [point]=dayRead.points;
for(const delta of [{points:[point,{...point,time:point.time+600}]},{symbol:'NVDA'},
  {exchangeTimezone:'Australia/Sydney'},{exchangeTimezone:'Unknown'},{points:[{...point,time:point.time+86400}]},
  {capturedAt:0},{source:' '},{currency:''}])assert.throws(()=>checkedHistory({...dayRead,...delta},daily));
for(const delta of [{count:2},{count:2,rows:table.rows+'\n'+table.rows},{first:'2024-01-03'},
    {columns:table.columns.slice(1)}, {rows:table.rows+',11'},{rows:table.rows.slice(0,-3)},
    {rows:table.rows+'x'},{rows:table.rows.replace('3e-7','0.5')},{rows:table.rows.replace('4.3e-7','Infinity')},
    {rows:table.rows.replace(',11',',-1')},{exchangeTimezone:'Asia/Tokyo'}, {symbol:'ACME'},
    {splits:[{date:table.first,ratio:'1:0'}]}, {splits:[{date:'2024-01-11',ratio:'3:1'}]},
    {splits:Array(2).fill({date:table.first,ratio:'2:1'})}])assert.throws(()=>checkedBars({...table,...delta},fullDay,beforeClose+1000));
const split={date:exact.date,numerator:3,denominator:1};
assert.equal(qualifiedBars(fullDay,{...snapshot,events:{splits:[split,split]}},now).splits.length,1);
assert.throws(()=>qualifiedBars(fullDay,{...snapshot,events:{splits:[split,{...split,numerator:2}]}},now),/conflicting split/);
const gap={...table,rows:table.rows.slice(0,-2)};
assert.deepEqual(checkedBars(gap,fullDay),[gap.rows]);
assert.equal(qualifiedBars({...daily,fields:'ohlcv'},snapshot,now).rows,'2024-01-05,0.000001,1.0000001,3e-7,4.3e-7,11');
assert.equal(qualifiedHistory(daily,snapshot,now).points[0].close,.00000043);
for(const wrong of [{symbol:'AAPL'},{dataGranularity:'5m'}])assert.throws(()=>qualifiedHistory(daily,{...snapshot,meta:{...meta,...wrong}},now),/different/);
assert.throws(()=>qualifiedHistory(daily,{...snapshot,quotes:Array(5001).fill(exact)},now),/5,000/);
for(const delta of [{close:.00000044},{volume:22}]) {
  const conflict={meta,quotes:[exact,{...exact,date:new Date('2024-01-06T01:00:00Z'),...delta}]};
  assert.throws(()=>qualifiedHistory(daily,conflict,now),/conflicting/);
  assert.throws(()=>qualifiedBars({...daily,fields:'ohlcv'},conflict,now),/conflicting/);
}
assert.throws(()=>qualifiedBars({...daily,fields:'ohlc'},{meta,quotes:[{...exact,low:.003}]},now),/No qualified/);
assert.throws(()=>qualifiedHistory(daily,snapshot,now,Date.parse('2024-01-05T20:59:59Z')),/No qualified/);
assert.equal(qualifiedHistory(daily,snapshot,now,Date.parse('2024-01-05T21:00:00Z')).points.length,1);
assert.throws(()=>qualifiedBars({...request,fields:'close'},{quotes:[exact]},now,Date.parse('2024-01-11T23:59:59Z')),/No qualified/);
const end=qualifiedHistory({...daily,to:'2024-02-01'},{meta,quotes:[{...exact,date:new Date('2024-02-01T01:00:00Z')}]},now);
assert.equal(end.exchangeTimezone,'America/New_York');
assert.equal(end.points.length,1);
// Eight years of open, high, low and close arrive whole in one answer, beside the sources and not instead of them; the fourth such
// read passes its own bound and says what to do.
const years=(days:number)=>({meta:{currency:'USD'},quotes:Array.from({length:days},(_,i)=>({date:new Date(Date.parse('2016-01-04')+i*86400000),open:200.11+i%90,high:210.22+i%90,low:190.33+i%90,close:205.44+i%90,volume:1}))});
const barsIndex=new FeedResearchSourceIndex(':memory:');let barsProblem:unknown,receipts:any[]=[];
const barsService=new ResearchService({engines:[{...engine,run:async input=>{try{
  assert.ok(input.tools.some(tool=>tool.name==='market_bars'));
  const result=await input.callTool('market_bars',{symbol:'TSLA',from:'2016-01-01',to:'2026-12-01'}) as any;
  assert.equal(result.bars.rows.split('\n').length,3900);assert.equal(result.bars.rows.split('\n').at(-1).split(',').length,5);assert.ok(result.citationId);
  assert.ok((await input.callTool('market_history',request) as any).history,'the text budget is untouched');
  for(const symbol of ['AAPL','MSFT','NVDA'])receipts.push(await input.callTool('market_bars',{symbol,from:'2016-01-01',to:'2026-12-01'}));
  return `Measured [${result.citationId}]`;}catch(error){barsProblem=error;throw error;}}}],feedSources:barsIndex,marketHistory:async value=>qualifiedHistory(value,raw,now),marketBars:async value=>qualifiedBars(value,years(3900),Date.parse('2026-12-26')),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'fixture',invoke:async()=>{throw Error('No private sources');}});
try{const events:ResearchEvent[]=[];await barsService.runFeed({engine:'codex',model:'fixture',surface:'intel',selectedIds:[],question:'Back-test TSLA since 2016',requestKey:crypto.randomUUID()},event=>events.push(event),new AbortController().signal);assert.ifError(barsProblem);
  assert.ok(receipts[0].bars);assert.match(JSON.stringify(receipts[2]),/as much price history as it may/);
  assert.ok(events.some(event=>event.type==='trace'&&event.trace.tool==='market_bars'&&event.trace.itemCount===3900));}finally{await barsService.dispose();barsIndex.close();}
console.log('Long price tables: whole, in exchange days, with their own bound.');

const wrongIndex=new FeedResearchSourceIndex(':memory:');
const refusals:unknown[]=[];
const inconsistent=new ResearchService({
  engines:[{...engine,run:async input=>{
    refusals.push(await input.callTool('market_history',daily));
    refusals.push(await input.callTool('market_bars',fullDay));
    return 'No complete readings were available.';
  }}],feedSources:wrongIndex,
  marketHistory:async()=>({...dayRead,symbol:'AAPL'}),
  marketBars:async()=>({...table,rows:table.rows+'x'}),
  scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'fixture',invoke:async()=>{throw Error('No private sources');}
});
try {
  const events:ResearchEvent[]=[];
  await inconsistent.runFeed({engine:'codex',model:'fixture',surface:'intel',selectedIds:[],question:'TSLA January 2024?',requestKey:crypto.randomUUID()},e=>events.push(e),new AbortController().signal);
  assert.equal(refusals.length,2);
  for(const refusal of refusals) {
    assert.match(JSON.stringify(refusal),/inconsistent/);
    assert.doesNotMatch(JSON.stringify(refusal),/citationId/);
  }
  assert.ok(!events.some(e=>e.type==='view'&&e.view.marketHistory));
  assert.doesNotMatch(JSON.stringify(events),/market-bars:|market-history:/);
} finally {await inconsistent.dispose();wrongIndex.close();}
