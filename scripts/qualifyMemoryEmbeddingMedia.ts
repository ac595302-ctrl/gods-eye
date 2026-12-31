import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
import {createEmbeddingGemma2Provider} from '../src/platform/memory/server/embedding/embeddingProvider';
import {decodeAudioWindows,decodeVideoWindows} from '../src/platform/memory/server/embedding/mediaDecode';
const [out,cache]=process.argv.slice(2).map(value=>path.resolve(value||''));
if(!process.argv[3])throw Error('Pass a NEW owned output directory and complete pinned model cache.');
await fs.mkdir(out,{recursive:false,mode:0o700});
const provider=createEmbeddingGemma2Provider({cacheDir:cache,allowDownload:false});
const execute=promisify(execFile);
async function family(){
 const {stdout}=await execute('ps',['-axo','pid=,ppid=,rss=,comm=']);
 const rows=stdout.trim().split('\n').map(line=>{const match=line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)!;return {pid:Number(match[1]),parent:Number(match[2]),rssKiB:Number(match[3]),command:match[4]};}).filter(row=>path.basename(row.command)!=='ps');
 const ids=new Set([process.pid]);let prior=-1;while(prior!==ids.size){prior=ids.size;for(const row of rows)if(ids.has(row.parent))ids.add(row.pid);}
 return rows.filter(row=>ids.has(row.pid));
}
const png=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=red:s=128x128','-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']).stdout;
const mp3=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=2','-f','mp3','pipe:1']).stdout;
const video=path.join(out,'red-square.mp4');
assert.equal(spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=red:s=128x128:d=2','-c:v','libx264','-pix_fmt','yuv420p',video]).status,0);
await fs.writeFile(path.join(out,'red-square.png'),png);await fs.writeFile(path.join(out,'tone.mp3'),mp3);
const [audio]=await decodeAudioWindows(mp3),[clip]=await decodeVideoWindows(await fs.readFile(video));
const inputs=[{modality:'text' as const,role:'query' as const,text:'red square on the screen'},{modality:'image' as const,image:png,mimeType:'image/png'},{modality:'audio' as const,samples:audio.samples},{modality:'video' as const,frames:clip.frames,durationSeconds:2}];
const receipt:any={contract:provider.contract,mode:'complete cached model; download permission off',baseline:await family(),samples:[],requests:[],limits:['RSS sums include shared pages; this is not physical memory or whole-app RAM.','Synthetic two-second media establishes executable modality paths, not semantic relevance quality.','Node CPU process test; native app UI and device-wide performance are separate gates.']};
let sampling=false,previous=performance.now();
const timer=setInterval(()=>{const now=performance.now(),lagMs=Math.max(0,now-previous-200);previous=now;if(!sampling){sampling=true;void family().then(rows=>receipt.samples.push({rows,lagMs})).finally(()=>{sampling=false;});}},200);
try {
 for(const input of inputs){
  for(const phase of ['first','warm']){
   const start=performance.now(),[vector]=await provider.embed([input]);
   assert.equal(vector.length,768);assert.ok(Math.abs(Math.hypot(...vector)-1)<1e-5);
   const request={modality:input.modality,phase,milliseconds:performance.now()-start};receipt.requests.push(request);console.log(JSON.stringify(request));
  }
 }
 // Check the idle policy separately from explicit shutdown. Measure from the
 // last media response, and use the provider's live process state.
 const idleStarted=performance.now();
 const runningAfterMedia=await provider.availability();
 assert.equal(runningAfterMedia.processActive,true,'the media worker must be running before the idle check');
 let status=runningAfterMedia;
 while(status.processActive&&performance.now()-idleStarted<12_000){
  await new Promise(resolve=>setTimeout(resolve,200));
  status=await provider.availability();
 }
 assert.equal(status.processActive,false,'cached media worker must release itself during the idle window');
 receipt.mediaWorkerIdleMs=performance.now()-idleStarted;
 console.log(JSON.stringify({mediaWorkerIdleMs:receipt.mediaWorkerIdleMs}));
 await provider.dispose?.();clearInterval(timer);
 while(sampling)await new Promise(resolve=>setTimeout(resolve,10));
 receipt.afterOff=await family();
 const baselineIds=new Set(receipt.baseline.map((row:any)=>row.pid));
 assert.ok(receipt.afterOff.every((row:any)=>baselineIds.has(row.pid)),'off must remove the model subprocess; baseline tsx/esbuild helpers may remain');
 receipt.maxFamilyRssKiB=Math.max(...receipt.samples.map((sample:any)=>sample.rows.reduce((sum:number,row:any)=>sum+row.rssKiB,0)));
 receipt.maxParentEventLoopLagMs=Math.max(...receipt.samples.map((sample:any)=>sample.lagMs));
 console.log(JSON.stringify({maxFamilyRssKiB:receipt.maxFamilyRssKiB,afterOff:receipt.afterOff,maxParentEventLoopLagMs:receipt.maxParentEventLoopLagMs}));
}finally{clearInterval(timer);await provider.dispose?.();await fs.writeFile(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');}
