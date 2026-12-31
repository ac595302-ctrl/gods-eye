import assert from 'node:assert/strict';
import express from 'express';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {namedContextLines} from '../src/shared/newsHandoff';
import {INTEL_DRAFT_TEXT_LIMIT,intelSearchSendPlan,reportStudioSendPlan} from '../src/features/global-feed/ui/newsSendPlans';

// Research benchmark gap 5 (7 Dec 2026): a Feed handoff carries the people, organizations, places and topics that Memory's
// stored relations link each article to, so a research or report draft starts from them. SYNTHETIC records only.
const root=await mkdtemp(path.join(os.tmpdir(),'ge-news-handoff-named-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{WorldMemoryReadService},{registerNewsHandoffRoute},{readHandoffNamed}]=await Promise.all([
 import('../src/platform/memory/server/intelRuntimeStore'),import('../src/platform/memory/server/worldMemoryReadService'),
 import('../src/features/global-feed/server/canonical/newsHandoff'),import('../src/features/global-feed/server/canonical/newsHandoffNamed'),
]);
const store=new IntelRuntimeStore(':memory:'),reads=new WorldMemoryReadService(store),app=express();app.use(express.json());
registerNewsHandoffRoute(app,(_req,_res,next)=>next(),store,reads);
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));const port=(server.address() as any).port;
try{
 const admitted=store.ingestCanonicalNewsObservation({provider:'Qualification',producerId:'named',url:'https://example.test/harbor',title:'Harbor authority closes the north channel',summary:'Synthetic report.',content:'Synthetic report about the harbor. '.repeat(20),publisher:'Synthetic Wire',publishedAt:'2026-12-01T12:00:00Z',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(admitted.projection.id,{decision:'approve',reason:'Synthetic test.'});store.promoteCanonicalNewsProjection(admitted.projection.id,{reason:'Synthetic test.'});
 const articleId=store.resolveCanonicalFeedReferences([{id:admitted.article.id,url:''}])[0] as any;
 assert.equal(articleId.status,'available');assert.ok(articleId.objectId,'the article has its Memory record');
 const article=articleId.objectId as string;
 const object=(input:Record<string,unknown>)=>store.upsertWorldMemoryObject({kind:'entity',...input} as any);
 const relate=(source:string,target:string,relationType:string,extra:Record<string,unknown>={})=>store.upsertWorldMemoryRelation({sourceObjectId:source,targetObjectId:target,relationType,description:'synthetic',...extra} as any);
 const person=object({subtype:'person',displayLabel:'Dana Reyes'}),authority=object({subtype:'organization',displayLabel:'North Harbor Authority'});
 const place=store.upsertWorldMemoryObject({kind:'location',subtype:'city',displayLabel:'Port Arthur'} as any),topic=object({subtype:'topic',displayLabel:'shipping'});
 const secret=object({subtype:'organization',displayLabel:'Private Client Co',sensitivity:'private'}),rejected=object({subtype:'organization',displayLabel:'Wrong Co'});
 const otherArticle=store.upsertWorldMemoryObject({kind:'evidence',subtype:'news_article',displayLabel:'Another article'} as any);
 relate(article,person.id,'mentions');relate(article,authority.id,'mentions');relate(place.id,article,'located_in',{label:'located in'});relate(article,topic.id,'tagged_with');
 relate(article,secret.id,'mentions');relate(article,rejected.id,'mentions',{status:'rejected'});relate(article,otherArticle.id,'linked_to');
 assert.equal(store.getWorldMemoryObject(secret.id)?.sensitivity,'private','the fixture really holds a private record');

 const named=readHandoffNamed(store,[article]).get(article)!;
 assert.deepEqual(named.map(item=>[item.type,item.label,item.link]),[
  ['person','Dana Reyes','mentions'],['organization','North Harbor Authority','mentions'],['place','Port Arthur','located in'],['topic','shipping','tagged with'],
 ],'people, organizations, places and topics in that order; no private record, rejected link or other article');

 // The route returns them with each item; the client never supplies them.
 const response=await fetch(`http://127.0.0.1:${port}/api/news/canonical/handoff`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:1,origin:'global-feed',records:[{articleId:admitted.article.id,revisionId:admitted.revision.id}]})});
 const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));
 assert.deepEqual(body.items[0].named.map((item:any)=>item.label),['Dana Reyes','North Harbor Authority','Port Arthur','shipping']);
 const rejectedInput=await fetch(`http://127.0.0.1:${port}/api/news/canonical/handoff`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:1,origin:'global-feed',records:[{articleId:admitted.article.id,revisionId:admitted.revision.id}],named:[{objectId:'x'}]})});
 assert.equal(rejectedInput.status,400,'a client cannot nominate named records');

 // The drafts carry them as readable lines, grouped by type, each with its recorded link and record.
 const lines=namedContextLines(body.items[0].named);
 assert.equal(lines[0],'Linked in Unified Memory (recorded links, as stored; not reviewed here):');
 assert.equal(lines[1],`People: Dana Reyes (mentions; record ${person.id})`);
 assert.equal(lines[3],`Places: Port Arthur (located in; record ${place.id})`);
 assert.deepEqual(namedContextLines([]),[]);
 const intel=intelSearchSendPlan(body.items);
 assert.equal(intel.title,'1 selected article');
 assert.match(intel.question,/Investigate “Harbor authority closes the north channel”/);
 assert.ok(intel.context.text.includes('Organizations: North Harbor Authority (mentions)'),'Intel lists names; its Memory tools find records by name');
 assert.ok(!intel.context.text.includes('record '+authority.id));
 assert.ok(reportStudioSendPlan(body.items).context.includes(`Organizations: North Harbor Authority (mentions; record ${authority.id})`),'Report Studio keeps the record ids');
 // Intel keeps the first 3,000 characters of a draft: linked records are listed only while the text fits, never cut.
 // Twelve copies of one article would share its story; the story lines are qualified in newsHandoffStory.test.ts.
 const many=Array.from({length:12},(_,index)=>({...body.items[0],story:undefined,reference:{...body.items[0].reference,articleId:'a'+index},article:{...body.items[0].article,title:'Synthetic article '+index}}));
 const long=intelSearchSendPlan(many).context.text;
 assert.ok(long.length<=INTEL_DRAFT_TEXT_LIMIT,`within the draft limit (${long.length})`);
 assert.match(long,/The linked records of \d+ selected articles are not listed here, to keep this draft short; search Unified Memory for them\.$/);
 assert.ok(long.includes('Synthetic article 11'),'every article is still listed');
 assert.ok(!/People: [^\n]*$/.test(long.split('\n\n').at(-2)!)||long.split('\n\n').at(-2)!.endsWith(')'),'no line is cut part way');
 assert.ok(!intel.context.text.includes('Private Client Co')&&!intel.context.text.includes('Wrong Co'));
 assert.ok(reportStudioSendPlan(body.items).context.includes('Topics: shipping (tagged with'));

 // A handoff of an article with no links carries none, and reads stay bounded per article.
 assert.deepEqual(readHandoffNamed(store,[otherArticle.id]).get(otherArticle.id),[]);
 for(let index=0;index<20;index++)relate(article,object({subtype:'person',displayLabel:'Person '+index}).id,'mentions');
 assert.equal(readHandoffNamed(store,[article]).get(article)!.length,12,'at most 12 per article');
 console.log('News handoff named records: people, organizations, places and topics from stored relations travel with each article into the drafts; private, rejected and unrelated records stay out.');
}finally{server.close();store.close();await rm(root,{recursive:true,force:true});}
