import assert from 'node:assert/strict';
import fs from 'node:fs';
import {LensPictures,pictureType} from '../src/features/lens/server/lensPictures';
import {VisionHelper} from '../src/features/lens/server/visionHelper';
import {commonsMatches,commonsNear,iNaturalistMatches,openverseMatches,referenceMatches,webDetection,wikipediaMatches} from '../src/features/lens/server/references';
import {memoryLikeness} from '../src/features/lens/server/lensRoutes';
import {lookUp,publicPage,readingFrom,webMatches} from '../src/features/lens/server/lookUp';
import {WHOLE_PICTURE,type LensPicture} from '../src/features/lens/contracts/lens';

const signal=()=>AbortSignal.timeout(20_000);
// Formats come from the bytes, never the name.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
assert.equal(pictureType(png),'image/png');
assert.equal(pictureType(Buffer.from([0xff,0xd8,0xff,0xe0,0,0,0,0,0,0,0,0])),'image/jpeg');
assert.equal(pictureType(Buffer.from('    ftypheic    ','latin1')),'image/heic');
assert.equal(pictureType(Buffer.from('    ftypavif    ','latin1')),'image/avif');
assert.equal(pictureType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),null,'a script-bearing format is not a picture');
assert.equal(pictureType(Buffer.from('MZ not a picture')),null);

const page=(body:unknown,init:ResponseInit={})=>({response:new Response(typeof body==='string'||body instanceof Uint8Array?body as BodyInit:JSON.stringify(body),{headers:{'content-type':'application/json'},...init}),finalUrl:'https://x.test/a.png'});
const noReader=new VisionHelper(()=>null);
const asked:string[]=[];
const pictures=new LensPictures(noReader,(async(url:string)=>{asked.push(url);if(url.includes('page'))return page('<html></html>',{headers:{'content-type':'text/html'}});if(url.includes('missing'))return page('',{status:404});if(url.includes('refused'))return page('',{status:403});return {...page(new Uint8Array(png)),finalUrl:url};}) as never);
const first=await pictures.add(png,'../../etc/a.png');
assert.equal(first.reader,false);assert.equal(first.name.includes('/'),false,'a path never becomes a name');
const repeated=await pictures.add(png,'again.png');
assert.notEqual(repeated.imageId,first.imageId,'two opens have independent lifetimes');
assert.equal(repeated.sha256,first.sha256);
const [privateOpen,urlOpen]=await Promise.all([
 pictures.add(png,'restricted.png',{originalId:'original-private',recordId:'record-private'}),
 pictures.addFromUrl('https://x.test/file.png?edition=2',signal(),'Public title')
]);
assert.equal(new Set([first.imageId,repeated.imageId,privateOpen.imageId,urlOpen.imageId]).size,4);
assert.equal(privateOpen.sha256,urlOpen.sha256);
assert.equal(first.recordId,undefined);
assert.equal(privateOpen.sourceUrl,undefined);
assert.equal(urlOpen.recordId,undefined);
assert.equal(urlOpen.originalId,undefined);
assert.equal(pictures.get(privateOpen.imageId).picture.originalId,'original-private');
assert.equal(pictures.get(urlOpen.imageId).picture.sourceUrl,'https://x.test/file.png?edition=2');
pictures.release(privateOpen.imageId);
assert.throws(()=>pictures.get(privateOpen.imageId),/no longer open/);
assert.equal(pictures.get(urlOpen.imageId).picture.sourceTitle,'Public title');
assert.equal(pictures.get(first.imageId).picture.sha256,privateOpen.sha256);
await assert.rejects(pictures.add(Buffer.from('hello there, not a picture'),'a.png'),/Lens reads JPEG/);
await assert.rejects(pictures.add(Buffer.alloc(0),'a.png'),/at most 32 MB/);
await assert.rejects(pictures.addFromUrl('file:///etc/passwd',signal()),/starts with https/);
await assert.rejects(pictures.addFromUrl('https://x.test/page',signal()),/a page, not a picture/);
await assert.rejects(pictures.addFromUrl('https://x.test/missing.png',signal()),/no picture at that address/);
await assert.rejects(pictures.addFromUrl('https://x.test/refused.png',signal()),/it answered 403/);
// A fetch that fails is told in plain words, never with the fetcher's internal text or a server error.
for(const [thrown,said,statusCode] of [['getaddrinfo ENOTFOUND localnews.invalid',/could not be reached/,422],['Refusing to fetch private or local network URLs',/only from public web addresses/,400]] as const)
 await assert.rejects(new LensPictures(noReader,(async()=>{throw Error(thrown);}) as never).addFromUrl('https://x.test/a.png',signal()),(error:Error&{statusCode?:number})=>said.test(error.message)&&error.statusCode===statusCode);
const cropped=await pictures.region(first.imageId,[.1,.1,.5,.5]);assert.equal(cropped.temporary,true,'a crop does not need the reader');assert.equal(pictureType(fs.readFileSync(cropped.file)),'image/jpeg');fs.rmSync(cropped.file);
await assert.rejects(pictures.region(first.imageId,[.1,.1,.5,.5],{cutout:true}),/not available on this computer/,'without a reader a cut-out is refused, not guessed');
assert.equal((await pictures.region(first.imageId,WHOLE_PICTURE)).temporary,false);
assert.deepEqual(await pictures.text(first.imageId),[]);
const unmeasured=await pictures.measure(first.imageId,WHOLE_PICTURE,[{id:'a',source:'commons',title:'A',imageUrl:'https://x.test/t.png'},{id:'b',source:'commons',title:'B'}],signal());
assert.equal(unmeasured.length,2,'nothing is dropped');assert.equal(unmeasured[0].distance,undefined);assert.match(unmeasured[0].thumb!,/^[0-9a-f]{40}$/);
pictures.release(first.imageId);assert.throws(()=>pictures.get(first.imageId),/no longer open/);
await pictures.close();

// Public reference sources: the operator's phrase is the only thing sent.
const source=(body:unknown)=>{const urls:string[]=[];return {urls,fetchUrl:(async(url:string)=>{urls.push(url);return page(body);}) as never};};
const wikipedia=source({query:{pages:[{pageid:2,index:2,title:'Second',fullurl:'https://en.wikipedia.org/wiki/Second'},{pageid:1,index:1,title:'Eiffel Tower',description:'Tower in Paris',fullurl:'https://en.wikipedia.org/wiki/Eiffel_Tower',thumbnail:{source:'https://upload.wikimedia.org/t.jpg'},coordinates:[{lat:48.8583,lon:2.2945}],pageprops:{wikibase_item:'Q243'}}]}});
const pages=await wikipediaMatches('Eiffel Tower',signal(),wikipedia.fetchUrl);
assert.deepEqual([pages[0].title,pages[0].qid,pages[0].lat,pages[0].lng],['Eiffel Tower','Q243',48.8583,2.2945]);assert.equal(pages[1].lat,undefined);
assert.match(wikipedia.urls[0],/gsrsearch=Eiffel\+Tower/);
const commons=source({query:{pages:[{pageid:9,index:1,title:'File:Tour_Eiffel.jpg',coordinates:[{lat:48.85,lon:2.29}],imageinfo:[{mime:'image/jpeg',thumburl:'https://t.jpg',descriptionurl:'https://commons.wikimedia.org/wiki/File:Tour_Eiffel.jpg',extmetadata:{LicenseShortName:{value:'CC BY-SA 4.0'},Artist:{value:'<a href="x">Ana</a>'}}}]},{pageid:10,index:2,title:'File:Plan.svg',imageinfo:[{mime:'image/svg+xml',thumburl:'https://t.png'}]}]}});
const photos=await commonsMatches('Eiffel',signal(),commons.fetchUrl);
assert.deepEqual(photos.map(item=>[item.title,item.licence,item.author]),[['Tour Eiffel','CC BY-SA 4.0','Ana']],'markup is removed and drawings are left out');
const near=source({query:{pages:[]}});await commonsNear({lat:1,lng:2},50_000,signal(),near.fetchUrl);assert.match(near.urls[0],/ggsradius=10000/,'the radius stays inside the source’s limit');
assert.equal((await openverseMatches('x',signal(),source({results:[{id:'1',title:'T',url:'https://live.staticflickr.com/1/2_b.jpg',thumbnail:'https://api.openverse.org/t',foreign_landing_url:'https://flickr.com/1',license:'by',license_version:'2.0'}]}).fetchUrl))[0].imageUrl,'https://live.staticflickr.com/1/2.jpg');
assert.match((await iNaturalistMatches('fox',signal(),source({results:[{id:42069,name:'Vulpes vulpes',preferred_common_name:'Red Fox',rank:'species',observations_count:164177,default_photo:{medium_url:'https://p.jpg',attribution:'(c) A'}}]}).fetchUrl))[0].detail!,/Vulpes vulpes · species · 164,177 sightings/);
const partial=await referenceMatches('fox',{},signal(),(async(url:string)=>{if(url.includes('openverse'))throw Error('down');return page(url.includes('wikipedia')?{query:{pages:[{pageid:1,title:'Fox',fullurl:'https://w'}]}}:{});}) as never);
assert.equal(partial.matches.length,1);assert.deepEqual(partial.failed.map(item=>item.source),['Openverse'],'one source failing is reported and the rest are shown');
await assert.rejects(referenceMatches('   ',{},signal()),/Enter what to look for/);

const detection=source({responses:[{webDetection:{bestGuessLabels:[{label:'eiffel tower'}],webEntities:[{description:'Eiffel Tower',score:1.2345}],pagesWithMatchingImages:[{url:'https://news.test/a',pageTitle:'A <b>story</b>',fullMatchingImages:[{url:'https://news.test/a.jpg'}]}],visuallySimilarImages:[{url:'https://img.test/b.jpg'}]},landmarkAnnotations:[{mid:'/m/1',description:'Eiffel Tower',score:.91,locations:[{latLng:{latitude:48.85,longitude:2.29}}]}]}]});
const web=await webDetection(png,'secret-key',signal(),detection.fetchUrl);
assert.deepEqual(web.matches.map(item=>item.relation),['same picture','similar','same subject']);assert.equal(web.matches[0].title,'A story');assert.equal(web.matches[2].lat,48.85);assert.equal(web.entities[0].score,1.23);
assert.equal(detection.urls.some(url=>url.includes('secret-key')),false,'the key is never in an address');
await assert.rejects(webDetection(png,'k',signal(),(async()=>page({error:{message:'API key not valid. Please pass a valid API key.'}},{status:400})) as never),/Google refused the key/);

// The model's replies.
const picture={imageId:'i',subjects:[{box:[.22,.08,.4,.74],kind:'subject',confidence:.9}],labels:[],codes:[],people:0,metadata:{}} as unknown as LensPicture;
const answer=JSON.stringify({summary:'A tower.',subjects:[{box:[.2,.1,.4,.7],label:'Eiffel Tower',kind:'landmark',certainty:'sure',why:'lattice',queries:[]}],place:{candidates:[{name:'Paris',lat:48.8583,lng:2.2945,radiusKm:1,certainty:'sure',evidence:['The tower']}],cues:[]}});
const read=readingFrom('```json\n'+answer+'\n```',picture,WHOLE_PICTURE);
assert.deepEqual(read.subjects[0].box,[.22,.08,.4,.74],'measured edges replace the loose box');assert.deepEqual(read.subjects[0].queries,['Eiffel Tower']);
assert.throws(()=>readingFrom('I cannot help',picture,WHOLE_PICTURE),/did not return a usable reading/);
for(const bad of ['http://localhost/x','http://127.0.0.1/x','https://user:pw@x.test/','ftp://x.test/a','https://router.local/','not a url','https://10.0.0.4/'])assert.equal(publicPage(bad),null,bad);
const found=webMatches(JSON.stringify({answer:'Seen.',matches:[{title:'A',url:'https://a.test/x#part',relation:'same picture'},{title:'A again',url:'https://a.test/x',relation:'similar'},{title:'Local',url:'http://localhost:3000/',relation:'similar'}]}))!;
assert.deepEqual(found.matches.map(item=>item.url),['https://a.test/x'],'one entry per public page');assert.equal(webMatches('no json'),null);

// A look-up: isolated turns, the picture first, web search only when asked, every stage from a real event.
const runs:any[]=[];
const engine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'luna',name:'Luna',efforts:['low']}]}),run:async(input:any)=>{runs.push(input);if(input.allowNativeWebSearch){input.onNativeWebSearch({id:'s',summary:'Search',state:'running'});input.onNativeWebSearch({id:'s',summary:'Search · eiffel tower',state:'completed'});input.onNativeWebSearch({id:'s',summary:'Search · eiffel tower',state:'completed'});return JSON.stringify({answer:'It is.',matches:[{title:'P',url:'https://p.test/a',why:'w',relation:'same subject'}]});}return answer;}} as never;
const shelf=new LensPictures(noReader,(async()=>{throw Error('offline');}) as never),open=await shelf.add(png,'p.png'),events:any[]=[];
await lookUp({imageId:open.imageId,box:WHOLE_PICTURE,model:'luna',effort:'low',web:true,note:'seen in May'},{pictures:shelf,engine,emit:event=>events.push(event),signal:signal(),page:(async()=>({text:'',coverage:'',image:'https://p.test/a.jpg'})) as never});
assert.deepEqual(events.map(event=>event.type),['stage','reading','stage','search','stage','web']);
assert.equal(events[3].query,'Search · eiffel tower','each search is reported once, when it finished');
assert.equal(events[5].matches[0].imageUrl,'https://p.test/a.jpg','the page’s own picture, not one the model names');
assert.deepEqual(runs.map(run=>[run.capabilityProfile,run.allowNativeWebSearch||false,run.tools.length,run.allowNativeExperts,run.attachments.length]),[['image-lookup',false,0,false,1],['image-lookup',true,0,false,1]]);
assert.equal(/gps|latitude/i.test(runs[0].prompt),false,'the file’s position is not given to the model, so its place is its own reading');
runs.length=0;events.length=0;
await lookUp({imageId:open.imageId,box:WHOLE_PICTURE,model:'luna',web:false,note:''},{pictures:shelf,engine,emit:event=>events.push(event),signal:signal()});
assert.equal(runs.length,1);assert.deepEqual(events.map(event=>event.type),['stage','reading']);
await assert.rejects(lookUp({imageId:open.imageId,box:WHOLE_PICTURE,model:'other',web:false,note:''},{pictures:shelf,engine,emit(){},signal:signal()}),/not in the current Codex catalog/);
for(const allowed of [0,1]){
 runs.length=0;
 await assert.rejects(lookUp({imageId:open.imageId,box:WHOLE_PICTURE,model:'luna',web:true,note:''},{
  pictures:shelf,engine,emit(){},signal:signal(),authorize:()=>{if(runs.length>=allowed)throw Error('permission changed');}
 }),/permission changed/);
 assert.equal(runs.length,allowed,'recheck access between reading the image and web dispatch');
}
await shelf.close();

// What in Memory looks like the picture: pictures only. A record's text alone put market snapshots and activity records
// beside a photograph (owner, 19 Dec 2026).
const hit=(id:string,subtype:string,metadata:Record<string,unknown>={},locator:Record<string,unknown>={})=>({object:{id,kind:'evidence',subtype,displayLabel:id,metadata},score:1,lanes:['meaning'],matches:[{modality:'image',locator,score:.4}]});
const asks:any[]=[];
const likeness=(lane:string)=>memoryLikeness((async(input:any)=>{asks.push(input);return {lanes:{meaning:lane},hits:
  [hit('saved','research_picture',{}, {originalId:'o1'}),hit('odd','market_workspace_snapshot'),hit('activity','activity_record'),hit('near','news_article',{imageUrl:'https://p.test/near.jpg',publisher:'The Paper',canonicalRevisionId:'r'})]};}) as never,
 async matches=>matches.map(match=>match.recordId==='near'?{...match,distance:.6}:match),{image:new Uint8Array(png),mimeType:'image/png'},signal());
const alike=await likeness('used');
assert.deepEqual(alike.matches.map(match=>match.recordId),['near','saved'],'only records with a picture can look like one');
assert.equal(alike.matches[0].detail,'Article · The Paper','a readable kind, never a storage name');
assert.equal(/_/.test(alike.matches.map(match=>match.detail).join(' ')),false);
assert.deepEqual(asks.map(ask=>ask.modalities),[['image','video']],'text passages are not asked');
assert.deepEqual(await likeness('off'),{matches:[],state:'off'});

// The native reader is built with the app and never downloads a model.
assert.match(fs.readFileSync('desktop/build.mjs','utf8'),/buildVision\.mjs/);
const swift=fs.readFileSync('desktop/vision/Vision.swift','utf8');
assert.doesNotMatch(swift,/URLSession|http:\/\/|https:\/\//,'the reader has no network');
assert.doesNotMatch(swift,/VNDetectFaceLandmarks|VNGenerateFaceprint|faceCaptureQuality/i,'faces are counted, never described');
console.log('lensServer ok');
process.exit(0);
