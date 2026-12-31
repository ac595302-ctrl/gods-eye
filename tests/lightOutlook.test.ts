import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {PredictionModel} from '../src/features/predictions/contracts/prediction';

// Light outlook in a Coverage Lens story: one model call over the story's loaded articles, cited to
// those articles, retained as a "Light outlook" model claim, reused for the same article set, and
// kept out of the prediction list and the track record.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-light-outlook-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const outlook=await import('../src/features/predictions/server/lightOutlook');
const reads=await import('../src/features/predictions/server/predictionReads');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const signal=new AbortController().signal;
let calls=0;
const answers:string[]=[];
const model:PredictionModel={id:'scripted',locality:'cloud',async call(step,prompt){calls++;assert.equal(step,'outlook');assert.match(prompt,/^\[A1\] /m);return answers.shift()!;}};
const story={storyTitle:'Port policy review',articles:[
 {link:'https://example.test/a',title:'Port review announced',publisher:'Wire A',publishedAt:'2026-11-08T10:00:00Z',snippet:'A review was announced.'},
 {link:'https://example.test/b',title:'Decision due in December',publisher:'Wire B',publishedAt:'2026-11-09T10:00:00Z',snippet:'Officials expect a decision in December.'},
 {link:'https://example.test/b',title:'Decision due in December',publisher:'Wire B',publishedAt:'2026-11-09T10:00:00Z'}]};

// The key ignores order and duplicates; newest article is A1.
const admitted=story.articles.slice(0,2).map(article=>{
 const value=store.ingestCanonicalNewsObservation({provider:'fixture',producerId:'outlook-fixture',url:article.link,title:article.title,summary:article.snippet,publisher:article.publisher,publishedAt:article.publishedAt,topic:'WORLD'});
 store.reviewCanonicalNewsProjection(value.projection.id,{decision:'approve'});store.promoteCanonicalNewsProjection(value.projection.id);return value;
});
const canonical=outlook.canonicalLightOutlookInput(store,story),keyed=outlook.outlookArticles(canonical);
assert.equal(keyed.supplied,2);assert.equal(keyed.articles[0].link,'https://example.test/b');
assert.equal(outlook.outlookArticles(outlook.canonicalLightOutlookInput(store,{...story,articles:[...story.articles].reverse()})).key,keyed.key);

// A reason without an article citation, or citing an unknown article, is refused; nothing is saved.
answers.push(JSON.stringify({outlook:[{development:'A decision',likelihood:'likely',why:'Officials said so.',citations:['A1']}]}));
await assert.rejects(outlook.runLightOutlook(store,model,story,{signal}),/without citing an article/);
answers.push(JSON.stringify({outlook:[{development:'A decision',likelihood:'likely',why:'Officials said so [A7].',citations:['A7']}]}));
await assert.rejects(outlook.runLightOutlook(store,model,story,{signal}),/A7, which is not one of the story's articles/);
assert.equal(outlook.findLightOutlook(store,keyed.key),null);

// A valid outlook is retained; the same article set is then read back without a model call.
answers.push(JSON.stringify({outlook:[{development:'The decision is announced',likelihood:'possible',by:'2026-12-15',why:'Officials expect a December decision [A1].',citations:['A1'],watch:'An official statement'}],caveat:'Two short reports.'}));
const first=await outlook.runLightOutlook(store,model,story,{signal,now:new Date('2026-11-09T12:00:00Z')});
assert.equal(first.cached,false);assert.equal(first.outlook.outlook[0].likelihood,'possible');assert.equal(first.outlook.usedArticles,2);
const before=calls;
const again=await outlook.runLightOutlook(store,model,{...story,articles:[...story.articles].reverse()},{signal});
assert.equal(again.cached,true);assert.equal(calls,before,'no model call for a saved outlook');
assert.equal(outlook.findLightOutlook(store,keyed.key)?.createdAt,'2026-11-09T12:00:00.000Z');
// A new article changes the key: the saved outlook no longer applies.
assert.equal(outlook.findLightOutlook(store,outlook.outlookArticles({...story,articles:[...story.articles,{link:'https://example.test/c',title:'New report'}]}).key),null);

// Same title/link, changed body: the current Memory revision changes the cache key.
const changed=store.ingestCanonicalNewsObservation({provider:'fixture',producerId:'outlook-fixture',url:story.articles[1].link,title:story.articles[1].title,summary:'The decision was postponed until March.',publisher:'Wire B',publishedAt:'2026-11-09T10:00:00Z',topic:'WORLD'});
store.reviewCanonicalNewsProjection(changed.projection.id,{decision:'approve'});store.promoteCanonicalNewsProjection(changed.projection.id);
const changedInput=outlook.canonicalLightOutlookInput(store,story);
assert.notEqual(outlook.outlookArticles(changedInput).key,keyed.key,'updated evidence never reuses an old outlook');
assert.equal(changedInput.articles.find(article=>article.link.endsWith('/b'))?.snippet,'The decision was postponed until March.','client snippets cannot replace Memory evidence');
const priorCalls=calls;
const sourceId=changed.projection.worldMemorySourceId||store.getCanonicalNewsProjectionDetail(changed.projection.id)!.item.projection.worldMemorySourceId!;
const db=(store as any).db;
db.prepare("UPDATE intel_world_memory_sources SET sensitivity='private' WHERE id=?").run(sourceId);
await assert.rejects(outlook.runLightOutlook(store,model,story,{signal}),/unavailable|not saved/);
assert.equal(calls,priorCalls,'a source that becomes private is refused before inference');
db.prepare("UPDATE intel_world_memory_sources SET sensitivity='public' WHERE id=?").run(sourceId);
const revoking:PredictionModel={id:'race',locality:'cloud',async call(){store.deleteWorldMemorySource(sourceId,{reason:'Fixture revocation'});return JSON.stringify({outlook:[{development:'A decision',likelihood:'possible',why:'A report [A1].',citations:['A1']}]});}};
await assert.rejects(outlook.runLightOutlook(store,revoking,story,{signal}),/unavailable|not saved/);
assert.equal(outlook.findLightOutlook(store,outlook.outlookArticles(changedInput).key),null,'no result is saved after source withdrawal during a model call');

// It is a model claim in Memory, not a prediction: not listed, not scored.
assert.equal(reads.listPredictions(store).length,0);
assert.equal(reads.trackRecord(store).predictions,0);
const objects=store.listWorldMemoryObjects({query:'Light outlook',limit:10,includeTotal:false,policyProfile:'operator-catalog'} as any).objects as any[];
assert.ok(objects.some(object=>object.displayLabel==='Light outlook: Port policy review'&&object.kind==='claim'&&object.subtype==='light_outlook'),'retained as a claim and findable in Unified Memory');
assert.ok(objects.find(object=>object.subtype==='light_outlook')?.metadata.parentRecords?.length,'the saved outlook inherits its canonical article parents');
store.close();fs.rmSync(root,{recursive:true,force:true});
console.log('Light outlook: cited to story articles, refused when uncited, reused for the same articles, a Memory claim outside the track record');
