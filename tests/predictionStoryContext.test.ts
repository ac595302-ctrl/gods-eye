import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A Coverage Lens story starts a full prediction (owner, 24 Nov): the story's articles are resolved
// from canonical News, the people Memory links to them are offered as subjects (most-reported first),
// and choosing one brings the linked articles into that subject's frozen evidence pack. No model call.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-story-context-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {storyContext}=await import('../src/features/predictions/server/storyContext');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
let counter=0;
const publish=(title:string,actors=true)=>{
 const url=`https://example.com/story-context/${++counter}`;
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-story-context',url,title,summary:title,content:title,publisher:`Wire ${counter}`,publishedAt:`2026-11-2${counter}T10:00:00Z`,topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic story qualification.'});
 const promoted=store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Real source admission path.'});
 const actor=actors?store.projectCanonicalNewsActors(observed.projection.id):null;
 return {url,title,actor,sourceId:promoted.item.projection.worldMemorySourceId as string};
};
try{
 const first=publish('President Donald J. Trump announces a port policy review');
 const second=publish('President Trump schedules the port policy decision for December');
 const third=publish('Shipping rates rise ahead of the port review',false);
 const personId=first.actor!.links![0].objectId;
 const story={storyTitle:'Port policy review',articles:[first,second,third].map(item=>({link:item.url,title:item.title}))};

 const context=storyContext(store,story);
 assert.equal(context.articles.length,3,'every story article is resolved from canonical News');
 assert.deepEqual(context.articles.map(item=>item.link),[third.url,second.url,first.url],'newest first, as read from Memory');
 const person=context.subjects.find(item=>item.id===personId);
 assert.ok(person,'the person Memory links to the articles is offered');
 assert.equal(person!.type,'person');
 assert.equal(person!.articles.length,2,'and says how many of the story articles mention them');
 assert.equal(context.subjects[0].id,personId,'the most-reported subject comes first');
 assert.ok(context.subjects.every(item=>item.type!=='topic'),'topics are not prediction subjects');
 assert.equal(context.unlinkedArticles,1,'an article with no linked subject is counted, not hidden');
 assert.equal(context.outlook,null,'no saved outlook for this article set yet');

 // Choosing that subject brings the story's linked articles into its pack.
 await new Promise(resolve=>setTimeout(resolve,1100));
 const pack=store.freezeEvidencePack({subjectIds:[personId],cutoff:new Date().toISOString(),question:'Will the port policy decision be announced by 31 December?'}).pack;
 const members=new Set(pack.members.map(member=>member.sourceId));
 assert.ok(members.has(first.sourceId)&&members.has(second.sourceId),'the linked story articles are pack members of the suggested subject');

 // An article that is not in Memory is named and left out; it is never guessed, and a model call still refuses it.
 const partly=storyContext(store,{...story,articles:[...story.articles,{link:'https://example.com/not-saved',title:'Unknown'}]});
 assert.deepEqual(partly.unsaved,['https://example.com/not-saved']);
 assert.equal(partly.articles.length,context.articles.length);
 assert.equal(storyContext(store,{...story,articles:[{link:'https://example.com/not-saved',title:'Unknown'}]}).articles.length,0);
 const {canonicalLightOutlookInput}=await import('../src/features/predictions/server/lightOutlook');
 assert.throws(()=>canonicalLightOutlookInput(store,{...story,articles:[...story.articles,{link:'https://example.com/not-saved',title:'Unknown'}]}),/not saved in Unified Memory/);
 console.log('Story context: canonical articles, linked subjects ranked by coverage, and the same bindings feed the evidence pack');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
