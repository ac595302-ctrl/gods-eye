import assert from 'node:assert/strict';
import {sourceExcerpt} from '../src/features/ask-ai/server/research/sourceExcerpt';
import {RESEARCH_LIMITS} from '../src/features/ask-ai/server/research/researchLimits';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import type {ResearchEngine,ResearchEvent} from '../src/shared/externalResearch';
const summary='Candidate context. '.repeat(160),publisher='Inspected publisher reporting. '.repeat(260);
const preview=sourceExcerpt(summary,RESEARCH_LIMITS.sourceBytes,true);assert.ok(preview.bytes<=240);assert.ok(preview.truncated);
let remaining=RESEARCH_LIMITS.sourceBytes-12*preview.bytes;
let reads=0;for(let i=0;i<3;i++){const result=sourceExcerpt(publisher,remaining,false);assert.ok(result.bytes>=128);remaining-=result.bytes;reads++;}assert.equal(reads,3);assert.ok(remaining>=0,'12 discovery previews leave room for three substantial publisher excerpts without increasing the global budget');
const unicode=sourceExcerpt('地理🌍'.repeat(100),17,false);assert.ok(unicode.bytes<=17);assert.ok(!unicode.text.includes('\uFFFD'));assert.ok(unicode.truncated);
assert.equal(sourceExcerpt('Original.',200,false).text,'Original.');assert.equal(sourceExcerpt('Original.',0,false).bytes,0);
// Exercise the real gateway: discovery deduplication must not discard source
// identity, downgrade a read, or starve three page excerpts under the same cap.
const sources=Array.from({length:12},(_,i)=>({id:'budget-'+i,title:'Budget test '+i,publisher:'Fixture',date:'2026-10-10',url:'https://example.com/'+i,summary}));
const index=new FeedResearchSourceIndex(':memory:');
index.search=async()=>sources;
index.read=async source=>({text:source.id==='budget-3'?'A short original.':publisher,coverage:'publisher_page_excerpt'});
let failure:unknown;
const engine:ResearchEngine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:async input=>{
  try{
    const first=await input.callTool('feed_search',{query:'budget'}) as any;
    assert.equal(first.sources.length,12);assert.ok(first.sources.every((s:any)=>s.excerptTruncated&&Buffer.byteLength(s.excerpt)<=240));
    const afterDiscovery=first.hostBudget.remainingSourceBytes;
    const repeated=await input.callTool('feed_search',{query:'budget'}) as any;
    assert.equal(repeated.hostBudget.remainingSourceBytes,afterDiscovery);assert.ok(repeated.sources.every((s:any)=>s.alreadyRetrieved&&s.excerpt===''));
    let readBytes=0;
    for(let i=0;i<3;i++){
      const read=await input.callTool('feed_read',{id:'budget-'+i}) as any;
      assert.equal(read.source.coverage,'publisher_page_excerpt');assert.ok(read.source.excerpt.length>6000);readBytes+=Buffer.byteLength(read.source.excerpt);
      assert.equal(read.hostBudget.remainingSourceBytes,afterDiscovery-readBytes);
    }
    const short=await input.callTool('feed_read',{id:'budget-3'}) as any;
    assert.equal(short.source.excerpt,'A short original.','short source text is not rejected as unqualified');
    const final=await input.callTool('feed_search',{query:'budget'}) as any;
    assert.equal(final.hostBudget.remainingSourceBytes,short.hostBudget.remainingSourceBytes,'repeated candidates are free, but new publisher bytes are counted');
    return 'Inspected reports [C1] [C2] [C3] [C4].';
  }catch(error){failure=error;throw error;}
}};
const service=new ResearchService({engines:[engine],feedSources:index,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'fixture',invoke:async()=>{throw Error('No private sources');}});
try{
  const events:ResearchEvent[]=[];
  await service.runFeed({surface:'intel',engine:'codex',model:'fixture',selectedIds:[],question:'Inspect budget fixtures',requestKey:crypto.randomUUID()},event=>events.push(event),new AbortController().signal);
  assert.ifError(failure);assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));
  assert.equal(events.filter(event=>event.type==='citation').length,12,'duplicates preserve the original citation identity');
}finally{await service.dispose();index.close();}
const imageIndex=new FeedResearchSourceIndex(':memory:');
const imageSources=sources.slice(0,3).map((source,i)=>({...source,...(i<2?{image:'https://images.example.com/original.jpg'}:{})}));
imageIndex.search=async()=>imageSources;
imageIndex.read=async source=>({text:'A genuinely short original source.',coverage:'publisher_page_excerpt',image:source.id==='budget-0'?'https://images.example.com/original.jpg':'https://images.example.com/new.jpg',imageDescription:'A publisher-described photograph.'});
let imageFailure:unknown;
const imageEngine={...engine,run:async(input:Parameters<ResearchEngine['run']>[0])=>{
  try{
    const discovery=await input.callTool('feed_search',{query:'images'}) as any;
    const same=await input.callTool('feed_read',{id:'budget-0'}) as any;
    assert.equal(same.source.imageDescription,'A publisher-described photograph.');assert.equal(same.source.imageDescriptionProvenance,'publisher_alt_or_caption');
    assert.equal(discovery.hostBudget.remainingSourceBytes-same.hostBudget.remainingSourceBytes,Buffer.byteLength(same.source.excerpt)+Buffer.byteLength(same.source.imageDescription),'caption evidence shares the unchanged source budget');
    const mismatch=await input.callTool('feed_read',{id:'budget-1'}) as any;
    assert.equal(mismatch.source.imageDescription,null,'a different newly extracted image cannot describe the retained indexed image');
    assert.equal(mismatch.source.imageDescriptionProvenance,'unavailable');
    const enriched=await input.callTool('feed_read',{id:'budget-2'}) as any;
    assert.equal(enriched.source.image,'https://images.example.com/new.jpg');assert.equal(enriched.source.imageDescription,'A publisher-described photograph.');
    return 'Inspected image metadata [C1] [C2] [C3].';
  }catch(error){imageFailure=error;throw error;}
}};
const imageService=new ResearchService({engines:[imageEngine],feedSources:imageIndex,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'fixture',invoke:async()=>{throw Error('No private sources');}});
try{
  const events:ResearchEvent[]=[];await imageService.runFeed({surface:'intel',engine:'codex',model:'fixture',selectedIds:[],question:'Inspect source image metadata',requestKey:crypto.randomUUID()},event=>events.push(event),new AbortController().signal);
  assert.ifError(imageFailure);assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));
}finally{await imageService.dispose();imageIndex.close();}
console.log('Discovery previews reserve source budget for inspected reporting; remaining-budget clipping preserves UTF-8 and explicit truncation.');
