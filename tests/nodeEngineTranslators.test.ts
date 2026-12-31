import assert from 'node:assert/strict';
import {sceneCount,sceneNodeAt,validateNodeScene} from '../src/components/nodeEngine/nodeScene';
import {dotBracket,EXAMPLE_RNA,FOLD_BENCHMARK,foldRna,MAX_FOLD_LENGTH,readReferencePairs,readRnaReferenceFile,readSequence,rnaScene,translateRna} from '../src/components/nodeEngine/translators/rnaScene';
import {matchScene,passNetworkScene,readFormations,tacticsScene} from '../src/components/nodeEngine/translators/soccerScene';
import {clothScene,clothSimulation,GRAVITY} from '../src/components/nodeEngine/translators/simulationScene';
import {seededRandom} from '../src/components/nodeEngine/nodeScene';
import {thinEvenly} from '../src/components/nodeEngine/sampling';
import {meshScene,parseObj,parseStl} from '../src/components/nodeEngine/translators/objectScene';

// mRNA. The standard genetic code, checked against the published start of human beta-globin.
assert.equal(translateRna(EXAMPLE_RNA)!.protein,'MVHLTPEEKSAVTALWGKVNVDEVGGEALGR');
const stopped=translateRna('GGAUGGCUUAACCC')!;assert.equal(stopped.protein,'MA');assert.equal(stopped.start,2);assert.equal(stopped.stop,8);assert.equal(stopped.complete,true);
assert.equal(translateRna('GGGCCCAAA'),null);
assert.equal(readSequence('>note\natg gcc 123\nATGGCC'),'AUGGCCAUGGCC','FASTA header, spaces and numbers go, DNA reads as RNA');
assert.equal(readSequence('hello there friend'),null);assert.equal(readSequence('ACGU'),null);
// A hairpin worked by hand: four G-C pairs closing four A's. Nothing else can form.
assert.equal(dotBracket(foldRna('GGGGAAAACCCC').pairs),'((((....))))');
assert.ok(foldRna('GGGGAAAACCCC').energy<-3,'stacked G-C pairs are stable');
// No complementary bases means no pairs, and a hairpin loop can't be shorter than three.
assert.equal(dotBracket(foldRna('AAAAAAAAAAAA').pairs),'............');
assert.equal(dotBracket(foldRna('GGGAAACCC').pairs).includes('('),true);
assert.equal(dotBracket(foldRna('GCA').pairs),'...');
// Every pair found is a legal pair and they never cross.
const longer='GGCGCUUAGCGCCAAAUGGGCAUAACGCCCAUUGCAUCGGAUAACCGAUGCAAGG',folded=foldRna(longer).pairs;
const open:number[]=[];
folded.forEach((partner,index)=>{if(partner>index){assert.equal(folded[partner],index);assert.ok(/^(AU|UA|GC|CG|GU|UG)$/.test(longer[index]+longer[partner]));assert.ok(partner-index>3);open.push(index);}else if(partner>=0)assert.equal(open.pop(),partner,'pairs nest');});
assert.equal(open.length,0);assert.ok(dotBracket(folded).includes('('));
// The accuracy stated on screen is measured against yeast tRNA-Phe's published cloverleaf.
{
 const pairsOf=(text:string)=>{const open:number[]=[],out=new Set<string>();[...text].forEach((mark,index)=>{if(mark==='(')open.push(index);else if(mark===')')out.add(`${open.pop()}-${index}`);});return out;};
 const known=pairsOf('(((((((..((((........)))).((((.........)))).....(((((.......))))))))))))....'),found=pairsOf(dotBracket(foldRna('GCGGAUUUAGCUCAGUUGGGAGAGCGCCAGACUGAAGAUCUGGAGGUCCUGUGUUCGAUCCACAGAAUUCGCACCA').pairs));
 assert.equal(known.size,FOLD_BENCHMARK.known);assert.equal([...known].filter(pair=>found.has(pair)).length,FOLD_BENCHMARK.correct,'update the on-screen figure if the fold changes');
}
const reference=readRnaReferenceFile('>Reference fixture\nGGGGAAAACCCC\n((........))');
const referenceScene=rnaScene(reference.sequence,'Reference fixture',reference.structure);
assert.equal(referenceScene.formations[0].label,'Reference pairing');
assert.match(referenceScene.formations[0].description,/^2 pairs from the supplied reference/);
assert.deepEqual(Array.from(referenceScene.formations[0].links!.slice(-4)),[0,11,1,10]);
assert.throws(()=>readReferencePairs(')((........)',12),/unmatched closing/);
assert.throws(()=>readReferencePairs('((..........',12),/unmatched opening/);
assert.throws(()=>readRnaReferenceFile('GGGGAAAACCCC\n....'),/one dot or parenthesis per base/);
const rna=rnaScene(EXAMPLE_RNA,'Human HBB start');
assert.deepEqual(validateNodeScene(rna),[]);assert.equal(rna.nodes.length,EXAMPLE_RNA.length);
assert.deepEqual(rna.formations.map(item=>item.id),['fold','strand','codons']);
assert.deepEqual(rna.nodes[3].details[2],['Codon','GUG, number 2']);assert.deepEqual(rna.nodes[3].details[3],['Amino acid','Valine']);
assert.equal(rna.basis!.kind,'calculation');assert.match(rna.basis!.note,/never clinical/);
const tooLong=rnaScene('AUGC'.repeat(Math.ceil(MAX_FOLD_LENGTH/4)+1));
assert.deepEqual(tooLong.formations.map(item=>item.id).includes('fold'),false,'too long to fold says so instead of guessing');assert.deepEqual(validateNodeScene(tooLong),[]);

// Tactics. Formation numbers must add to ten outfield players.
assert.deepEqual(readFormations('a 4-3-3 against a 4-4-2')![0],[4,3,3]);assert.deepEqual(readFormations('a 4-3-3 against a 4-4-2')![1],[4,4,2]);
assert.equal(readFormations('the score was 2-1 at half time'),null);
const board=tacticsScene([4,3,3],[4,4,2]);
assert.deepEqual(validateNodeScene(board),[]);assert.equal(board.nodes.length,22,'eleven a side');
assert.equal(board.basis!.kind,'template');assert.match(board.basis!.note,/isn't tracking data/);
assert.equal(board.nodes.filter(node=>node.details[1][1]==='Goalkeeper').length,2);
const start=board.formations[0].positions;assert.ok(start[0]<0,'home keeper in the home half');assert.ok(start[11*3]>0,'away keeper in the away half');
for(let index=0;index<11;index+=1)assert.ok(start[index*3]<=0,'home team starts in its half');
const spread=(positions:Float32Array)=>{let max=0;for(let index=1;index<11;index+=1)max=Math.max(max,Math.abs(positions[index*3+2]));return max;};
assert.ok(spread(board.formations[2].positions)<spread(board.formations[0].positions),'compact is narrower');

// A real match's shape: event JSON with passes, one node per pass, nothing estimated.
const event=(team:string,player:string,minute:number,failed=false)=>({id:`${team}${minute}`,type:{name:'Pass'},team:{name:team},player:{name:player},minute,location:[60,40],pass:{length:12,recipient:{name:'Y'},...(failed?{outcome:{name:'Incomplete'}}:{})}});
const events=[...Array.from({length:15},(_,index)=>event('France','Pogba',index)),...Array.from({length:10},(_,index)=>event('Croatia','Modric',index,index===0)),{type:{name:'Shot'},team:{name:'France'},minute:3}];
const match=matchScene(events,'Fixture final')!;
assert.deepEqual(validateNodeScene(match),[]);assert.equal(match.nodes.length,25,'shots are not passes');assert.equal(match.basis!.kind,'source');
assert.match(match.legend,/24 completed/);assert.equal(match.nodes[15].group,'miss-1');
assert.equal(matchScene([{type:{name:'Pass'}}],'x'),null,'too little real data is no scene');assert.equal(matchScene('nope','x'),null);

// The pass network, worked by hand: A averages (40,40) over two passes, A and B combined four times.
const pass=(player:string,x:number,recipient:string,failed=false)=>({id:`${player}${x}`,type:{name:'Pass'},team:{name:'France'},player:{name:player},minute:1,location:[x,40],pass:{recipient:{name:recipient},...(failed?{outcome:{name:'Incomplete'}}:{})}});
const network=passNetworkScene([pass('A',30,'B'),pass('A',50,'B'),pass('B',60,'A'),pass('B',80,'A'),pass('C',90,'A'),pass('C',90,'A'),pass('C',90,'A'),pass('C',90,'A',true),...Array.from({length:12},()=>pass('D',10,'E'))],'Fixture')!;
assert.deepEqual(validateNodeScene(network),[]);
const nodeAt=(name:string)=>network.nodes.findIndex(node=>node.label===name);
assert.ok(Math.abs(network.formations[0].positions[nodeAt('A')*3]-(40/120-.5)*3.1)<1e-5,'average spot');
const linked=(a:string,b:string)=>{const links=network.links!;for(let at=0;at<links.length;at+=2)if((links[at]===nodeAt(a)&&links[at+1]===nodeAt(b))||(links[at]===nodeAt(b)&&links[at+1]===nodeAt(a)))return true;return false;};
assert.equal(linked('A','B'),true,'four completed passes between them');assert.equal(linked('C','A'),false,'three completed and one failed is below the line');
assert.deepEqual(network.nodes[nodeAt('A')].details[1],['Passes made','2']);assert.equal(network.basis!.kind,'calculation');assert.equal(passNetworkScene('nope','x'),null);

// 3D. A unit cube's six faces, two triangles each: every dot lies on its surface.
const cubeFaces=['1 2 3 4','5 8 7 6','1 5 6 2','2 6 7 3','3 7 8 4','5 1 4 8'].map(face=>`f ${face}`).join('\n');
const cube=parseObj(`o Cube\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\n${cubeFaces}\nf 1 2 99\n`);
assert.equal(cube.mesh.parts[0].triangles.length,12);assert.equal(cube.skipped,1,'a bad face is counted, not drawn');
const cubeScene=meshScene(cube.mesh,'cube.obj',3000)!;
assert.deepEqual(validateNodeScene(cubeScene),[]);assert.ok(Math.abs(sceneCount(cubeScene)-3000)<20,'about the count asked for');
const positions=cubeScene.formations[0].positions;
for(let index=0;index<sceneCount(cubeScene);index+=1){const distance=Math.max(Math.abs(positions[index*3]),Math.abs(positions[index*3+1]),Math.abs(positions[index*3+2]));assert.ok(Math.abs(distance-1.3)<.02,'on the surface of the fitted cube');}
assert.deepEqual(meshScene(cube.mesh,'cube.obj',3000)!.formations[0].positions,positions,'the same model builds the same scene');
// Dots follow surface area: a part with three times the area gets three times the dots.
const two=parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nv 3 0 0\nv 0 3 0\no Small\nf 1 2 3\no Large\nf 1 4 5\n').mesh;
const shares=meshScene(two,'two.obj',1000)!;
const large=Array.from({length:sceneCount(shares)},(_,index)=>sceneNodeAt(shares,index)).filter(node=>node.details[0][1]==='Large').length;assert.ok(Math.abs(large/sceneCount(shares)-.9)<.01,'nine times the area, nine times the dots');
// Every surface dot knows which way it faces, and the cube's corners and edges get their own dots.
assert.equal(cubeScene.formations[0].normals!.length,sceneCount(cubeScene)*3);assert.equal(cubeScene.solid,true);
assert.deepEqual(shares.formations.map(item=>item.id),['object','apart','flat']);
// A binary STL with one triangle.
const stl=new ArrayBuffer(84+50),view=new DataView(stl);view.setUint32(80,1,true);[0,0,0,1,0,0,0,1,0].forEach((value,index)=>view.setFloat32(84+12+index*4,value,true));
assert.equal(parseStl(stl).parts[0].triangles.length,1);
assert.equal(parseStl(new TextEncoder().encode('solid x\nfacet\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendfacet').buffer as ArrayBuffer).parts[0].triangles.length,1);
assert.equal(meshScene({parts:[]},'empty'),null);
// Evenly spaced dots: no two kept candidates sit closer than a fraction of the mean spacing, unlike random scatter.
{
 const random=seededRandom(7),candidates=new Float32Array(9000*3);for(let at=0;at<9000;at+=1){candidates[at*3]=random();candidates[at*3+2]=random();}
 const kept=thinEvenly(candidates,1000,1);assert.equal(kept.length,1000);
 let closest=Infinity;for(let a=0;a<kept.length;a+=1)for(let b=a+1;b<kept.length;b+=1)closest=Math.min(closest,Math.hypot(candidates[kept[a]*3]-candidates[kept[b]*3],candidates[kept[a]*3+2]-candidates[kept[b]*3+2]));
 assert.ok(closest>.5/Math.sqrt(1000),`spacing held, closest ${closest.toFixed(4)}`);
}
// The real solver, tested directly. Free fall with no links, contact or damping matches half g t squared.
{
 const fall=clothSimulation({side:2,size:1,frames:10,seconds:1,constrained:false,collide:false,damping:1}),first=fall.shots[0],last=fall.shots[9],time=.9;
 assert.ok(Math.abs((first[1]-last[1])-GRAVITY*time*time/2)<.01,`fell ${(first[1]-last[1]).toFixed(3)} m, expected ${(GRAVITY*time*time/2).toFixed(3)}`);
}
// The cloth rests on the sphere: nothing inside it, links within 3% of their length, corners hanging lower.
const cloth=clothSimulation({side:32,frames:30});
const last=cloth.shots[cloth.shots.length-1];let deepest=Infinity,maxStretch=0;
for(let at=0;at<last.length;at+=3)deepest=Math.min(deepest,Math.hypot(last[at]-cloth.sphere[0],last[at+1]-cloth.sphere[1],last[at+2]-cloth.sphere[2]));
assert.ok(deepest>=cloth.sphereRadius*.995,`never inside the sphere, closest ${deepest.toFixed(3)}`);
for(let link=0;link<cloth.links.length;link+=2){const a=cloth.links[link]*3,b=cloth.links[link+1]*3;maxStretch=Math.max(maxStretch,Math.hypot(last[a]-last[b],last[a+1]-last[b+1],last[a+2]-last[b+2])/cloth.spacing);}
console.log(`cloth worst stretch ${(maxStretch*100-100).toFixed(1)}%`);
assert.ok(maxStretch<1.03,`links hold within 3%, worst ${maxStretch.toFixed(3)}`);
const middle=(32*16+16)*3,corner=0;
assert.ok(last[middle+1]>last[corner+1]+.3,'the centre rests on the sphere while a corner hangs lower');
assert.ok(cloth.shots[0][middle+1]-last[middle+1]>.1,'it fell');
const clothView=clothScene();assert.deepEqual(validateNodeScene(clothView),[]);assert.equal(clothView.formations.length,30);assert.equal(clothView.basis!.kind,'calculation');
assert.deepEqual(clothScene().formations[20].positions,clothView.formations[20].positions,'the same run gives the same result');
assert.match(clothView.formations[0].description,/^0\.00 s · 0 of 3,136/);
const sampled=clothView.formations[29];
let closeToSphere=0;
for(let at=0;at<sampled.positions.length;at+=3){
 const [x,y,z]=sampled.positions.subarray(at,at+3);
 if(Math.hypot(x,y+.2,z)>=.60&&Math.hypot(x,y+.2,z)<=.64)closeToSphere++;
}
assert.ok(closeToSphere>0);
assert.ok(sampled.description.startsWith(`1.45 s · ${closeToSphere.toLocaleString('en-US')} of 3,136`),'displayed proximity is measured from the saved coordinates');
assert.equal(clothView.nodes.filter(node=>node.group==='cloth-b').length,56*4-4,'only the square perimeter is highlighted');
console.log('Translators build only from what they are given, and hand-worked cases hold.');
