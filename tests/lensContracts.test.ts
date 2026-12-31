import assert from 'node:assert/strict';
import {boxOverlap,clampBox,distanceMetres,hashDistance,isWhole,lensBoxSchema,lensCloseness,lensPlaces,lensReadingSchema,snapBox,sortMatches,WHOLE_PICTURE,type LensMatch} from '../src/features/lens/contracts/lens';
import {parseBuildPicture,parseHandedPictures} from '../src/shared/lensLaunch';

// Boxes are fractions from the top-left corner.
assert.equal(boxOverlap([0,0,1,1],[0,0,1,1]),1);
assert.equal(boxOverlap([0,0,.5,.5],[.5,.5,.5,.5]),0,'touching corners do not overlap');
assert.ok(Math.abs(boxOverlap([0,0,.5,1],[.25,0,.5,1])-1/3)<1e-9);
assert.deepEqual(snapBox([.2,.1,.4,.7],[{box:[.22,.08,.4,.74]},{box:[.8,.8,.1,.1]}]),[.22,.08,.4,.74],'a loose model box takes the measured edges of the same subject');
assert.deepEqual(snapBox([.0,.0,.1,.1],[{box:[.6,.6,.3,.3]}]),[0,0,.1,.1],'and stays where no measured subject overlaps');
assert.deepEqual(clampBox([-.2,.9,1.4,.5]),[0,.9,1,.1],'a dragged region stays inside the picture');
assert.equal(lensBoxSchema.safeParse([.9,.9,.3,.3]).success,false);
assert.ok(isWhole(lensBoxSchema.parse([0,0,1,1])));

assert.equal(hashDistance('0000000000000000','000000000000000f'),4);
assert.equal(hashDistance('0000000000000000','bad'),undefined);
assert.equal(lensCloseness({distance:.46}),'very close');assert.equal(lensCloseness({distance:.66}),'close');assert.equal(lensCloseness({distance:.89}),'loose');assert.equal(lensCloseness({distance:1.05}),'different');
assert.equal(lensCloseness({}),'unmeasured','no measurement is never called close');
assert.equal(lensCloseness({distance:.2,hashDistance:3}),'same','the same picture resized');
assert.equal(lensCloseness({distance:.8,hashDistance:3}),'loose','a hash collision alone is not the same picture');

const match=(id:string,extra:Partial<LensMatch>={}):LensMatch=>({id,source:'commons',title:id,...extra});
assert.deepEqual(sortMatches([match('far',{distance:.9}),match('none'),match('near',{distance:.2})]).map(item=>item.id),['near','far','none']);
assert.equal(sortMatches([match('a',{imageUrl:'https://x.test/p.jpg?w=1',distance:.9}),match('b',{imageUrl:'https://x.test/p.jpg?w=2',distance:.3,recordId:'r'})]).length,1,'one picture, one result');

// Places: reasons are joined, uncertain ones stay uncertain, and nothing is invented.
assert.deepEqual(lensPlaces(null,[],null),[]);
const places=lensPlaces({metadata:{gps:{lat:35.6595,lng:139.7005}}},[match('Shibuya Crossing',{lat:35.6596,lng:139.7006})],null,[
 match('one',{lat:35.6597,lng:139.7004,distance:.6}),match('two',{lat:35.6594,lng:139.7007,distance:.7}),match('loose',{lat:48.85,lng:2.29,distance:.95}),match('unmeasured',{lat:10,lng:10})]);
assert.equal(places.length,1,'the file, the choice and two photographs agree on one place; loose and unmeasured ones propose none');
assert.equal(places[0].basis,'file');assert.equal(places[0].evidence.length,4);
const separate=lensPlaces({metadata:{}},[],null,[match('a',{lat:1,lng:1,distance:.4}),match('b',{lat:20,lng:20,distance:.74})]);
assert.deepEqual(separate.map(item=>[item.basis,item.certainty]),[['likeness','likely'],['likeness','possible']]);
assert.ok(Math.abs(distanceMetres({lat:0,lng:0},{lat:0,lng:1})-111_195)<200);

// The model's reply: loose fields are narrowed, unusable ones fall back, and a missing place stays missing.
const reading=lensReadingSchema.parse({summary:'A fox.',subjects:[{box:[.3,.2,.4,.6],label:'Red fox',kind:'animal',certainty:'likely',why:'x',alternatives:[],queries:['red fox']},{box:[2,2,9,9],label:'Snow',kind:'weather',certainty:'certain',why:''}],place:null});
assert.deepEqual(reading.subjects[1].box,WHOLE_PICTURE);assert.equal(reading.subjects[1].kind,'other');assert.equal(reading.subjects[1].certainty,'possible');assert.equal(reading.place,null);
assert.equal(lensReadingSchema.safeParse({summary:'x',subjects:[],place:{candidates:[{name:'Nowhere',lat:200,lng:0,certainty:'sure'}]}}).success,false,'an impossible position is refused');

// A handed picture may only be one of this app's own picture addresses.
const id='12345678-1234-1234-1234-123456789abc';
assert.equal(parseHandedPictures([{url:`/api/lens/pictures/${id}/content?box=0.1,0.2,0.3,0.4&edge=900`,name:'p'}]).length,1);
assert.equal(parseHandedPictures([{url:'/api/workspace/originals/abc-1/content',name:'p'}]).length,1);
for(const url of ['https://evil.test/x.png','//evil.test/x','/api/config/keys','/api/lens/pictures/../../config/keys','/api/workspace/originals/a/../../keys/content'])assert.equal(parseHandedPictures([{url,name:'p'}]).length,0,url);
assert.equal(parseBuildPicture({url:`/api/lens/pictures/${id}/content`,name:'p'})?.request,'');
console.log('lensContracts ok');
