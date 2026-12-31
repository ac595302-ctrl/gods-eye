import assert from 'node:assert/strict';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import type {ResearchEngine,ResearchEvent} from '../src/shared/externalResearch';
import {ENGINE_TOOLS} from '../src/features/ask-ai/server/research/engineTools';

// Ask AI in Stock Desk reads SEC filings and statements as filed through market_fundamentals (24 Nov 2026).
// SYNTHETIC registrant "Northwind Semiconductor"; the Stock Desk reader is stubbed, so no network.
const fundamentals={
 filings:{source:'SEC EDGAR submissions (public domain)',registrantName:'NORTHWIND SEMICONDUCTOR',cik:'1045810',items:[{form:'8-K',formLabel:'Current report',filed:'2026-11-17',reportDate:'2026-11-17',items:['Results of operations (earnings release)'],url:'https://www.sec.gov/Archives/edgar/data/1045810/x/nwnd.htm'}]},
 financials:{symbol:'NWND',cik:'1045810',entityName:'NORTHWIND SEMICONDUCTOR',view:'annual' as const,asOf:'2025-06-01',retrievedAt:'2026-11-24T04:00:00.000Z',source:'SEC EDGAR XBRL company facts (public domain)',
  periods:[{key:'p',start:'2024-01-01',end:'2024-12-31',label:'FY Dec ’24',basis:'year' as const}],lines:[{id:'revenue',label:'Revenue',statement:'income' as const,unit:'USD' as const,cells:[{value:1000,accession:'K24',form:'10-K',filed:'2025-02-20'}]}]},
};
const calls:any[]=[];let problem:unknown;
const engine:ResearchEngine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:async input=>{
 try{
  assert.ok(input.tools.some(tool=>tool.name==='market_fundamentals'),'offered in Stock Desk when the owner is configured');
  // The Codex adapter refuses a run whose tools it does not list: every Stock Desk tool must be listed there.
  assert.deepEqual(input.tools.map(tool=>tool.name).filter(name=>!ENGINE_TOOLS.has(name)),[],'both engines accept every Stock Desk tool');
  assert.match(input.prompt,/call market_fundamentals and cite its receipts/);
  const refused=await input.callTool('market_fundamentals',{symbol:'^GSPC'}) as any;
  assert.ok(refused.error&&calls.length===0,'an index symbol is refused before any read; the model sees the error');
  const result=await input.callTool('market_fundamentals',{symbol:'NWND',view:'annual',asOf:'2025-06-01'}) as any;
  assert.deepEqual(calls.at(-1),{symbol:'NWND',view:'annual',asOf:'2025-06-01'});
  assert.ok(result.citationIds.filings&&result.citationIds.financials,'both the filings list and the statements are cited');
  assert.match(result.note,/as filed with the SEC/);
  return `Revenue was $1.0K in FY2024 [${result.citationIds.financials}]; the earnings 8-K [${result.citationIds.filings}].`;
 }catch(error){problem=error;throw error;}
}};
const index=new FeedResearchSourceIndex(':memory:');
const service=new ResearchService({engines:[engine],feedSources:index,marketFundamentals:async(input,signal)=>{signal.throwIfAborted();calls.push(input);return fundamentals as any;},scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'fixture',invoke:async()=>{throw Error('No private sources');}});
try{
 const events:ResearchEvent[]=[];
 await service.runFeed({engine:'codex',model:'fixture',surface:'feed',selectedIds:[],question:'What did NWND report as of mid-2025?',requestKey:crypto.randomUUID(),deskContext:{desk:'stock',symbol:'NWND',watchlist:[]}},event=>events.push(event),new AbortController().signal);
 assert.ifError(problem);
 assert.ok(events.some(event=>event.type==='trace'&&event.trace.tool==='market_fundamentals'&&event.trace.state==='completed'));
 assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));
}finally{await service.dispose();index.close();}
// Without the Stock Desk owner the tool is not offered at all.
let offered=true;const bare=new FeedResearchSourceIndex(':memory:');
const without=new ResearchService({engines:[{...engine,run:async input=>{offered=input.tools.some(tool=>tool.name==='market_fundamentals');return 'ok';}}],feedSources:bare,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'fixture',invoke:async()=>{throw Error('No private sources');}});
// Intel Search offers the market tools too; the adapter must list them.
let intelTools:string[]=[];const intelIndex=new FeedResearchSourceIndex(':memory:');
const intel=new ResearchService({engines:[{...engine,run:async input=>{intelTools=input.tools.map(tool=>tool.name);return 'ok';}}],feedSources:intelIndex,marketFundamentals:async()=>fundamentals as any,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'fixture',invoke:async()=>{throw Error('No private sources');}});
try{await intel.runFeed({engine:'codex',model:'fixture',surface:'intel',selectedIds:[],question:'NWND filings?',requestKey:crypto.randomUUID()},()=>undefined,new AbortController().signal);}finally{await intel.dispose();intelIndex.close();}
assert.ok(intelTools.includes('market_fundamentals'));
assert.deepEqual(intelTools.filter(name=>!ENGINE_TOOLS.has(name)),[],'both engines accept every Intel Search tool');
try{await without.runFeed({engine:'codex',model:'fixture',surface:'feed',selectedIds:[],question:'hello',requestKey:crypto.randomUUID(),deskContext:{desk:'stock',symbol:'NWND',watchlist:[]}},()=>undefined,new AbortController().signal);assert.equal(offered,false);}finally{await without.dispose();bare.close();}
console.log('Ask AI market_fundamentals: offered in Stock Desk with its owner, validates symbols, cites filings and statements, absent without the owner.');
