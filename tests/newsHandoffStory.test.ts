import assert from 'node:assert/strict';
import express from 'express';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {storyContextLines,NEWS_HANDOFF_STORY_LIMIT} from '../src/shared/newsHandoff';
import {INTEL_DRAFT_TEXT_LIMIT,intelSearchSendPlan,reportStudioSendPlan} from '../src/features/global-feed/ui/newsSendPlans';

// Research benchmark gap 5 (7 Dec 2026): the story cluster travels when reporting is sent. A Feed coverage cluster is
// admitted as one stored story; Send returns that story with its other current reports. SYNTHETIC records only.
const root=await mkdtemp(path.join(os.tmpdir(),'ge-news-handoff-story-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{WorldMemoryReadService},{registerNewsHandoffRoute}]=await Promise.all([
 import('../src/platform/memory/server/intelRuntimeStore'),import('../src/platform/memory/server/worldMemoryReadService'),
 import('../src/features/global-feed/server/canonical/newsHandoff'),
]);
const store=new IntelRuntimeStore(':memory:'),reads=new WorldMemoryReadService(store),app=express();app.use(express.json());
registerNewsHandoffRoute(app,(_req,_res,next)=>next(),store,reads);
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));const port=(server.address() as any).port;
const admit=(slug:string,title:string,publisher:string,day:string,storyKey:string|null,decision:'approve'|'reject'='approve')=>{
 const admitted=store.ingestCanonicalNewsObservation({provider:'Qualification',producerId:'story',url:`https://example.test/${slug}`,title,summary:'Synthetic report.',content:`Synthetic report ${slug}. `.repeat(20),publisher,publishedAt:`${day}T12:00:00Z`,observedAt:`${day}T12:05:00Z`,storyKey,metadata:{rawSourceLabel:publisher}});
 store.reviewCanonicalNewsProjection(admitted.projection.id,{decision,reason:'Synthetic test.'});
 if(decision==='approve')store.promoteCanonicalNewsProjection(admitted.projection.id,{reason:'Synthetic test.'});
 return admitted;
};
const send=async(records:Array<{article:{id:string};revision:{id:string}}>)=>{
 const response=await fetch(`http://127.0.0.1:${port}/api/news/canonical/handoff`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:1,origin:'global-feed',records:records.map(record=>({articleId:record.article.id,revisionId:record.revision.id}))})});
 const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body.items as any[];
};
try{
 const first=admit('closure','Harbor authority closes the north channel','Synthetic Wire','2026-12-01','cluster-harbor-closure');
 const second=admit('closure-2','North channel closed after harbor inspection','Second Desk','2026-12-02','cluster-harbor-closure');
 const third=admit('closure-3','Shipping reroutes as north channel stays shut','Third Ledger','2026-12-03','cluster-harbor-closure');
 const rejected=admit('closure-4','Unverified claim about the north channel','Rumour Page','2026-12-04','cluster-harbor-closure','reject');
 const alone=admit('market','Grain prices steady at the port','Synthetic Wire','2026-12-01',null);
 assert.equal(store.resolveCanonicalFeedReferences([{id:rejected.article.id,url:''}])[0].status!=='available',true,'the fixture holds a report that must not be listed');

 // One article: its story, and the other current reports, newest first; a rejected report is never listed.
 const [item]=await send([first]);
 assert.ok(item.story,'the story travels with the article');
 assert.equal(item.story.label.length>0,true);
 assert.equal(item.story.reportCount,4,'every report the story record holds');
 assert.deepEqual(item.story.reports.map((report:any)=>report.title),['Shipping reroutes as north channel stays shut','North channel closed after harbor inspection']);
 assert.deepEqual(item.story.reports.map((report:any)=>report.publisher),['Third Ledger','Second Desk']);
 assert.ok(item.story.reports.every((report:any)=>report.revisionId&&report.url.startsWith('https://example.test/')));
 assert.equal(item.story.reports.some((report:any)=>report.title.startsWith('Unverified')),false);

 // Two selected reports of one story: neither is listed again as an other report; the story is written once.
 const pair=await send([first,second]);
 assert.equal(pair[0].story.storyId,pair[1].story.storyId);
 assert.deepEqual(pair[0].story.reports.map((report:any)=>report.title),['Shipping reroutes as north channel stays shut']);
 const lines=storyContextLines(pair);
 assert.equal(lines[0],'Same stories (stored story records; other reports not selected, as retained, not reviewed here):');
 assert.match(lines[1],/^Story “.+”: 4 reports recorded; 2 selected, 2 not selected\.$/);
 assert.equal(lines.filter(line=>line.startsWith('Story ')).length,1,'one story, written once');
 assert.match(lines[2],/^- Third Ledger, 2026-12-03: Shipping reroutes as north channel stays shut \(https:\/\/example\.test\/closure-3; revision news_revision_\w+\)$/);
 assert.equal(lines[3],'- 1 more not listed here.','the rejected report is counted by the story record but not listed');

 // A report alone in its story adds nothing to the draft.
 const [single]=await send([alone]);
 assert.deepEqual(storyContextLines([single]),[]);

 // Report Studio keeps links and revisions; Intel lists names only and stays within its draft limit.
 const report=reportStudioSendPlan([item]).context;
 assert.ok(report.includes('- Second Desk, 2026-12-02: North channel closed after harbor inspection (https://example.test/closure-2; revision '));
 const intel=intelSearchSendPlan([item]).context.text;
 assert.ok(intel.includes('- Second Desk, 2026-12-02: North channel closed after harbor inspection'));
 assert.ok(!intel.includes('https://example.test/closure-2'),'Intel finds reports by search, so no links are copied');
 const story={...item.story,reportCount:60,reports:Array.from({length:NEWS_HANDOFF_STORY_LIMIT},(_,index)=>({...item.story.reports[0],articleId:'x'+index,title:'A long synthetic headline about the north channel closure and the shipping reroute that followed it, '.repeat(3)+index}))};
 const many=Array.from({length:12},(_,index)=>({...item,story,reference:{...item.reference,articleId:'a'+index},article:{...item.article,title:'Synthetic selected report '+index}}));
 const long=intelSearchSendPlan(many).context.text;
 assert.ok(long.length<=INTEL_DRAFT_TEXT_LIMIT,`within the draft limit (${long.length})`);
 assert.match(long,/Other reports of the same story are not listed here, to keep this draft short; search the Feed for the story\.$/);
 assert.ok(long.includes('Synthetic selected report 11'),'every selected article is still listed');
 console.log('News handoff stories: the stored story and its other current reports travel with Send; rejected reports stay out; drafts list each story once within their limits.');
}finally{server.close();store.close();await rm(root,{recursive:true,force:true});}
