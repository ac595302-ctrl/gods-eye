import assert from 'node:assert/strict';
import {sceneCount,sceneNodeAt,validateNodeScene} from '../src/components/nodeEngine/nodeScene';
import {f22Spec,rubberDuckSpec} from '../src/components/nodeEngine/translators/goldenObjects';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {suspensionBridgeSpec,turbofanSpec} from '../src/components/nodeEngine/translators/turbofanSpec';
import {mapRecordsScene,routeRequest} from '../src/components/nodeEngine/translators/routeRequest';
import {readNodeConstruct as keptSpecFromRecord} from '../src/shared/nodeConstruct';
import {tableScene} from '../src/features/neural-map/ui/nodeTableScene';
import {nodeSceneSpecSchema,type NodeSceneSpec} from '../src/shared/nodeSceneSpec';
import {translateNodeScene} from '../src/features/neural-map/server/nodeSceneTranslator';

const base=():NodeSceneSpec=>({version:1,title:'Two firms',summary:'Two firms.',space:'abstract',basis:{kind:'data',note:'From the filings supplied.'},groups:[{id:'g',label:'Firms'}],parts:[],
 points:[{id:'a',label:'Acme',group:'g',at:[0,0,0],details:[],evidenceId:'rec-1'},{id:'b',label:'Bolt',group:'g',at:[3,0,0],details:[],evidenceId:'rec-2'}],links:[['a','b']],arrangements:[{id:'x',label:'Placed',description:'Left to right by filing order.',axes:[{label:'Filing order'}],layout:'as-built'}]});
assert.equal(nodeSceneSpecSchema.safeParse(base()).success,true);

// A claim to rest on data stands only when every point cites evidence actually supplied.
const real=buildSceneFromSpec(base(),{evidenceIds:new Set(['rec-1','rec-2']),model:'test-model'});
assert.deepEqual(validateNodeScene(real),[]);assert.equal(real.basis!.kind,'source');assert.equal(sceneNodeAt(real,0).ref.kind,'record');assert.equal(sceneNodeAt(real,0).ref.id,'rec-1');assert.equal(real.source,'Written by test-model');
const partly=buildSceneFromSpec(base(),{evidenceIds:new Set(['rec-1'])});
assert.equal(partly.basis!.kind,'illustration','one uncited point makes it an illustration');assert.match(partly.basis!.note,/Claimed to be data/);assert.equal(sceneNodeAt(partly,1).ref.kind,'illustration');
assert.equal(buildSceneFromSpec(base()).basis!.kind,'illustration','no evidence, no data claim');
const parted=base();parted.parts=[{id:'p',label:'Block',group:'g',shape:'box',size:[1,1,1],at:[0,0,0],count:5,details:[]}];
assert.equal(buildSceneFromSpec(parted,{evidenceIds:new Set(['rec-1','rec-2'])}).basis!.kind,'illustration','a sampled shape is never a measurement');

// Bad scenes are refused rather than repaired.
const refused=(change:(spec:any)=>void)=>{const spec:any=base();change(spec);return nodeSceneSpecSchema.safeParse(spec).success;};
assert.equal(refused(spec=>{spec.points[0].group='nope';}),false);
assert.equal(refused(spec=>{spec.points[1].id='a';}),false);
assert.equal(refused(spec=>{spec.links=[['a','ghost']];}),false);
assert.equal(refused(spec=>{spec.points=[];spec.links=[];}),false);
// The scene ceiling is ten million (a353febe); requests default to one million.
assert.equal(refused(spec=>{spec.parts=Array.from({length:9},(_,i)=>({id:'p'+i,label:'P',group:'g',shape:'box',size:[1,1,1],at:[0,0,0],count:120000,details:[]}));}),true,'1,080,000 sampled nodes fit under the ten-million ceiling');
assert.equal(refused(spec=>{spec.script='alert(1)';}),false,'unknown fields, such as code, are refused');
assert.equal(refused(spec=>{spec.points[0].at=[Infinity,0,0];}),false);
assert.equal(refused(spec=>{spec.arrangements=[];}),false);
assert.equal(refused(spec=>{spec.points[0].color='red';}),false);
assert.equal(refused(spec=>{spec.points[0].nodeShape='script';}),false);
const styled=base();styled.points[0].color='#11AA7F';styled.points[0].nodeShape='diamond';
const styledNode=sceneNodeAt(buildSceneFromSpec(nodeSceneSpecSchema.parse(styled)),0);assert.equal(styledNode.color,'#11AA7F');assert.equal(styledNode.nodeShape,'diamond');

// Shapes land where they're asked and stay on their surface. A unit sphere of radius .5 at the origin:
const one=(shape:any,size:[number,number,number])=>{const spec=base();spec.points=[];spec.links=[];spec.parts=[{id:'p',label:'P',group:'g',shape,size,at:[0,0,0],count:800,details:[]}];return spec;};
const rawExtent=(scene:ReturnType<typeof buildSceneFromSpec>)=>{const p=scene.formations[0].positions;let r=0;for(let i=0;i<p.length;i+=3)r=Math.max(r,Math.hypot(p[i],p[i+1],p[i+2]));return r;};
const sphere=buildSceneFromSpec(one('sphere',[1,1,1]));
{const p=sphere.formations[0].positions,radii:number[]=[];for(let i=0;i<p.length;i+=3)radii.push(Math.hypot(p[i],p[i+1],p[i+2]));const low=Math.min(...radii),high=Math.max(...radii);assert.ok(high-low<.15*high,'a sphere samples a shell, after centring');assert.ok(rawExtent(sphere)>1);}
for(const shape of ['box','sphere','cylinder','cone','torus','capsule','disc','plane','helix'])assert.deepEqual(validateNodeScene(buildSceneFromSpec(one(shape,[1,1,1]))),[],shape);
assert.deepEqual(buildSceneFromSpec(one('box',[1,1,1])).formations[0].positions,buildSceneFromSpec(one('box',[1,1,1])).formations[0].positions,'repeatable');
for(const layout of ['ring','grid','line','sphere','by-group','apart','as-built'] as const){const spec=base();spec.arrangements=[{id:'x',label:'X',description:'D',axes:[{label:'A'}],layout}];assert.deepEqual(validateNodeScene(buildSceneFromSpec(spec)),[],layout);}
// An arrangement can move a named point; its own links are used.
const moved=base();moved.arrangements=[{id:'x',label:'X',description:'D',axes:[{label:'A'}],layout:'as-built',positions:{b:[0,5,0]},links:[]}];
{const scene=buildSceneFromSpec(moved);assert.equal(scene.formations[0].links!.length,0);const p=scene.formations[0].positions;assert.ok(p[4]>p[1],'b moved up');}

// The worked example is valid in the language models use.
const engine=nodeSceneSpecSchema.parse(turbofanSpec());
const built=buildSceneFromSpec(engine);assert.deepEqual(validateNodeScene(built),[]);assert.ok(sceneCount(built)>5000);assert.equal(built.basis!.kind,'illustration');

// Requests the app can build exactly never reach a model.
assert.equal(routeRequest('AUGGCCAUUGUAAUGGGCCGC')!.space,'molecule');assert.equal(routeRequest('3-5-2 against 4-2-3-1')!.space,'pitch');assert.equal(routeRequest('a suspension bridge'),null);
const map=mapRecordsScene([{id:'n1',label:'Acme',type:'organization',x:1,y:2,z:3},{id:'n2',label:'Ada',type:'person'}],[{source:{id:'n1'},target:'n2'}])!;
assert.deepEqual(validateNodeScene(map),[]);assert.equal(map.nodes[0].ref.id,'n1');assert.equal(map.basis!.kind,'source');assert.equal(map.links!.length,2);assert.equal(mapRecordsScene([],[]),null);

// Repeats step from their first copy, worked by hand: three small plates 10 apart along x.
const repeated=one('plane',[.001,.001,.001]);repeated.parts[0].count=1;repeated.parts[0].repeat={times:3,move:[10,0,0]};
{const scene=buildSceneFromSpec(repeated);assert.equal(sceneCount(scene),3);assert.deepEqual([0,1,2].map(index=>sceneNodeAt(scene,index).label),['P 1','P 2','P 3']);const p=scene.formations[0].positions;assert.ok(Math.abs((p[6]-p[3])-(p[3]-p[0]))<1e-3,'even steps');assert.ok(p[3]>p[0]);}
// A turn spins each copy about the origin: a part at x=1 turned 90 degrees about y lands on the z axis.
const spinning=one('plane',[.001,.001,.001]);spinning.parts[0].count=1;spinning.parts[0].at=[1,0,0];spinning.parts[0].repeat={times:2,turn:[0,90,0]};
{const p=buildSceneFromSpec(spinning).formations[0].positions;assert.ok(Math.abs(p[0]-p[3])>1,'the second copy moved');assert.ok(Math.abs(p[2]-p[5])>1,'and moved in z');}
// A path's dots lie on its line.
const route=one('path',[1,1,1]);route.parts[0].path=[[0,0,0],[10,0,0],[10,10,0]];route.parts[0].count=300;
{const p=buildSceneFromSpec(route).formations[0].positions;for(let at=0;at<p.length;at+=3)assert.ok(Math.abs(p[at]-1.3)<.03||Math.abs(p[at+1]+1.3)<.03,'on one of its two legs, within the sampling of its ends');}
assert.equal(refused(spec=>{spec.parts=[{id:'p',label:'P',group:'g',shape:'path',size:[1,1,1],at:[0,0,0],count:5,details:[]}];}),false,'a path needs points');
assert.equal(refused(spec=>{spec.parts=[{id:'p',label:'P',group:'g',shape:'box',size:[1,1,1],at:[0,0,0],count:30000,repeat:{times:400},details:[]}];}),false,'repeats count toward the node limit (12,000,000 is over ten million)');
const bridge=nodeSceneSpecSchema.parse(suspensionBridgeSpec());{const scene=buildSceneFromSpec(bridge);assert.deepEqual(validateNodeScene(scene),[]);assert.ok(sceneCount(scene)>9000&&sceneCount(scene)<=20000);}

// The owner's two test objects: node counts that suit the object, in the language models use.
const duck=buildSceneFromSpec(nodeSceneSpecSchema.parse(rubberDuckSpec()));assert.deepEqual(validateNodeScene(duck),[]);assert.ok(sceneCount(duck)>800&&sceneCount(duck)<1300,`duck ${sceneCount(duck)}`);
const started=Date.now(),jet=buildSceneFromSpec(nodeSceneSpecSchema.parse(f22Spec()));console.log(`F-22 built in ${Date.now()-started} ms, ${sceneCount(jet)} nodes`);
assert.deepEqual(validateNodeScene(jet),[]);assert.ok(sceneCount(jet)>90000&&sceneCount(jet)<=120000,`jet ${sceneCount(jet)}`);assert.equal(jet.basis!.kind,'illustration');assert.equal(jet.solid,true);
// Published proportions hold: 18.9 m long by 13.6 m span.
{const p=jet.formations[0].positions;let lx=Infinity,hx=-Infinity,lz=Infinity,hz=-Infinity;for(let at=0;at<p.length;at+=3){lx=Math.min(lx,p[at]);hx=Math.max(hx,p[at]);lz=Math.min(lz,p[at+2]);hz=Math.max(hz,p[at+2]);}const ratio=(hx-lx)/(hz-lz);assert.ok(Math.abs(ratio-18.9/13.6)<.03,`length to span ${ratio.toFixed(3)}`);}
// A loft passes through its sections, and every surface dot has a unit normal.
{const n=jet.formations[0].normals!;for(let at=0;at<3000;at+=3)assert.ok(Math.abs(Math.hypot(n[at],n[at+1],n[at+2])-1)<.01);}

// A kept scene is checked again on the way back, and a damaged one isn't drawn.
const back=keptSpecFromRecord({content:{spec:base(),evidenceIds:['rec-1',7],model:'m'}})!;
assert.equal(back.spec.title,'Two firms');assert.deepEqual(back.evidenceIds,['rec-1']);assert.equal(back.model,'m');
assert.equal(keptSpecFromRecord({content:{spec:{...base(),groups:[]}}}),null);assert.equal(keptSpecFromRecord('nope'),null);

// Any table, by its real columns. Revenue 10 to 30, a missing value left out and counted.
const firms=tableScene('name,sector,revenue,staff\nAcme,Energy,10,100\nBolt,Energy,20,300\nCrux,Banks,30,200\nDyne,Banks,,120\n','firms.csv')!;
assert.deepEqual(validateNodeScene(firms),[]);assert.equal(firms.nodes.length,3);assert.equal(firms.nodes[0].label,'Acme');assert.equal(firms.basis!.kind,'source');
assert.deepEqual(firms.formations.map(item=>item.id),['measured','stack','group']);assert.match(firms.legend,/1 rows without a revenue/);
assert.equal(firms.nodes[0].tone,-1);assert.equal(firms.nodes[2].tone,1);assert.equal(firms.nodes[0].ref.id,'firms.csv:row:2');
const placed=firms.formations[0].positions;assert.ok(placed[6]>placed[0],'more revenue is further along');assert.ok(placed[4]>placed[1],'more staff is higher');
assert.equal(tableScene('a,b\nx,y\nz,w\n','words.csv'),null,'a table with no numbers has nothing to measure');

// The translator accepts one scene wrapped in commentary, but never retries a paid run implicitly.
const statusReady:any={id:'codex',installed:true,authenticated:true,models:[{id:'m',efforts:['low']}]};
if(statusReady){
 const input={model:'m',effort:'low',request:'two firms'};
 let calls=0,seen:any[]=[];
 const stub=(replies:string[])=>({id:'codex',run:async(run:any)=>{seen.push(run);calls+=1;return replies[calls-1];}}) as any;
 const signal=new AbortController().signal;
 const good=await translateNodeScene(input,stub([JSON.stringify(base())]),statusReady,signal);
 assert.equal(calls,1);assert.equal(good.spec.title,'Two firms');assert.equal(good.execution.runs,1);assert.equal(seen[0].allowNativeExperts,false);assert.deepEqual(seen[0].tools,[]);assert.match(seen[0].developerInstructions,/Never invent a measurement/);
 calls=0;seen=[];
 const fixed=await translateNodeScene(input,stub(['Here is the scene:\n```json\n'+JSON.stringify(base())+'\n```']),statusReady,signal);
 assert.equal(calls,1);assert.equal(fixed.execution.runs,1);
 calls=0;
 await assert.rejects(()=>translateNodeScene(input,stub(['nope','never asked']),statusReady,signal),error=>error instanceof Error&&/couldn't be used/.test(error.message)&&(error as any).diagnostic.preview==='nope');assert.equal(calls,1,'no hidden paid correction');
 for(const reply of [JSON.stringify([base()]),JSON.stringify(base())+'\n'+JSON.stringify(base()),'{"version":1','No scene can be returned.']){
  calls=0;await assert.rejects(()=>translateNodeScene(input,stub([reply]),statusReady,signal));assert.equal(calls,1);
 }
 calls=0;seen=[];
 await translateNodeScene({...input,maxNodes:100,previousScene:base()},stub([JSON.stringify(base())]),statusReady,signal);
 const refine=JSON.parse(seen[0].prompt);assert.equal(refine.operation,'refine');assert.equal(refine.maxNodes,100);assert.deepEqual(refine.previousScene.points,base().points);
 // Over the budget: an 800-node part is scaled to the 100-node budget and the correction is named (nodeBudget.ts);
 // two such parts cannot fit even at the 100-node minimum each, and are refused.
 calls=0;const over=one('box',[1,1,1]);
 const scaled=await translateNodeScene({...input,maxNodes:100},stub([JSON.stringify(over)]),statusReady,signal);assert.equal(calls,1);
 assert.equal(scaled.spec.parts[0].count,100);assert.ok(scaled.adjustments.some(note=>/scaled to 12\.5% \(800 → 100 nodes\)/.test(note)));
 calls=0;const twice={...over,parts:[...over.parts,{...over.parts[0],id:'q'}]};
 await assert.rejects(()=>translateNodeScene({...input,maxNodes:100},stub([JSON.stringify(twice)]),statusReady,signal),/at least 200 nodes even with every part at its minimum/);assert.equal(calls,1);
 calls=0;
 await assert.rejects(()=>translateNodeScene({...input,model:'unknown'},stub([]),statusReady,signal),/available model/);assert.equal(calls,0,'an unavailable model never runs');
}
console.log('Model scenes are checked, built by the app, and only claim data they can cite.');

// Visible links omit absent endpoints, but degree counts retain the old semantics:
// a self-edge counts once; repeated edges and off-map endpoints remain explicit.
const counted=mapRecordsScene([{id:'a',type:'person'},{id:'b',type:'person'},{id:'c',type:'organization'}],[{source:'a',target:'a'},{source:'a',target:'b'},{source:'a',target:'b'},{source:'b',target:'outside'}])!;
assert.deepEqual(counted.nodes.map(node=>node.details.find(([key])=>key==='Connections shown')?.[1]),['3','3','0']);
assert.deepEqual([...counted.links!],[0,0,0,1,0,1]);assert.deepEqual(counted.groups?.map(group=>group.label),['Organization','Person']);
// Access-count regression proves linear link traversal without a timing threshold.
let endpointReads=0;
const sparse=Array.from({length:10000},(_,i)=>({id:String(i),type:i%2?'person':'organization'}));
const edges=Array.from({length:20000},(_,i)=>({get source(){endpointReads++;return String(i%10000);},get target(){endpointReads++;return String((i+1)%10000);}}));
const largeMap=mapRecordsScene(sparse,edges)!;assert.equal(largeMap.nodes.length,10000);assert.equal(largeMap.links!.length,40000);assert.equal(endpointReads,40000,'read each endpoint once for both degree and links');assert.deepEqual(validateNodeScene(largeMap),[]);

const colours=mapRecordsScene([{id:'p',type:'person'},{id:'o',type:'organization'},{id:'t',type:'topic'},{id:'l',type:'location'},{id:'e',type:'event'},{id:'d',type:'document'}],[])!;
assert.deepEqual(Object.fromEntries(colours.groups!.map(group=>[group.label,group.color])),{'Event':'#f2b54a','Organization':'#a78bfa','Person':'#4ea8ff','Place':'#5cc77d','Source / saved work':'#8796ad','Topic / hashtag':'#e67ab8'});
assert.deepEqual(colours.nodes.map(node=>node.ref.id),['p','o','t','l','e','d']);

const explicitRef=mapRecordsScene([{id:'object:canonical-person',type:'person',entity:{metadata:{canonicalObjectId:'canonical-person'}}},{id:'legacy-mention',type:'person'}],[])!;
assert.deepEqual(explicitRef.nodes[0].ref,{kind:'record',id:'canonical-person'});assert.deepEqual(explicitRef.nodes[1].ref,{kind:'observation',id:'legacy-mention'});
assert.deepEqual(explicitRef.nodes.map(node=>node.id),['object:canonical-person','legacy-mention']);
