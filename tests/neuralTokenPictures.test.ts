import assert from 'node:assert/strict';
import {pictureCrop,signCell,FIRST_PICTURE_CELL,ATLAS_CELLS} from '../src/features/neural-map/ui/neuralTokenAtlas';
import {neuralNodePicture} from '../src/features/neural-map/ui/neuralNodePictures';
import {pictureFromClaims,WikidataPictureNames,readRecordPicture} from '../src/features/neural-map/server/neuralPictureRoutes';
import {crowdedSmallestPx,CROWDED_SMALLEST_PX,TOKEN_SIZE} from '../src/features/neural-map/ui/neuralNodeTokens';

// Owner, 12 Dec 2026: each node shows a picture of its own record, "cropped and aligned properly".
const inside=(box:{x:number;y:number;width:number;height:number},w:number,h:number)=>box.x>=0&&box.y>=0&&box.x+box.width<=w&&box.y+box.height<=h;
// A face in a wide news photo: the square is around it, the face a little above the middle and whole.
const face={x:700,y:180,width:120,height:150};
const around=pictureCrop(1600,900,[face]);
assert.equal(around.width,around.height,'a square');
assert.ok(inside(around,1600,900),'inside the picture');
assert.ok(around.x<=face.x&&around.x+around.width>=face.x+face.width&&around.y<=face.y&&around.y+around.height>=face.y+face.height,'the whole face is inside');
const faceMiddle=face.y+face.height/2-around.y;
assert.ok(faceMiddle/around.height>.35&&faceMiddle/around.height<.5,'the face sits a little above the middle');
assert.ok(Math.abs(face.x+face.width/2-(around.x+around.width/2))<2,'centred across');
// A small face in a wide news photo still fills the token as a portrait: about 2.4 face widths, not a third of the photo.
const small=pictureCrop(480,360,[{x:166,y:152,width:28,height:28}]);
assert.ok(28/small.width>.38&&28/small.width<.45,'a small face is about two fifths of the token');
assert.ok(pictureCrop(480,360,[{x:200,y:150,width:8,height:8}]).width===44,'a tiny face is enlarged at most about twice');
// A face near the picture's edge: the square stays inside the picture and keeps the face.
const edge=pictureCrop(1000,600,[{x:930,y:20,width:60,height:70}]);
assert.ok(inside(edge,1000,600)&&edge.x+edge.width>=990&&edge.y<=20,'kept inside the picture, face included');
// A group: every face of a similar size is inside; a tiny face in the background does not widen the crop.
const group=pictureCrop(1600,900,[{x:400,y:200,width:100,height:120},{x:620,y:210,width:90,height:110},{x:1500,y:50,width:20,height:24}]);
assert.ok(group.x<=400&&group.x+group.width>=710,'both main faces are inside');
assert.ok(group.x+group.width<1500,'a small background face does not set the crop');
// No face: a tall portrait keeps the top (the head); any other picture its middle.
assert.deepEqual(pictureCrop(600,900,[],true),{x:0,y:36,width:600,height:600});
assert.deepEqual(pictureCrop(1600,900,[]),{x:350,y:0,width:900,height:900});
assert.deepEqual(pictureCrop(600,900,[]),{x:0,y:150,width:600,height:600},'a tall picture that is not a portrait keeps its middle');

// Type signs come first in the texture; pictures use the rest.
assert.equal(signCell('person'),0);
assert.ok(FIRST_PICTURE_CELL>signCell('other')&&ATLAS_CELLS-FIRST_PICTURE_CELL>=240);

// Where a token's picture comes from.
const article={id:'a',name:'Headline',type:'document',description:'',createdAt:0,updatedAt:0,metadata:{canonicalObjectId:'obj_article',imageUrl:'https://news.example/photo.jpg',url:'https://news.example/story'}} as any;
const own=neuralNodePicture(article,'source');
assert.equal(own?.kind,'photo');assert.ok(own?.url.startsWith('/api/connectors/research/image?url='),'its own media, through the image proxy');
assert.equal(neuralNodePicture({...article,metadata:{...article.metadata,sensitivity:'private'}},'source'),null,'a private record shows no picture');
const person={id:'p',name:'A Person',type:'person',description:'',createdAt:0,updatedAt:0,metadata:{canonicalObjectId:'obj_person',identifiers:{wikidata:'Q42'}}} as any;
const named=neuralNodePicture(person,'person');
assert.deepEqual([named?.key,named?.resolve,named?.portrait],['record:obj_person',true,true],'a person with a Wikidata item: the record picture route');
assert.equal(neuralNodePicture({...person,metadata:{canonicalObjectId:'obj_person'}},'person'),null,'a person naming no item keeps the sign: no picture is guessed from a name');
assert.equal(neuralNodePicture({...person,type:'topic',metadata:{canonicalObjectId:'obj_topic',identifiers:{wikidata:'Q1'}}},'topic'),null,'a topic keeps its sign');
const place={id:'g',name:'A Place',type:'place',description:'',createdAt:0,updatedAt:0,metadata:{canonicalObjectId:'obj_place',identifiers:{geonames:'123'}}} as any;
assert.equal(neuralNodePicture(place,'place')?.url,'/api/neural-map/records/picture/obj_place');

// The Wikidata item's own picture: P18 unless it is a signature or map; otherwise the logo (shown whole).
const claim=(value:string,rank='normal')=>({rank,mainsnak:{datavalue:{value}}});
assert.deepEqual(pictureFromClaims({P18:[claim('Portrait 2020.jpg')]}),{file:'Portrait 2020.jpg',kind:'photo'});
assert.deepEqual(pictureFromClaims({P18:[claim('Old.jpg'),claim('Preferred.jpg','preferred')]}),{file:'Preferred.jpg',kind:'photo'},'the preferred image first');
assert.deepEqual(pictureFromClaims({P18:[claim('X signature.png')],P154:[claim('X logo.svg')]}),{file:'X logo.svg',kind:'logo'});
assert.equal(pictureFromClaims({P18:[claim('Deprecated.jpg','deprecated')]}),null);
assert.equal(pictureFromClaims(undefined),null);

// Items are asked in one batch; the answers are kept, so a second ask makes no request.
const dir=(await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(),'neural-pictures-'));
const asked:string[]=[];
const names=new WikidataPictureNames({file:dir+'/names.json',fetchUrl:async(url)=>{asked.push(url);const ids=new URL(url).searchParams.get('ids')!.split('|');
 return new Response(JSON.stringify({entities:Object.fromEntries(ids.map(id=>[id,{claims:id==='Q1'?{P18:[claim('One.jpg')]}:{}}]))}),{status:200,headers:{'content-type':'application/json'}});}});
const [one,two]=await Promise.all([names.name('Q1'),names.name('Q2')]);
assert.deepEqual(one,{file:'One.jpg',kind:'photo'});assert.equal(two,null);
assert.equal(asked.length,1,'one request for both items');
assert.ok(asked[0].includes('action=wbgetentities')&&asked[0].includes('Q1%7CQ2'));
assert.deepEqual(await names.name('Q1'),{file:'One.jpg',kind:'photo'});assert.equal(asked.length,1,'kept: no second request');
const again=new WikidataPictureNames({file:dir+'/names.json',fetchUrl:async()=>{throw new Error('offline');}});
assert.deepEqual(await again.name('Q1'),{file:'One.jpg',kind:'photo'},'kept on disk across restarts');
assert.deepEqual(again.cachedName('Q1'),{file:'One.jpg',kind:'photo'});
assert.equal(again.cachedName('Q999'),undefined,'cache-only read of an unseen item schedules no request');
const keptPerson={id:'person-1',kind:'entity',subtype:'person',metadata:{},identifiers:{wikidata:'Q1'},sensitivity:'public',reviewStatus:'verified',quarantineStatus:'clear'};
const keptStore={getWorldMemoryObject:()=>keptPerson} as any;
const keptMeta={key:'0123456789abcdef0123',width:500,height:500,artist:'Photographer',licence:'CC BY',licenceUrl:'https://creativecommons.org/licenses/by/4.0/',pageUrl:'https://commons.wikimedia.org/wiki/File:One.jpg',attributionRequired:true};
let fills=0;const keptImages={cached:()=>keptMeta,ensure:()=>{fills++;throw Error('cache fill forbidden');}} as any;
assert.equal((await readRecordPicture(keptStore,keptImages,again,'person-1',undefined,undefined,true))?.state,'ready');
assert.equal((await readRecordPicture(keptStore,{...keptImages,cached:()=>null},again,'person-1',undefined,undefined,true))?.state,'none');
assert.equal((await readRecordPicture({...keptStore,getWorldMemoryObject:()=>({...keptPerson,sensitivity:'internal'})},keptImages,again,'person-1',undefined,undefined,true))?.state,'none');
assert.equal((await readRecordPicture({...keptStore,getWorldMemoryObject:()=>({...keptPerson,subtype:'organization'})},keptImages,again,'person-1',undefined,undefined,true))?.state,'none','portrait is not an organization logo');
assert.equal(fills,0);
assert.equal(await again.name('Q9'),undefined,'Wikidata unreachable: no answer, not "no picture"');
// Intake off (World Map's dataset switch): kept answers serve; nothing new is asked.
let offAsked=0;const off=new WikidataPictureNames({file:dir+'/names.json',allowed:()=>false,fetchUrl:async()=>{offAsked++;throw new Error('asked');}});
assert.deepEqual(await off.name('Q1'),{file:'One.jpg',kind:'photo'},'kept answer while lookups are off');
assert.equal(await off.name('Q7'),undefined);assert.equal(offAsked,0,'no request while lookups are off');assert.equal(off.asking(),false);
(await import('node:fs')).rmSync(dir,{recursive:true,force:true});
// A crowded view draws smaller tokens so they keep clear of each other; a spread one keeps the usual size.
const lattice=(step:number,side=10)=>Float32Array.from({length:side*side*2},(_,i)=>(i%2?Math.floor(i/2/side):Math.floor(i/2)%side)*step+20);
assert.equal(crowdedSmallestPx(lattice(100),100),TOKEN_SIZE.smallestPx,'spread records keep the usual smallest radius');
const tight=crowdedSmallestPx(lattice(30),100);
assert.ok(Math.abs(tight-30/2.6)<1e-6,'30 px apart: a radius that leaves a gap of 0.6 radius');
assert.ok(2*tight*1.3<=30+1e-6,'two tokens 30 px apart do not touch');
assert.equal(crowdedSmallestPx(lattice(4),100),CROWDED_SMALLEST_PX,'never below the floor');
const few=lattice(100);for(let i=0;i<10;i++){few[i*4+2]=few[i*4]+6;few[i*4+3]=few[i*4+1];}
assert.equal(crowdedSmallestPx(few,100),TOKEN_SIZE.smallestPx,'a few close pairs do not shrink every token');
const hidden=lattice(20);for(let i=1;i<100;i++){hidden[i*2]=NaN;}
assert.equal(crowdedSmallestPx(hidden,100),TOKEN_SIZE.smallestPx,'records off the view do not count');
console.log('neural token pictures ok');
