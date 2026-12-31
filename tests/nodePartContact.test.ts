import assert from 'node:assert/strict';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {contactDetail,contactNote,measurePartContact} from '../src/components/nodeEngine/partContact';
import {turbofanSpec,suspensionBridgeSpec} from '../src/components/nodeEngine/translators/turbofanSpec';
import {rubberDuckSpec,softCanopyTreeSpec,f22Spec} from '../src/components/nodeEngine/translators/goldenObjects';

// The contact check (partContact.ts): a piece that touches no other part and stands above the construct's lowest
// point is floating. Expected values come from the geometry written here, not from the check's own output.
type Part=Record<string,unknown>;
const box=(id:string,at:number[],size:number[],count=3000,extra:Part={}):Part=>({id,label:id[0].toUpperCase()+id.slice(1),group:'body',shape:'box',size,at,count,details:[],...extra});
const spec=(parts:Part[],extra:Record<string,unknown>={})=>nodeSceneSpecSchema.parse({version:1,title:'Contact fixture',summary:'Boxes placed to touch or not.',space:'object',units:'cm',
 basis:{kind:'illustration',note:'Synthetic geometry.'},groups:[{id:'body',label:'Body',color:'#8899aa'}],parts,points:[],links:[],
 arrangements:[{id:'built',label:'Built',description:'As built.',axes:[{label:'cm'}],layout:'as-built'}],...extra});
const check=(parts:Part[],extra?:Record<string,unknown>)=>buildSceneFromSpec(spec(parts,extra),{checkContact:true}).contact;

// A handle that enters the body is one piece with it.
const joined=check([box('body',[0,5,0],[10,10,10]),box('handle',[6,5,0],[3,2,2],800)]);
assert.ok(joined);assert.equal(joined.pieces,1);assert.equal(joined.floatingTotal,0);
assert.equal(contactDetail(joined),'every part attached');assert.equal(contactNote(joined,'cm'),'');

// A lid 3 cm above the body's top face floats; the gap is the distance between the two faces, give or take a dot.
const lifted=check([box('body',[0,5,0],[10,10,10]),box('lid',[0,10+3+.5,0],[10,1,10],2000)]);
assert.ok(lifted);assert.equal(lifted.floatingTotal,1);
const lid=lifted.floating[0];
assert.deepEqual(lid.parts.map(part=>part.id),['lid']);assert.equal(lid.nearest.id,'body');
assert.ok(lid.gap>2.6&&lid.gap<3.4,`gap ${lid.gap} should be about 3 cm`);
assert.match(contactNote(lifted,'cm'),/^Contact check: 1 piece touches no other part and stands above the construct's base: Lid, about 3(\.\d)? cm from Body\. Refine to attach it, or keep it if meant to float\.$/);
assert.equal(contactDetail(lifted),'1 floating piece');

// Several loose parts: the three largest are named and the others counted. A lattice made of separate parts gets one sentence, not a
// list of its part names (F-436).
const several=check([box('base',[0,1,0],[60,2,10]),...[0,1,2,3,4].map(i=>box(`bead-${i}`,[i*10-20,10,0],[2,2,2],600))]);
assert.ok(several);assert.equal(several.floatingTotal,5);assert.equal((contactNote(several).match(/about/g)||[]).length,3);assert.match(contactNote(several),/; and 2 more\. Refine to attach them/);
const lattice=check([box('base',[0,1,0],[150,2,10]),...Array.from({length:14},(_,i)=>box(`bead-${i}`,[i*10-65,10,0],[2,2,2],400))]);
assert.ok(lattice);assert.equal(lattice.pieces,15);
assert.equal(contactNote(lattice),'Contact check: this construct is made of 15 separate pieces. Refine to join them if they are not meant to stand apart.');

// Two objects side by side on the same ground are both grounded, even though they do not touch.
const sideBySide=check([box('crate',[0,2,0],[4,4,4]),box('barrel',[10,1.5,0],[3,3,3],2000)]);
assert.ok(sideBySide);assert.equal(sideBySide.pieces,2);assert.equal(sideBySide.floatingTotal,0);

// A part enclosed by another solid (an engine inside its housing) is held by it, not floating.
const buried=check([box('body',[0,5,0],[10,10,10]),box('core',[0,6,0],[2,2,2],600)]);
assert.ok(buried);assert.equal(buried.floatingTotal,0,'an enclosed part touches the solid that holds it');assert.equal(buried.pieces,1);

// A drawn cable joins a hanging weight to its frame: the stroke's segments are filled in before the check.
const hanging=check([box('frame',[0,1,0],[12,2,2]),box('weight',[0,12,0],[2,2,2],600)],
 {strokes:[{id:'cable',label:'Cable',group:'body',path:[[0,2,0],[0,11,0]],details:[]}]});
assert.ok(hanging);assert.equal(hanging.floatingTotal,0,'the cable touches both');
const cut=check([box('frame',[0,1,0],[12,2,2]),box('weight',[0,12,0],[2,2,2],600)],
 {strokes:[{id:'cable',label:'Cable',group:'body',path:[[0,2,0],[0,8,0]],details:[]}]});
assert.ok(cut);assert.equal(cut.floatingTotal,1,'a cable that stops 3 cm short leaves the weight floating');
assert.equal(cut.floating[0].nearest.id,'cable');

// A cloud (soft) or a sun (emissive) floats by nature and is not reported; a solid part still is, also when a soft part
// touches it (live soft-scene run, 7 Dec 2026: a cloud and the sun were named as floating pieces).
const skyGroups={groups:[{id:'body',label:'Body',color:'#8899aa'},{id:'sky',label:'Sky',color:'#ffffff',material:'soft'},{id:'light',label:'Light',color:'#ffcc88',material:'emissive'}]};
const sky=check([box('lake',[0,.5,0],[40,1,40]),box('cloud',[0,20,0],[8,4,6],2000,{group:'sky'}),box('sun',[15,12,0],[2,2,2],400,{group:'light'})],skyGroups);
assert.ok(sky);assert.equal(sky.floatingTotal,0,'a cloud and the sun are volumes, not floating parts');
const mixed=check([box('lake',[0,.5,0],[40,1,40]),box('cloud',[0,20,0],[8,4,6],2000,{group:'sky'}),box('kite',[0,24,0],[2,2,.4],400)],skyGroups);
assert.ok(mixed);assert.equal(mixed.floatingTotal,1,'a solid kite inside the cloud piece is still reported');
assert.ok(mixed.floating[0].parts.some(part=>part.id==='kite'));

// A stray speck below the object does not make the object the floating piece.
const speck=check([box('body',[0,5,0],[10,10,10]),box('speck',[20,-2,0],[.3,.3,.3],60)]);
assert.ok(speck);assert.equal(speck.floatingTotal,1);assert.equal(speck.floating[0].parts[0].id,'speck');

// Holes (cut parts) and marker points are not pieces; abstract scenes are not checked; plain builds skip the check.
const holed=check([box('body',[0,5,0],[10,10,10]),box('handle',[6,5,0],[3,2,2],800),box('bore',[0,5,0],[2,12,2],400,{cut:true})]);
assert.ok(holed);assert.equal(holed.parts,2,'the bore is not a piece');assert.equal(holed.floatingTotal,0);
assert.equal(buildSceneFromSpec(spec([box('a',[0,0,0],[1,1,1]),box('b',[0,9,0],[1,1,1])],{space:'abstract'}),{checkContact:true}).contact,undefined);
assert.equal(buildSceneFromSpec(spec([box('a',[0,0,0],[1,1,1]),box('b',[0,9,0],[1,1,1])])).contact,undefined,'only a requested check runs');

// Bounded: above the budget each part keeps an even prefix of its dots, and the gap is still found.
const big=spec([box('body',[0,5,0],[10,10,10],60000),box('lid',[0,13.5,0],[10,1,10],60000)]);
const built=buildSceneFromSpec(big,{sourceCoordinates:true});
const contactParts=built.cloud!.parts.map(part=>({id:part.id.split('#')[0],label:part.label,kind:'body' as const}));
const sampled=measurePartContact({positions:built.formations[0].positions,partOf:built.cloud!.part,parts:contactParts},20000);
assert.ok(sampled);assert.equal(sampled.sampled,true);assert.equal(sampled.floatingTotal,1);
assert.ok(sampled.floating[0].gap>2.6&&sampled.floating[0].gap<3.6,`sampled gap ${sampled.floating[0].gap}`);

// The engine's own examples. The turbofan, bridge, duck and tree are attached throughout. The F-22 outline's tail fins
// stand off the fuselage (their root runs at z = 1.25 m, outside the fuselage's side at that height): the check's
// first real find, 5 Dec 2026. The example is the owner's benchmark and is left as it is.
for(const [name,make] of [['turbofan',turbofanSpec],['bridge',suspensionBridgeSpec],['duck',rubberDuckSpec],['tree',softCanopyTreeSpec]] as const){
 const report=buildSceneFromSpec(make(),{checkContact:true}).contact;
 assert.ok(report,`${name} is an object scene`);assert.equal(report.floatingTotal,0,`${name}: ${contactNote(report)}`);
}
const f22=buildSceneFromSpec(f22Spec(),{checkContact:true}).contact;
assert.ok(f22);assert.deepEqual(f22.floating.map(piece=>piece.parts.map(part=>part.id)),[['tail'],['tail']]);
assert.ok(f22.floating.every(piece=>piece.nearest.id==='fuselage'&&piece.gap>.08&&piece.gap<.2));

// A refinement carries the measured floating pieces to the model (mocked transport, no paid run); a new build does not.
{
 const {translateNodeScene}=await import('../src/features/neural-map/server/nodeSceneTranslator');
 const {contactCheckForModel}=await import('../src/components/nodeEngine/partContact');
 const {nodeTranslateInput}=await import('../src/shared/nodeSceneSpec');
 const status:any={id:'codex',installed:true,authenticated:true,models:[{id:'fixture',efforts:['low']}]};
 const previous=spec([box('body',[0,5,0],[10,10,10]),box('lid',[0,13.5,0],[10,1,10],2000)]);
 const contactCheck=contactCheckForModel(lifted,previous.units)!;
 assert.deepEqual(contactCheck.floating.map(piece=>[piece.parts.map(part=>part.id),piece.nearest.id]),[[['lid'],'body']]);
 assert.equal(contactCheck.units,'cm');assert.equal(contactCheckForModel(joined,'cm'),undefined,'nothing floats: nothing is sent');
 const seen:any[]=[];const run:any={id:'codex',run:async(input:any)=>{seen.push(input);return JSON.stringify(previous);}};
 await translateNodeScene({model:'fixture',effort:'low',request:'attach the lid',maxNodes:20000,previousScene:previous,contactCheck},run,status,new AbortController().signal);
 assert.equal(seen.length,1);assert.deepEqual(JSON.parse(seen[0].prompt).contactCheck,contactCheck);
 assert.match(seen[0].developerInstructions,/CONTACT CHECK\. contactCheck holds the app's measurement/);
 await translateNodeScene({model:'fixture',effort:'low',request:'a box with a lid',maxNodes:20000,contactCheck},run,status,new AbortController().signal);
 assert.equal(seen.length,2);assert.equal(JSON.parse(seen[1].prompt).contactCheck,undefined);assert.doesNotMatch(seen[1].developerInstructions,/CONTACT CHECK/);
 const request={model:'fixture',effort:'low',request:'attach the lid',maxNodes:20000};
 assert.equal(nodeTranslateInput.safeParse({...request,contactCheck:{...contactCheck,floating:[]}}).success,false,'an empty report is refused');
 assert.equal(nodeTranslateInput.safeParse({...request,contactCheck:{...contactCheck,verdict:'bad'}}).success,false,'measurements only');
}

console.log('nodePartContact: ok');
