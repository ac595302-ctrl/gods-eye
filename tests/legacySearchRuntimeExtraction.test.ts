import assert from 'node:assert/strict';
import {createLegacySearchRuntime} from '../src/features/intel-search/server/legacyProviders';
import {X_TWEET_FIELDS,X_TWEET_EXPANSIONS,X_USER_FIELDS,X_MEDIA_FIELDS} from '../src/features/external-apps/contracts/xReadFields';
const calls:any[]=[],bridges:any[]=[];let aiBlocked=false;
let registrySession = '';
let registryRequests = 0;
const runtime=createLegacySearchRuntime({
 getEnv:name=>name==='OCT_PUBLIC_REGISTER_CSID' ? registrySession : '',
 safeExternalFetch:async url=>{
   registryRequests++;
   throw Error('No external network allowed: '+url);
 },
 readLimitedText:async response=>response.text(),readLimitedJson:async response=>response.json(),
 getUnifiedNewsFeed:async()=>({articles:[],generatedAt:'fixture',diagnostics:{}} as any),
 searchUnifiedNews:async(_query,topic,_limit,options)=>{calls.push({topic,options});return {articles:[{id:topic,title:'Original',link:'https://publisher.test/article?utm_source='+topic,pubDate:'2026-10-07T00:00:00Z',provider:'rss',score:5}],diagnostics:{}} as any;},
 toLegacyGlobalArticle:article=>article as any,
 activeAIProviderCooldown:()=>aiBlocked?{until:Date.now()+60000,status:401,reason:'fixture'}:null,
 bridgeIntelSearchCooldownToAI:(...args)=>bridges.push(args),
 getXSearchAccessToken:async access=>{assert.equal(access,fakeAccess);return {accessToken:'synthetic',connectedAt:1};},
 xApiJson:async(_token,_path,params,_timeout,access,transport)=>{assert.equal(access,fakeAccess);assert.equal(transport,fakeTransport);assert.equal(params?.get('tweet.fields'),X_TWEET_FIELDS);return {payload:{data:[{id:'123',author_id:'456',text:'Original public post'}]},rateLimit:{}};},
 xIncludes:()=>({users:new Map([['456',{username:'fixture'}]]),tweets:new Map(),media:new Map()}),
 compactTweetText:value=>String(value),headlineFromTweet:value=>value,
 X_TWEET_FIELDS,X_TWEET_EXPANSIONS,X_USER_FIELDS,X_MEDIA_FIELDS,
});
const fakeAccess={} as any,fakeTransport={} as any;
assert.equal(runtime.canonicalSearchUrl('https://publisher.test/a?utm_source=test&keep=1#fragment'),'https://publisher.test/a?keep=1');
assert.equal(runtime.cleanSearchQuery('  exact   original  '),'exact original');
assert.ok(runtime.buildGlobalFeedIntelQueries('site:example.test "Original" OR earnings','advanced').every(value=>!value.includes('site:')&&!value.includes(' OR ')));
assert.equal(runtime.INTEL_SEARCH_PROVIDERS.length,35,'complete original registry retained');
const register=runtime.INTEL_SEARCH_PROVIDERS.find(provider=>provider.id==='oct-public-register')!;
assert.equal(register.keyed,true);
assert.deepEqual(await register.search('Ontario teacher Alice Example','basic',2),[]);
assert.equal(registryRequests,0,'No session or bundle requests without explicit configuration');
registrySession='example';
await assert.rejects(register.search('Ontario teacher Alice Example','basic',2),{message:'Ontario College of Teachers request failed'});
assert.equal(registryRequests,1,'One request to the register, with errors sanitized');
registrySession='';
const signal=new AbortController().signal;
const result=await runtime.searchGlobalFeedAcrossTopics('Claude news','AUTO',12,true,signal);
assert.ok(calls.length>=2,'rapid AUTO still searches inferred technology and world');
assert.ok(calls.every(call=>call.options.signal===signal&&call.options.rapid===true));assert.equal(result.articles.length,1,'canonical URL dedupe unchanged');
const good=await runtime.runIntelSearchProvider({id:'fixture',label:'Fixture',keyed:false,search:async()=>[{title:'Original',url:'https://publisher.test/a',description:'Source',source:'Fixture'}]},'Original','basic',5);
assert.equal(good.outcome.ok,true);assert.equal(good.results[0].providerId,'fixture');
const bad={id:'failed-fixture',label:'Failure',keyed:false,search:async()=>{throw Error('HTTP 429 quota fixture');}};
assert.equal((await runtime.runIntelSearchProvider(bad,'Original','basic',5)).outcome.ok,false);assert.equal(bridges.length,1);
assert.equal((await runtime.runIntelSearchProvider(bad,'Original','basic',5)).outcome.durationMs,0);assert.equal(bridges.length,1,'cooldown reuses one registry owner');
aiBlocked=true;
assert.equal((await runtime.runIntelSearchProvider({id:'openai',label:'AI',keyed:true,search:async()=>{throw Error('Should not run');}},'Original','basic',5)).outcome.durationMs,0);aiBlocked=false;
const x=runtime.INTEL_SEARCH_PROVIDERS.find(provider=>provider.id==='x-native')!;
await assert.rejects(x.search('Original','basic',5),/not initialized/);
runtime.bindNativeXRead(fakeAccess,fakeTransport);assert.equal((await x.search('Original','basic',5))[0].url,'https://x.com/fixture/status/123');
runtime.intelSearchCache.set('fixture',{expiresAt:Date.now()+1000,payload:{original:'retained'}});
assert.deepEqual(runtime.intelSearchCache.get('fixture')?.payload,{original:'retained'});
assert.equal(runtime.INTEL_SEARCH_CACHE_MAX_ENTRIES,250);
console.log('Legacy search extraction preserves registry, normalization, inferred-topic signal/dedupe, ranking, shared cooldowns/cache and original X owner binding without network.');
