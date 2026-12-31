import assert from 'node:assert/strict';
import {placeNeuralLabels,spreadCaptionCandidates,type LabelAnchor} from '../src/features/neural-map/ui/neuralLabelPlacement';
import {CAPTION_CANDIDATES,neuralCaptionNodeIds} from '../src/features/neural-map/ui/neuralCaptionNodeIds';
import {neuralSearchFrame} from '../src/features/neural-map/ui/neuralSearchFrame';
const anchors:LabelAnchor[]=Array.from({length:95},(_,i)=>({id:String(i),x:65+(i%10)*116,y:55+Math.floor(i/10)*76,radius:9,width:105,height:27}));
const excluded=[{x:450,y:640,width:310,height:150}];
const placed=placeNeuralLabels(anchors,1200,800,excluded);
assert.ok(placed.length>65,'most names in a readable 95-record map remain visible');
for(let i=0;i<placed.length;i++){
 const a=placed[i];assert.ok(a.x>=8&&a.y>=8&&a.x+a.width<=1192&&a.y+a.height<=792,'every visible name is inside the viewport');
 for(const b of [...placed.slice(i+1),...excluded])assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,'no visible name intersects another name or control');
}
const previous=new Map(placed.map(p=>[p.id,p.slot]));
const shifted=placeNeuralLabels(anchors.map(a=>({...a,x:a.x+1,y:a.y+1})),1200,800,excluded,previous);
for(const p of shifted)if(previous.has(p.id))assert.equal(p.slot,previous.get(p.id),'a one-pixel camera move keeps each available side');
for(const width of [720,390]){const narrow=placeNeuralLabels(anchors,width,500,excluded,previous);for(const a of narrow)assert.ok(a.x>=8&&a.x+a.width<=width-8&&a.y>=8&&a.y+a.height<=492);}
assert.equal(placeNeuralLabels([...anchors,...anchors.map(a=>({...a,id:'x'+a.id}))],1200,800).length<=140,true);
const nodes=Array.from({length:95},(_,i)=>({id:String(i),entity:{type:'document'}}));
assert.equal(neuralCaptionNodeIds(nodes,[]).length,95,'small maps may label every record');
// A large map ranks its records for names (the label layer names at most 140 of them, those in view); the ranking is bounded.
assert.equal(neuralCaptionNodeIds([...nodes,...nodes.map(n=>({...n,id:'x'+n.id}))],[]).length,190);
assert.equal(neuralCaptionNodeIds(Array.from({length:CAPTION_CANDIDATES+500},(_,i)=>({id:'n'+i})),[]).length,CAPTION_CANDIDATES,'large maps stay bounded');
// Owner, 12 Dec 2026 (second reference picture): a name sits centred under its own token when there is room, else beside
// it on the side away from the middle of the named records, the other side, or above; only the chosen record's card
// takes a corner.
for(const p of placed){const a=anchors.find(x=>x.id===p.id)!;assert.ok(p.slot<=3,'a plain name never takes a corner');
 if(p.slot===0)assert.ok(p.x>a.x&&Math.abs(p.y+p.height/2-a.y)<1,'right of its token, centred on it');
 if(p.slot===1)assert.ok(p.x+p.width<a.x&&Math.abs(p.y+p.height/2-a.y)<1,'left of its token, centred on it');
 if(p.slot===2)assert.ok(p.y>a.y&&Math.abs(p.x+p.width/2-a.x)<1,'under its token, centred on it');}
const lone=placeNeuralLabels([{id:'west',x:200,y:400,radius:9,width:105,height:27},{id:'east',x:1000,y:400,radius:9,width:105,height:27}],1200,800);
assert.deepEqual(lone.map(p=>[p.id,p.slot]),[['west',2],['east',2]],'a name with room goes under its token');
const low=placeNeuralLabels([{id:'west',x:200,y:760,radius:9,width:105,height:27},{id:'east',x:1000,y:760,radius:9,width:105,height:27}],1200,800);
assert.deepEqual(low.map(p=>[p.id,p.slot]),[['west',1],['east',0]],'with no room under, each name goes outward, away from the middle');
const corner=[{id:'chosen',x:600,y:770,radius:9,width:190,height:60,anyside:true},{id:'plain',x:300,y:770,radius:9,width:105,height:27}];
const edge=placeNeuralLabels(corner,1200,800);
assert.ok(edge.some(p=>p.id==='chosen'&&p.slot!==2),'the chosen card moves to a free side when there is no room under it');
assert.ok(edge.some(p=>p.id==='plain'&&p.slot<=1),'a name with no room under its token sits beside it');
// A subject's name may cross source tokens (on a plate); a source's never crosses a token; the chosen record's may cross any.
const ring=(id:string,minor:boolean)=>[{id,x:600,y:400,radius:12,width:90,height:20,minor},
 ...Array.from({length:12},(_,i)=>({id:id+'s'+i,x:600+Math.cos(i*Math.PI/6)*34,y:400+Math.sin(i*Math.PI/6)*34,radius:8,width:300,height:60,minor:true}))];
const hub=placeNeuralLabels(ring('hub',false),1200,800);
assert.ok(hub.some(p=>p.id==='hub'&&p.over),'a subject in a dense centre keeps its name, marked as drawn over source tokens');
assert.ok(placed.every(p=>!p.over||!anchors.find(a=>a.id===p.id)?.minor),'a source name is never drawn over other tokens');
assert.ok(placeNeuralLabels(ring('hub',false).map((a,i)=>i===0?{...a,anyside:true}:a),1200,800).some(p=>p.id==='hub'),'the chosen record is still named');
assert.ok(!placeNeuralLabels(ring('src',true),1200,800).some(p=>p.id==='src'),'a source name never covers another dot');
const ringed=[{id:'hub',x:600,y:400,radius:12,width:90,height:20},
 ...Array.from({length:12},(_,i)=>({id:'t'+i,x:600+Math.cos(i*Math.PI/6)*34,y:400+Math.sin(i*Math.PI/6)*34,radius:8,width:300,height:60}))];
assert.ok(!placeNeuralLabels(ringed,1200,800).some(p=>p.id==='hub'),'a name never covers a subject token');
// The chosen record keeps its name under a control row with a subject dot below it (Build open, short stage).
const squeezed=[{id:'chosen',x:631,y:89,radius:14,width:52,height:25,anyside:true},{id:'topic',x:616,y:123,radius:12,width:60,height:20},{id:'west',x:560,y:95,radius:12,width:60,height:20}];
const row=[{x:17,y:53,width:1212,height:30}];
assert.ok(placeNeuralLabels(squeezed,1300,454,row).some(p=>p.id==='chosen'),'the chosen record is named when a control row and a dot crowd it');
assert.ok(!placeNeuralLabels(squeezed.map(a=>({...a,anyside:false})),1300,454,row).some(p=>p.id==='chosen'),'a plain name in the same place is hidden');
const points=[{x:-400,y:-220,z:0},{x:400,y:220,z:50}];
const plain=neuralSearchFrame(points,1200,800)!,frame=neuralSearchFrame(points,1200,800,160)!;
assert.ok(frame.position.z>plain.position.z,'explicit label-aware fit adds screen clearance');
for(const p of points){const depth=frame.position.z-p.z,t=Math.tan(25*Math.PI/180);const x=600+(p.x-frame.target.x)/depth/t*400,y=400-(p.y-frame.target.y)/depth/t*400;assert.ok(x>=160&&x<=1040&&y>=48&&y<=752,'anchors leave room for names after explicit fit');}
// Fit keeps the map below the rows drawn over the top of the stage (legend and arrangement buttons, 120 px here).
const under=neuralSearchFrame(points,1200,800,160,120)!;
const ys=points.map(p=>{const depth=under.position.z-p.z,t=Math.tan(25*Math.PI/180);return 400-(p.y-under.target.y)/depth/t*400;});
assert.ok(ys.every(y=>y>=120+40&&y<=760),'fitted records sit below the top rows, with room for a name');
assert.ok(Math.abs((Math.min(...ys)+Math.max(...ys))/2-460)<25,'the map is centred in the stage below the top rows');
assert.deepEqual(neuralSearchFrame(points,1200,800,160,0),frame,'no top rows, the same frame as before');
console.log('neuralLabelPlacement ok',placed.length,'visible labels');
const shortPoints=[{x:-130,y:-100,z:0},{x:130,y:100,z:0}];
const shortFrame=neuralSearchFrame(shortPoints,1000,320,160)!;
const projectedHeight=200/(shortFrame.position.z*Math.tan(25*Math.PI/180))*160;
assert.ok(projectedHeight>=140,'labels do not shrink a short map to a tiny cluster below Build');
assert.ok(projectedHeight<=224,'short map still reserves caption height at top and bottom');

// 12 Dec 2026: a name with no room for its kind line shows the name alone (one line) before it is hidden. Here the
// two-line name under the node would touch the record below it; the one-line name fits.
const crowded=(compactHeight?:number):LabelAnchor[]=>[
 {id:'a',x:400,y:400,radius:16,width:100,height:32,compactHeight},
 {id:'east',x:480,y:400,radius:10,width:60,height:17},{id:'west',x:320,y:400,radius:10,width:60,height:17},
 {id:'above',x:400,y:365,radius:10,width:60,height:17},{id:'below',x:400,y:460,radius:10,width:60,height:17}];
const twoLines=placeNeuralLabels(crowded(),1000,800).find(p=>p.id==='a');
assert.equal(twoLines,undefined,'without a one-line form, the crowded record is not named');
const oneLine=placeNeuralLabels(crowded(17),1000,800).find(p=>p.id==='a');
assert.ok(oneLine&&oneLine.compact&&oneLine.slot===2&&oneLine.height===17&&!oneLine.over,'named on one line, under its node, no plate');
const roomy=placeNeuralLabels([{id:'a',x:400,y:400,radius:16,width:100,height:32,compactHeight:17}],1000,800)[0];
assert.ok(roomy&&!roomy.compact&&roomy.height===32,'with room, the name keeps its kind line');
// The whole-map view of a large map: hubs ranked first sit in a crowded middle of small dots (18 Dec 2026). Each hub is
// named; a dot its name covers is ranked after it and is left unnamed; no shown name covers a named record's token.
const middle:LabelAnchor[]=[{id:'hub1',x:500,y:300,radius:7,width:70,height:27},{id:'hub2',x:560,y:330,radius:7,width:80,height:27}];
for(let i=0;i<60;i++)middle.push({id:'dot'+i,x:440+(i%10)*18,y:270+Math.floor(i/10)*16,radius:5,width:90,height:27});
const crowd=placeNeuralLabels(middle,1200,700,[],new Map(),undefined,{coverSmallDots:true});
// A construct's names (no option) never hide one another: every hub keeps the old rule.
assert.ok(placeNeuralLabels(middle,1200,700).every(p=>!p.over),'without the option no name is placed over a dot');
assert.ok(crowd.some(p=>p.id==='hub1')&&crowd.some(p=>p.id==='hub2'),'the hubs in a crowded middle are named');
const named=new Set(crowd.map(p=>p.id));
for(const p of crowd)for(const a of middle)if(a.id!==p.id&&named.has(a.id)){const r=Math.max(5,a.radius-2);
 assert.ok(p.x+p.width+1<=a.x-r||a.x+r+1<=p.x||p.y+p.height+1<=a.y-r||a.y+r+1<=p.y,`the name of ${p.id} does not cover the named token of ${a.id}`);}
assert.ok(crowd.find(p=>p.id==='hub1')!.over,'a name over dots is drawn on its plate');
// Large tokens (a zoomed-in view, pictures) still block: the same layout with large tokens names no hub over them.
const big=placeNeuralLabels(middle.map(a=>({...a,radius:a.id.startsWith('hub')?7:16})),1200,700,[],new Map(),undefined,{coverSmallDots:true});
for(const p of big)for(const a of middle)if(a.id!==p.id&&a.id.startsWith('dot')){const r=Math.max(5,(a.radius===5?16:a.radius)-2);
 assert.ok(p.x+p.width+1<=a.x-r||a.x+r+1<=p.x||p.y+p.height+1<=a.y-r||a.y+r+1<=p.y,`no name covers the large token of ${a.id}`);}
console.log('neuralLabelPlacement one-line form ok; crowded hubs named over small dots only');

// Normal map captions can take one nearby corner when the usual sides fail.
const crossed:LabelAnchor[]=[{id:'target',x:400,y:300,radius:12,width:80,height:20},
 {id:'east',x:447,y:300,radius:10,width:70,height:16},{id:'west',x:353,y:300,radius:10,width:70,height:16},
 {id:'north',x:400,y:273,radius:10,width:70,height:16},{id:'south',x:400,y:327,radius:10,width:70,height:16}];
const cornered=placeNeuralLabels(crossed,800,600,[],new Map(),undefined,{nearbyCorners:true});
assert.ok(cornered.some(p=>p.id==='target'&&p.slot>=4&&p.slot<=7));
assert.ok(!placeNeuralLabels(crossed,800,600).some(p=>p.id==='target'),'construct/default corner behavior stays the same');
const hot=Array.from({length:9},(_,i)=>({id:'hot'+i,x:5+i,y:5}));
const visible=spreadCaptionCandidates([...hot,{id:'north',x:300,y:5},{id:'south',x:300,y:200}],3,'hot8');
assert.deepEqual([...visible],['hot8','hot0','north'],'selected record survives and visible areas take turns');
assert.ok(spreadCaptionCandidates([...hot,{id:'north',x:300,y:5},{id:'south',x:300,y:200}],3).has('south'),'a dense hub cannot consume every visible caption');
