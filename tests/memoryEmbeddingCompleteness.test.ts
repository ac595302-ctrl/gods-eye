import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import Database from 'better-sqlite3';
import {EmbeddingIndexStore} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {EmbeddingIndexer} from '../src/platform/memory/server/embedding/embeddingIndexer';
import {createFixtureEmbeddingProvider,type EmbeddingProvider} from '../src/platform/memory/server/embedding/embeddingProvider';
import {sha256} from '../src/platform/memory/server/embedding/embeddingSpace';
import type {CanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';

// Owner requirement: chunk/window budgets bound each run's work; they must never
// leave the rest of a long source permanently out of the index, and vectors must
// not outlive their source's eligibility.
const fixture=createFixtureEmbeddingProvider(256);
const embedded:string[]=[];
const provider:EmbeddingProvider={contract:fixture.contract,availability:()=>fixture.availability(),embed:async(inputs,signal)=>{for(const input of inputs)embedded.push(input.modality);return fixture.embed(inputs,signal);}};

// 150 canonical passages, served in pages of 10 like the record-detail reader.
const PASSAGES=150;
const passage=(index:number)=>index===140?'Rare mooring telemetry anomaly near the eastern breakwater.':'Routine harbor log entry number '+index+'.';
const sources=new Map<string,{title:string;objectIds:string[];originalId?:string}>([['src-long',{title:'Harbor log',objectIds:['obj-long']}]]);
const originals=new Map<string,{name:string;mimeType:string;bytes:Uint8Array}>();
const eligible=new Set(['src-long']);
const revision=(id:string)=>sha256(id+'|r1');
const port:CanonicalMemoryPort={
 eligibleSources:(limit,after='')=>[...sources].filter(([id])=>id>after&&eligible.has(id)).sort(([a],[b])=>a.localeCompare(b)).slice(0,limit)
  .map(([sourceId,row])=>({sourceId,title:row.title,objectIds:row.objectIds,revision:revision(sourceId),...(row.originalId?{originalId:row.originalId}:{})})),
 sourceText:(sourceId,_objectId,range={from:0,max:64})=>{
  const chunks=[];let next=range.from;
  while(chunks.length<range.max&&next<PASSAGES){chunks.push({chunkId:sourceId+':c'+next,chunkIndex:next,text:passage(next)});next++;}
  return {chunks,next,hasMore:next<PASSAGES};
 },
 original:id=>originals.get(id)||null,
 activeSourceIds:ids=>new Set(ids.filter(id=>eligible.has(id))),
 sourceVersions:ids=>new Map(ids.filter(id=>eligible.has(id)).map(id=>[id,revision(id)])),
};
const db=new Database(':memory:');
const store=new EmbeddingIndexStore(db,provider.contract);
const indexer=new EmbeddingIndexer(store,provider,port);
indexer.setEnabled(true);
const vectors=(sourceId:string)=>(db.prepare("SELECT COUNT(*) n FROM memory_embedding_items WHERE source_id=? AND status='indexed'").get(sourceId) as {n:number}).n;
const query={modality:'text' as const,role:'query' as const,text:'Rare mooring telemetry anomaly near the eastern breakwater.'};

const first=await indexer.run(10);
assert.equal(first.partial,1,'a long source checkpoints instead of failing');
assert.equal(first.failed,0);
assert.equal(vectors('src-long'),64,'one bounded budget per run');
assert.equal(store.sourceState('src-long')?.status,'partial');
assert.ok(!(await indexer.search(query,{limit:3})).some(hit=>hit.matches.some(match=>match.locator.chunkIndex===140)),'passage 140 is not indexed yet');
await indexer.run(10);
const third=await indexer.run(10);
assert.equal(third.partial,0);
assert.equal(store.sourceState('src-long')?.status,'complete');
assert.equal(vectors('src-long'),PASSAGES,'every passage is indexed across runs, none dropped');
const hit=(await indexer.search(query,{limit:3}))[0];
assert.equal(hit?.objectId,'obj-long');
assert.equal(hit.matches[0].locator.chunkIndex,140,'the late passage is retrievable with its locator');
const before=embedded.length;
assert.equal((await indexer.run(10)).sources,0,'a complete source is not re-read');
assert.equal(embedded.length,before,'no repeated model work');
assert.equal(store.status().coverage.complete,1);

// Withdrawal or a policy revert: read time hides it at once, the next run's sweep
// deletes its vectors and checkpoint (no model needed), and it does not return.
eligible.delete('src-long');
assert.equal((await indexer.search(query,{limit:3})).length,0,'ineligible vectors are never returned');
const swept=await indexer.run(10);
assert.equal(swept.removed,1);
assert.equal(vectors('src-long'),0,'derived vectors do not outlive eligibility');
assert.equal(store.sourceState('src-long'),undefined);
eligible.add('src-long');
assert.equal((await indexer.search(query,{limit:3})).length,0,'restore does not resurrect deleted vectors; it re-indexes');
await indexer.run(10);await indexer.run(10);await indexer.run(10);
assert.equal(vectors('src-long'),PASSAGES);

// Real ffmpeg media: long audio and video are covered to the end across runs.
if(spawnSync('ffmpeg',['-version']).status===0){
 const make=(args:string[])=>{const out=spawnSync('ffmpeg',['-hide_banner','-loglevel','error',...args],{maxBuffer:64*1024*1024});assert.equal(out.status,0,String(out.stderr));return new Uint8Array(out.stdout);};
 // 25 minutes: windows start every 285 s → 6 windows (0…1425 s), budget 4 per run.
 originals.set('audio-1',{name:'interview.flac',mimeType:'audio/flac',bytes:make(['-f','lavfi','-i','sine=frequency=330:duration=1500:sample_rate=8000','-ac','1','-c:a','flac','-f','flac','pipe:1'])});
 // 9 minutes 40 s at 1 fps → 580 frames = 10 windows of 58, budget 8 per run; plus its audio track.
 originals.set('video-1',{name:'walkthrough.mp4',mimeType:'video/mp4',bytes:make(['-f','lavfi','-i','testsrc=size=96x64:rate=1:duration=580','-f','lavfi','-i','sine=frequency=220:duration=580:sample_rate=8000','-c:v','mpeg4','-c:a','aac','-shortest','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'])});
 for(const [id,originalId,title] of [['wm_original:audio-1','audio-1','interview.flac'],['wm_original:video-1','video-1','walkthrough.mp4']] as const){sources.set(id,{title,objectIds:['obj-'+originalId],originalId});eligible.add(id);}
 const windows=(sourceId:string,modality:string)=>(db.prepare("SELECT locator_json FROM memory_embedding_items WHERE source_id=? AND modality=? AND status='indexed'").all(sourceId,modality) as {locator_json:string}[]).map(row=>JSON.parse(row.locator_json)).sort((a,b)=>a.startSeconds-b.startSeconds);
 for(let run=0;run<8;run++){const report=await indexer.run(10);assert.equal(report.failed,0,report.errors.join('; '));if(!report.partial&&!report.sources)break;}
 const audio=windows('wm_original:audio-1','audio');
 assert.equal(audio.length,6,'all six 300 s windows');
 assert.ok(audio.at(-1).endSeconds>1499,'audio is covered to its last second, past the old whole-file decode limit');
 const video=windows('wm_original:video-1','video');
 assert.equal(video.length,10,'all ten video windows, not only the first 464 frames');
 assert.ok(video.at(-1).endSeconds>=579,'video is covered to its end');
 const track=windows('wm_original:video-1','audio');
 assert.equal(track.length,2,"the video's audio track: 0–300 s and 285–580 s");
 assert.ok(track.at(-1).endSeconds>=579,"the video's audio track is covered to its end");
 assert.equal(store.sourceState('wm_original:video-1')?.status,'complete');
}
console.log('Embedding completeness: long text, audio and video indexed in full across bounded resumable runs; ineligible vectors swept; restore re-indexes rather than resurrects.');
