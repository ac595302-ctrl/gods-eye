import assert from 'node:assert/strict';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import {qualifiedHistory} from '../src/features/stock-desk/server/history/researchHistory';
import type {ResearchEngine,ResearchEvent} from '../src/shared/externalResearch';
const index=new FeedResearchSourceIndex(':memory:'),ids=['q1','q2','q3'];
index.register(ids.map((id,i)=>({id,title:'Supplied results '+id,source:'Fictional qualification',link:'https://example.com/'+id,pubDate:['2024-04-23','2024-07-23','2024-10-23'][i],contentSnippet:'Supplied excerpt; publisher body unavailable.'})));
let reads=0,engineError:unknown;
index.read=async source=>{reads++;return {text:source.summary,coverage:'feed_excerpt_only_publisher_unavailable'};};
const history=qualifiedHistory({symbol:'TSLA',from:'2024-01-01',to:'2025-01-01',interval:'1wk'},{meta:{currency:'USD'},quotes:Array.from({length:53},(_,i)=>({date:new Date(Date.UTC(2024,0,1)+i*7*86400000),close:200+i,volume:1000+i}))});
const engine:ResearchEngine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:async input=>{
  try{
    assert.match(input.prompt,/Selected stories already have host publisher-read receipts/);
    assert.match(input.prompt,/unless the current user requests another refresh/);
    assert.match(input.prompt,/feed_excerpt_only_publisher_unavailable/);
    assert.match(input.prompt,/do not claim to have read it/);
    const result=await input.callTool('market_history',{symbol:'TSLA',from:'2024-01-01',to:'2025-01-01',interval:'1wk'}) as any;
    assert.equal(result.history.points.length,53);assert.ok(result.history.citationId);
    return 'Supplied excerpt dates [C1], [C2], [C3]; complete synthetic closes ['+result.history.citationId+'].';
  }catch(error){engineError=error;throw error;}
}};
const service=new ResearchService({engines:[engine],feedSources:index,marketHistory:async()=>history,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'synthetic-stock-receipts',invoke:async()=>{throw Error('No private actions');}});
try{
  const events:ResearchEvent[]=[];
  await service.runFeed({surface:'feed',deskContext:{desk:'stock',symbol:'TSLA',watchlist:[]},selectedIds:ids,engine:'codex',model:'fixture',question:'Compare the supplied event dates and synthetic price observations',requestKey:crypto.randomUUID()},event=>events.push(event),new AbortController().signal);
  assert.ifError(engineError);assert.equal(reads,3,'One publisher attempt per selected source; mocked model reuses the initial receipts');
  assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));
  const view=events.filter(event=>event.type==='view').at(-1);
  assert.equal(view?.type==='view'&&view.view.marketHistory?.points.length,53);
}finally{await service.dispose();index.close();}
console.log('Stock prompt reuses coverage-labelled selected receipts; all 53 qualified observations and source IDs survive.');
