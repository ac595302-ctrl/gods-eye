import assert from 'node:assert/strict';
import {NAME_DISC,discFit,nameDisc,nameDiscType} from '../src/features/neural-map/ui/neuralNameDisc';
import {INSIDE_SLOT,placeNeuralLabels,type LabelAnchor} from '../src/features/neural-map/ui/neuralLabelPlacement';
import {MISSING_PICTURES_KEPT,missingPicturesVersion,notePictureMissing,pictureMissing,subscribeMissingPictures} from '../src/features/neural-map/ui/neuralTokenAtlas';

// A plain measure: 6.5 CSS pixels a character (the disc's 11.5 px type averages about that).
const measure=(text:string)=>text.length*6.5;
/** Every row of the sign and lines lies inside the disc, with the padding to spare. */
function contained(lines:string[],diameter:number,shift:number){
 const rows=[{width:NAME_DISC.sign,height:NAME_DISC.sign+NAME_DISC.gap},...lines.map(line=>({width:Math.ceil(measure(line))+1,height:NAME_DISC.line}))];
 const height=rows.reduce((sum,row)=>sum+row.height,0),radius=diameter/2-NAME_DISC.pad;
 let top=-height/2+shift;
 for(const row of rows){const far=Math.max(Math.abs(top),Math.abs(top+row.height));if(Math.hypot(row.width/2,far)>radius+1e-6)return false;top+=row.height;}
 return true;
}

// A short name: one line, the smallest disc.
const short=nameDisc('AI',measure)!;
assert.deepEqual(short.lines,['AI']);
assert.equal(short.diameter,NAME_DISC.smallest);
// Two words that are wide on one line break between the words, and every line fits in the disc.
for(const name of ['Natural Disasters','United Kingdom','Consumer Technology','Law & Justice','Climate']){
 const disc=nameDisc(name,measure);
 assert.ok(disc,name+' fits inside its node');
 assert.equal(disc.lines.join(' '),name,'the whole name, no word lost or cut: '+name);
 assert.ok(disc.lines.length<=NAME_DISC.lines);
 assert.ok(disc.diameter>=NAME_DISC.smallest&&disc.diameter<=NAME_DISC.largest);
 assert.ok(contained(disc.lines,disc.diameter,disc.shift),'every line and the sign are inside the disc: '+name);
}
assert.deepEqual(nameDisc('Natural Disasters',measure)!.lines,['Natural','Disasters']);
// Spaces in the record's name do not make empty lines.
assert.deepEqual(nameDisc('  New   York  ',measure)!.lines.join(' '),'New York');
// A name too long for the largest disc stays under its node (null), never cut.
assert.equal(nameDisc('Supercalifragilisticexpialidocious',measure),null);
assert.equal(nameDisc(Array.from({length:13},()=>'word').join(' '),measure),null);
assert.equal(nameDisc('   ',measure),null);
// A wide line under the narrow sign: the block sits above the middle, which gives a smaller disc than a centred block.
const centred=(()=>{const rows=[NAME_DISC.sign+NAME_DISC.gap,NAME_DISC.line],height=rows[0]+rows[1];return 2*(Math.max(Math.hypot(NAME_DISC.sign/2,height/2),Math.hypot(60/2,height/2))+NAME_DISC.pad);})();
const shifted=discFit([60]);
assert.ok(shifted.diameter<centred,'the block may move off the middle for a smaller disc');
assert.ok(shifted.shift<0,'a wide last line moves the block up');
// Only named things carry their name inside; sources, notes and reports keep their sign.
for(const type of ['person','organization','place','topic','event','instrument'] as const)assert.ok(nameDiscType(type));
for(const type of ['source','note','task','report','analysis','other'] as const)assert.ok(!nameDiscType(type));

// Placement: a disc with room is centred on its node.
const lone:LabelAnchor={id:'a',x:300,y:200,radius:18,width:90,height:30,disc:60};
const [inside]=placeNeuralLabels([lone],800,500);
assert.equal(inside.inside,true);assert.equal(inside.slot,INSIDE_SLOT);
assert.deepEqual([inside.x,inside.y,inside.width,inside.height],[270,170,60,60]);
// Two discs that would meet: the second name goes beside its node instead, and no two shown boxes meet.
const pair=placeNeuralLabels([lone,{...lone,id:'b',x:340}],800,500);
assert.equal(pair.length,2);assert.equal(pair[1].inside,false);
assert.ok(pair[0].x+pair[0].width<=pair[1].x||pair[1].x+pair[1].width<=pair[0].x||pair[0].y+pair[0].height<=pair[1].y||pair[1].y+pair[1].height<=pair[0].y);
// A disc never covers another record's token, nor leaves the stage or covers a control.
assert.equal(placeNeuralLabels([lone,{id:'t',x:300,y:240,radius:12,width:80,height:28,minor:true}],800,500)[0].inside,false);
assert.equal(placeNeuralLabels([{...lone,x:30}],800,500)[0]?.inside??false,false);
assert.equal(placeNeuralLabels([lone],800,500,[{x:250,y:150,width:20,height:20}])[0]?.inside??false,false);
// A record with no disc is placed as before.
assert.equal(placeNeuralLabels([{...lone,disc:undefined}],800,500)[0].inside,false);
// A picture known not to exist is recorded once, its listeners hear of it once for a burst, and the list is bounded.
const version=missingPicturesVersion();let heard=0;const stop=subscribeMissingPictures(()=>{heard++;});
assert.equal(pictureMissing('record:a'),false);
notePictureMissing('record:a');notePictureMissing('record:b');notePictureMissing('record:a');
assert.equal(pictureMissing('record:a'),true);assert.equal(missingPicturesVersion(),version,'listeners wait for the burst to end');
await new Promise(resolve=>setTimeout(resolve,200));
assert.equal(heard,1);assert.equal(missingPicturesVersion(),version+1);
for(let i=0;i<MISSING_PICTURES_KEPT;i++)notePictureMissing('bulk:'+i);
assert.equal(pictureMissing('record:a'),false,'the oldest entries leave a full list');assert.equal(pictureMissing('bulk:'+(MISSING_PICTURES_KEPT-1)),true);
await new Promise(resolve=>setTimeout(resolve,200));stop();
console.log('neural name discs ok');
