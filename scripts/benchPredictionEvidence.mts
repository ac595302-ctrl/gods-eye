// Measures the host-side data paths of the first Predictions workflow on a
// synthetic, isolated store: News admission with actor review for one person,
// exact-ID entity evidence reads, and as-of pack freeze/read, cold and warm.
// No model, network or operator data. Usage:
//   node --import tsx scripts/benchPredictionEvidence.mts [articles=200] [repeats=7]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {performance} from 'node:perf_hooks';

const articles=Math.max(10,Number(process.argv[2]||200)),repeats=Math.max(3,Number(process.argv[3]||7));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-bench-predictions-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const dbPath=path.join(root,'workspace.sqlite');
const timed=<T,>(work:()=>T):[T,number]=>{const start=performance.now();const value=work();return [value,performance.now()-start];};
const stats=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b),pick=(q:number)=>sorted[Math.min(sorted.length-1,Math.floor(q*sorted.length))];return {n:values.length,p50:+pick(0.5).toFixed(1),p90:+pick(0.9).toFixed(1),max:+sorted.at(-1)!.toFixed(1)};};
let store=new IntelRuntimeStore(dbPath);
const report:Record<string,unknown>={articles,repeats,node:process.version,platform:`${os.platform()} ${os.arch()}`,cpus:os.cpus()[0]?.model,totalMemGiB:+(os.totalmem()/2**30).toFixed(1)};
try{
 let personId='';const admit:number[]=[];
 // Over 500 receipts a pack needs a declared window; it starts before the last 400 articles.
 let knownSince:string|undefined;
 for(let index=0;index<articles;index++){
  if(articles>500&&index===articles-400){await new Promise(resolve=>setTimeout(resolve,5));knownSince=new Date().toISOString();await new Promise(resolve=>setTimeout(resolve,5));}
  const [, ms]=timed(()=>{
   const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-bench',url:`https://example.com/bench/${index}`,title:`President Donald J. Trump port policy update ${index}`,summary:`Synthetic update ${index} on the port policy review.`,content:`Synthetic update ${index}.`,publisher:'Synthetic Bench Wire',topic:'WORLD'});
   store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic benchmark.'});
   store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Synthetic benchmark.'});
   const actor=store.projectCanonicalNewsActors(observed.projection.id);
   personId||=actor.links?.[0]?.objectId||'';
  });
  admit.push(ms);
 }
 if(!personId)throw Error('No person was bound; the benchmark fixture is invalid.');
 report.admitPerArticleMs=stats(admit);
 const evidence:number[]=[];for(let i=0;i<repeats;i++)evidence.push(timed(()=>store.readWorldMemoryEntityEvidence([personId]))[1]);
 report.entityEvidenceWarmMs=stats(evidence);
 const cutoff=new Date(Date.now()+500).toISOString();await new Promise(resolve=>setTimeout(resolve,600));
 const [first,freezeCold]=timed(()=>store.freezeEvidencePack({subjectIds:[personId],cutoff,question:'Benchmark question?',knownSince}));
 report.knownSince=knownSince??null;report.packWindow=first.pack.window??null;report.packMembers=first.pack.members.length;report.freezeFirstMs=+freezeCold.toFixed(1);
 const freezes:number[]=[];for(let i=0;i<repeats;i++)freezes.push(timed(()=>store.freezeEvidencePack({subjectIds:[personId],cutoff,question:'Benchmark question?',knownSince}))[1]);
 report.freezeRepeatMs=stats(freezes);
 store.close();store=new IntelRuntimeStore(dbPath);
 const [cold,readCold]=timed(()=>store.readEvidencePack(first.pack.packId));
 if(cold?.status!=='available')throw Error('Pack unavailable after restart.');
 report.readAfterRestartMs=+readCold.toFixed(1);
 const reads:number[]=[];for(let i=0;i<repeats;i++)reads.push(timed(()=>store.readEvidencePack(first.pack.packId))[1]);
 report.readWarmMs=stats(reads);
 report.rssMiB=+(process.memoryUsage().rss/2**20).toFixed(0);
 report.dbMiB=+(fs.statSync(dbPath).size/2**20).toFixed(1);
 console.log(JSON.stringify(report,null,1));
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
