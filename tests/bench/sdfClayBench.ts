/** Sampling time of clay with sculpt strokes (node-fit brief, 27 Nov 2026): one sdf part of 1,000 blobs and 50
 * strokes built at 100,000 nodes through the real scene builder, cold (first build) and warm (a second part object).
 * Run: node --import tsx tests/bench/sdfClayBench.ts. Not part of the unit suite (it measures; it does not judge). */
import {buildSceneFromSpec} from '../../src/components/nodeEngine/buildSceneFromSpec';
import {seededRandom} from '../../src/components/nodeEngine/nodeScene';
import {checkSdfTree} from '../../src/shared/sdfTree';
import {nodeSceneSpecSchema} from '../../src/shared/nodeSceneSpec';

const random=seededRandom(2026),blobs:number[][]=[];
// A head-sized block-in: a lumpy egg of 1,000 balls, some stretched.
for(let i=0;i<1000;i++){const y=1-(i+.5)/1000*2,c=Math.sqrt(1-y*y),a=i*2.399963,s=.95+.1*random(),r=.07+.05*random();
 blobs.push(i%4?[Math.cos(a)*c*.8*s,y*1.05*s,Math.sin(a)*c*.9*s,r]:[Math.cos(a)*c*.8*s,y*1.05*s,Math.sin(a)*c*.9*s,r,r*1.6,r]);}
const brushes=['grab','draw','inflate','crease','flatten','draw','crease','grab','inflate','draw'],strokes:unknown[]=[];
for(let i=0;i<50;i++){
 const brush=i===0?'smooth':brushes[i%brushes.length],y=1-(i+.5)/50*2,c=Math.sqrt(1-y*y),a=i*2.399963,at=[Math.cos(a)*c*.8,y*1.05,Math.sin(a)*c*.9],r=i===0?1.2:.08+.12*random();
 strokes.push({brush,at,r,strength:brush==='smooth'?.6:brush==='flatten'?.8:(random()<.5?-1:1)*r*.3,...(brush==='grab'||brush==='flatten'?{dir:at}:{}),...(brush==='crease'?{to:at.map(v=>v+.15*(random()-.5))}:{})});
}
// Stroke 0 smooths the whole head (radius 1.2): each query then reads the clay five times. The second tree keeps the
// other 49 strokes only, the usual case of local strokes.
for(const [name,list] of [['50 strokes, one smoothing the whole part',strokes],['49 local strokes',strokes.slice(1)]] as const){
const sdf={op:'sculpt',strokes:list,of:[{op:'blobs',blend:.04,blobs}]},check=checkSdfTree(sdf);
if(!check.ok)throw Error(check.problems.join('; '));
const spec=(id:string)=>nodeSceneSpecSchema.parse({version:1,title:'Clay bench',summary:'Bench.',space:'object',basis:{kind:'illustration',note:'Bench.'},groups:[{id:'clay',label:'Clay'}],
 parts:[{id,label:'Clay head',group:'clay',shape:'sdf',size:[1.8,2.2,2],at:[0,0,0],count:100000,details:[],sdf:JSON.parse(JSON.stringify(sdf))}],points:[],links:[],arrangements:[{id:'built',label:'As built',description:'As built.',axes:[{label:'Shape'}],layout:'as-built'}]});
console.log(`${name}: ${blobs.length} blobs, ${list.length} strokes, cost ${check.cost} evaluations per point (limit 480)`);
for(const run of ['first','second']){
 const started=performance.now(),scene=buildSceneFromSpec(spec(`clay-${run}`)),ms=performance.now()-started;
 console.log(`  ${run} build: ${scene.cloud!.part.length.toLocaleString()} nodes in ${(ms/1000).toFixed(2)} s`);
}
}
