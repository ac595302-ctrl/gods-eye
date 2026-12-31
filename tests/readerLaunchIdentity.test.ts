import assert from 'node:assert/strict';
import {readerLaunchMode,readerLaunchKey,checkedReaderLaunch,readerCitationLaunch,sameReaderAddress} from '../src/features/article-reader/runtime/readerLaunchIdentity';
import {publicReaderExcerpt,canonicalArticleLaunch} from '../src/features/article-reader/runtime/readerArticleLaunch';
import {readOnlyReader,retainedReaderView} from '../src/features/article-reader/runtime/readOnlyReader';
import {mergeResearchCitation} from '../src/shared/researchCitationUpdates';
import {priorPublicEvidence} from '../src/features/ask-ai/server/research/priorEvidence';
import {readingKey} from '../src/platform/readingList';
import type {ResolvedNewsReference} from '../src/shared/newsHandoff';
import type {ResearchCitation} from '../src/shared/externalResearch';
import type {MemoryRecord} from '../src/platform/memory/server/recordDetail';
import {projectWorldMemoryNodes} from '../src/features/neural-map/runtime/canonicalGraphProjection';
import {neuralSourceArticle} from '../src/features/neural-map/runtime/neuralSourceArticle';
import {readerOwnerBinding} from '../src/features/article-reader/runtime/readerLaunchIdentity';

const articleId='news_article_123456789012345678901234',revisionId='revision-1',url='https://example.test/article?edition=1';
const reference={articleId,revisionId};
const data={title:'Article',link:url,canonicalArticleId:articleId,canonicalRevisionId:revisionId};
const item={reference,objectId:'wmobj_123456789012345678901234',article:{...data,id:articleId,url,source:'Fixture',pubDate:'2026-01-01',contentSnippet:'Authorized preview',image:''}} as ResolvedNewsReference;
assert.equal(readerLaunchMode({title:'New public item',link:url}).kind,'public');
assert.ok(publicReaderExcerpt({title:'New public item',link:url},url));
assert.ok(!publicReaderExcerpt({title:'New public item',link:url},url.replace('=1','=2')));
assert.ok(!publicReaderExcerpt({sourceType:'email',link:url}));
assert.ok(!publicReaderExcerpt({policyEnvelope:{},link:url}));
assert.ok(!publicReaderExcerpt({worldMemorySourceId:'wm_news_example',link:url}));
assert.ok(!publicReaderExcerpt({id:articleId,link:url}));
assert.ok(!publicReaderExcerpt({newsReference:reference,link:url}));
assert.ok(!publicReaderExcerpt({savedReaderRecord:{id:'x'},link:url}));
assert.ok(!publicReaderExcerpt({canonicalRevisionId:revisionId,link:url}));
assert.equal(readerLaunchMode({...data,newsReference:{articleId,revisionId:'revision-2'}}).kind,'invalid');
assert.equal(readerLaunchMode({...data,url:url.replace('=1','=2')}).kind,'invalid');
assert.ok(!sameReaderAddress(url,url.replace('=1','=2')));
assert.ok(sameReaderAddress(url,url+'&utm_source=sample'));
assert.notEqual(readerLaunchKey(data),readerLaunchKey({...data,canonicalRevisionId:'revision-2'}));
assert.notEqual(readingKey(data),readingKey({...data,canonicalRevisionId:'revision-2'}));
assert.equal(readingKey(data),readingKey({newsReference:reference}));
const checked=checkedReaderLaunch({...data,contentSnippet:'Stale body',preParsed:true,article:{content:'Old private body'},returnTo:{title:'Feed'}},item)!;
assert.ok(checked);assert.equal(checked.contentSnippet,'Authorized preview');assert.ok(!('preParsed' in checked));assert.ok(!('article' in checked));
assert.equal(checkedReaderLaunch({...data,link:url.replace('=1','=2')},item),null,'wrong query cannot bind a record');
assert.equal(checkedReaderLaunch({...data,canonicalObjectId:'another-object'},item),null);
assert.equal(checkedReaderLaunch(data,{...item,article:{...item.article,canonicalRevisionId:'different'}}),null);
let requests=0;
assert.equal(await canonicalArticleLaunch(data,undefined,{resolve:async()=>[{...item,reference:{articleId,revisionId:'different'}}] as any,request:async()=>{requests++;throw Error('unexpected handoff');}} as any),null);
assert.equal(requests,0);
const citation:ResearchCitation={id:'C1',provider:'news',remoteId:articleId,title:'Article',url,newsReference:reference};
const exact=readerCitationLaunch(citation)!;
assert.deepEqual(exact.newsReference,reference);
assert.equal(readerLaunchMode(exact).kind,'exact');
const legacy=readerCitationLaunch({...citation,newsReference:undefined})!;
assert.equal(readerLaunchMode(legacy).kind,'unbound');
assert.ok(!publicReaderExcerpt(legacy));
assert.equal(readerCitationLaunch({...citation,provider:'gmail'}),null);
const another={...citation,newsReference:{articleId,revisionId:'revision-2'},image:'https://example.test/photo.png'};
assert.deepEqual(mergeResearchCitation([citation],another),[citation]);
assert.equal(priorPublicEvidence([citation,another]).sources.length,0,'same citation label with different editions cannot be inherited as one source');
let fetched:string[]=[];
const mode=readerLaunchMode(legacy);
assert.equal(mode.kind,'unbound');
if(mode.kind!=='unbound')throw Error('fixture');
const deps={
 fetch:async(input:RequestInfo|URL)=>{fetched.push(String(input));return new Response(JSON.stringify({items:[{articleId,status:'available',revisionId}]}),{status:200});},
 resolve:async()=>[item],bundle:async()=>{throw Error('must not read publisher for retained current preview');},
} as any;
const shown=await readOnlyReader(mode,new AbortController().signal,deps);
assert.equal(shown.paragraphs[0],'Authorized preview');
assert.match(shown.label,/original citation edition was not recorded/);
assert.equal(fetched.length,1);
const withdrawn={...deps,fetch:async()=>new Response(JSON.stringify({items:[{articleId,status:'withdrawn'}]}),{status:200})};
await assert.rejects(readOnlyReader(mode,new AbortController().signal,withdrawn),/unavailable|edition/);
const wrongUrl={...deps,resolve:async()=>[{...item,article:{...item.article,link:url.replace('=1','=2'),url:url.replace('=1','=2')}}]};
await assert.rejects(readOnlyReader(mode,new AbortController().signal,wrongUrl),/unavailable|edition/);
const memoryMode={kind:'retained' as const,locator:{recordId:item.objectId!,sourceId:'wm_source',sourceHash:'a'.repeat(16)},url};
const policy={version:1,approvedBy:'server_policy_v1',approvedAt:'2026-01-01',sensitivity:'public',retention:'indefinite',allowedApplications:['global-feed'],exportPolicy:'restricted',modelProcessing:'allowed'};
const source={id:'wm_source',title:'Article',sourceApp:'global-feed',sensitivity:'public',quarantineStatus:'clear',contentHash:'a'.repeat(16),metadata:{sourceUrl:url,policyEnvelope:policy,canonicalArticleId:articleId,canonicalRevisionId:revisionId}};
const memory={object:{id:item.objectId,sensitivity:'public',quarantineStatus:'clear',reviewStatus:'unreviewed',revision:1,metadata:{canonicalArticleId:articleId,canonicalRevisionId:revisionId}},selectedSource:source.id,selectedSourceRecord:source,sources:[{source}],chunks:[{sourceId:source.id,text:'Exact retained source passage'}],sourceHasMore:false} as unknown as MemoryRecord;
assert.equal(retainedReaderView(memory,memoryMode).paragraphs[0],'Exact retained source passage');
{
 const launch=(sourceId:string,revision:unknown)=>neuralSourceArticle(projectWorldMemoryNodes([{
  id:item.objectId!,nodeKey:'object:'+item.objectId,kind:'evidence',label:'Retained article',weight:1,sourceId,
  metadata:{canonicalObjectId:item.objectId,graphRevision:revision,sourceUrl:url,objectType:'document'},
 }])[0].entity);
 const article=launch(source.id,1),fromMap=readerLaunchMode(article);
 assert.equal(fromMap.kind,'retained');
 if(fromMap.kind!=='retained')throw Error('Neural Map lost the retained source locator');
 assert.deepEqual(fromMap.locator,{recordId:item.objectId,sourceId:source.id,recordRevision:1});
 assert.equal(readerOwnerBinding(article,url),undefined,'a retained selection does not grant model access');
 const read=await readOnlyReader(fromMap,new AbortController().signal,{...deps,
  fetch:async(input:RequestInfo|URL)=>{
   assert.equal(String(input),'/api/world-memory/records/'+item.objectId+'?sourceId='+source.id);
   return new Response(JSON.stringify(memory));
  },
  resolve:async()=>{throw Error('a retained record must not resolve by URL or news title');},
 });
 assert.equal(read.paragraphs[0],'Exact retained source passage');
 assert.throws(()=>retainedReaderView({...memory,object:{...memory.object,revision:2}},fromMap),/unavailable/);
 assert.throws(()=>retainedReaderView({...memory,selectedSource:'other',selectedSourceRecord:{...memory.selectedSourceRecord!,id:'other'}},fromMap),/unavailable/);
 const aggregate=readerLaunchMode(launch('canonical-unified-memory',0));
 assert.deepEqual(aggregate,{kind:'retained',url,locator:{recordId:item.objectId,recordRevision:0}});
 assert.equal(readerLaunchMode(launch(source.id,'stale')).kind,'invalid');
}
assert.throws(()=>retainedReaderView({...memory,selectedSourceRecord:{...source,sensitivity:'restricted'}} as any,memoryMode),/unavailable/);
assert.throws(()=>retainedReaderView({...memory,selectedSourceRecord:{...source,contentHash:'different'}} as any,memoryMode),/unavailable/);
assert.throws(()=>retainedReaderView({...memory,selectedSourceRecord:{...source,metadata:{...source.metadata,sourceUrl:url.replace('=1','=2')}}} as any,memoryMode),/unavailable/);
console.log('Reader launch identity, public fallback, current retained preview, denied/private reads and citation edition checks.');
