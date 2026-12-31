import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import express from 'express';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {NewsPhotoStore} from '../src/platform/memory/server/newsPhotos';
import {KeptPictures} from '../src/features/lens/server/keptPictures';
import {LensPictures} from '../src/features/lens/server/lensPictures';
import {VisionHelper} from '../src/features/lens/server/visionHelper';
import {registerLensRoutes} from '../src/features/lens/server/lensRoutes';
import {lensCloseness} from '../src/features/lens/contracts/lens';

/** The whole path with a synthetic Memory: pictures drawn here, stories admitted by the real store, photos in the real
 * table, and the Lens routes over HTTP. GODS_EYE_VISION_HELPER adds the Mac reader; without it the plain path is checked. */
/** A drawn scene: shapes from a seed, so two seeds are two different places. */
async function scene(seed:number,width=960,height=640){
 let value=seed*7919+13;const next=()=>{value=(value*1103515245+12345)&0x7fffffff;return value/0x7fffffff;};
 const color=()=>`rgb(${Math.round(next()*230)},${Math.round(next()*230)},${Math.round(next()*230)})`;
 let shapes=`<rect width="${width}" height="${height}" fill="${color()}"/>`;
 for(let index=0;index<34;index++)shapes+=next()>.5?`<rect x="${next()*width*.95}" y="${next()*height*.95}" width="${20+next()*210}" height="${20+next()*190}" fill="${color()}"/>`:`<circle cx="${next()*width}" cy="${next()*height}" r="${12+next()*90}" fill="${color()}"/>`;
 return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes}</svg>`)).jpeg({quality:90}).toBuffer();
}
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lens-kept-')),file=path.join(folder,'memory.sqlite'),store=new IntelRuntimeStore(file),db=new Database(file);
db.pragma('foreign_keys = ON');
const helper=new VisionHelper(process.env.GODS_EYE_VISION_HELPER?undefined:()=>null),photos=new NewsPhotoStore(db);
const place=await scene(1),saved=await scene(5),savedSha=(await import('node:crypto')).createHash('sha256').update(saved).digest('hex');
try{
 const story=async(id:string,publisher:string,publishedAt:string,picture:Buffer)=>{
  const observed=store.ingestCanonicalNewsObservation({provider:'global-feed',producerId:'fixture-lens',externalId:id,url:'https://example.org/'+id,title:'Synthetic report '+id,summary:'Synthetic',content:'Synthetic body',publisher,publishedAt,imageUrl:`https://example.org/${id}.jpg`,topic:'world',metadata:{publisherDisplayName:publisher}} as any) as any;
  const revisionId=observed.revision?.id||observed.revisionId,meta=await sharp(picture).metadata();
  photos.save({revisionId,sourceUrl:`https://example.org/${id}.jpg`,sourceMime:'image/jpeg',sourceBytes:picture.length,sourceWidth:meta.width!,sourceHeight:meta.height!,mime:`image/${meta.format==='heif'?'avif':meta.format}`,width:meta.width!,height:meta.height!,data:picture,encoder:'fixture'});
  return revisionId as string;
 };
 // The same photograph: a smaller cut without its colors in one story, the same copy in a later story, and other pictures.
 const cut=await sharp(place).extract({left:110,top:40,width:600,height:430}).resize(420).greyscale().jpeg({quality:72}).toBuffer();
 await story('first-use','City Ledger','2026-12-04T09:00:00Z',cut);
 await story('second-use','Harbor Post','2026-12-06T09:00:00Z',cut);
 await story('other-place','City Ledger','2026-12-05T09:00:00Z',await scene(2));
 await story('third-place','City Ledger','2026-12-05T10:00:00Z',await sharp(await scene(3)).avif({quality:55}).toBuffer());
 const originals=[{id:'original-1',name:'Saved drawing.jpg',mimeType:'image/jpeg',bytes:saved.length,sha256:savedSha,createdAt:'2026-12-09T10:00:00Z'}];
 const make=()=>new KeptPictures({db:()=>db,originals:async()=>originals,original:async()=>saved},helper,{directory:path.join(folder,'looks')});
 const kept=make(),pictures=new LensPictures(helper),app=express();
 const open=(_req:unknown,_res:unknown,next:()=>void)=>next();
 registerLensRoutes(app,{memory:()=>store.lensMemoryOwner(),read:open as never,mutate:open as never,getEnv:()=>'',engine:()=>{throw Error('A model was started.');},pictures,kept,memorySearch:(async()=>({lanes:{meaning:'off'},hits:[]})) as never});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${(server.address() as {port:number}).port}/api/lens`;
 const post=async(where:string,body:unknown)=>{const answer=await fetch(base+where,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:answer.status,body:await answer.json() as any};};
 const add=async(bytes:Buffer,name:string)=>await (await fetch(`${base}/pictures?name=${name}`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:new Uint8Array(bytes)})).json() as any;
 try{
  // Status and progress are cheap reads. Neither starts a helper nor lists or measures retained pictures.
  let refreshes=0,warms=0;
  const refresh=kept.refresh.bind(kept),warm=helper.warm.bind(helper);
  kept.refresh=()=>{refreshes++;return refresh();};helper.warm=()=>{warms++;};
  for(let i=0;i<3;i++){
   assert.equal((await fetch(`${base}/status`)).status,200);
   assert.deepEqual(await (await fetch(`${base}/memory/progress`)).json(),{compared:0,total:0,reading:false});
  }
  assert.equal(refreshes,0);assert.equal(warms,0);
  helper.warm=warm;
  await kept.refresh();
  assert.deepEqual(kept.progress(),{compared:4,total:4,reading:false},'one look per picture, not per story');

  const mine=await add(place,'place.jpg'),found=await post(`/pictures/${mine.imageId}/memory`,{});
  assert.equal(found.status,200);
  const afterInitial=refreshes;
  const final=await post(`/pictures/${mine.imageId}/memory`,{refresh:false});
  assert.equal(final.status,200);assert.equal(refreshes,afterInitial,'the final comparison uses the completed scan');
  assert.deepEqual(final.body.matches,found.body.matches);
  const [best]=found.body.matches;
  assert.equal(best.alignment.kind,'cut','the kept picture is a smaller cut of mine');assert.equal(best.alignment.colors,'removed');
  const expected=[110/960,40/640,600/960,430/640];best.alignment.box.forEach((value:number,index:number)=>assert.ok(Math.abs(value-expected[index])<.02,`the place of the cut, part ${index}: ${value}`));
  assert.equal(lensCloseness(best),'same');
  assert.deepEqual(best.uses.map((use:any)=>[use.kind,use.by,use.date?.slice(0,10)]),[['story','City Ledger','2026-12-04'],['story','Harbor Post','2026-12-06']],'both stories that used it, earliest first');
  assert.equal(best.url,'https://example.org/first-use');
  assert.equal(found.body.matches.filter((match:any)=>match.alignment).length,1,'no other picture is called the same');
  assert.deepEqual(found.body.compared,{compared:4,total:4,reading:false});assert.equal(found.body.same,null);
  const card=await fetch(`${base}/kept/${best.id.slice(5)}/content`);assert.equal(card.status,200);assert.match(card.headers.get('content-type')!,/^image\//);
  assert.equal((await fetch(`${base}/kept/${'0'.repeat(24)}/content`)).status,404);
  // A page of matches outlives the measured looks (let go after quiet minutes, or at a restart): its pictures still show.
  // The first use after an update: the system prepares the Mac reader for the new app (15 s, 21 Dec 2026). The look-up goes
  // on without it, still finds the same picture, and says that it is not finished, so the view asks again.
  fs.cpSync(path.join(folder,'looks'),path.join(folder,'slow-looks'),{recursive:true});
  for(const name of fs.readdirSync(path.join(folder,'slow-looks')))fs.renameSync(path.join(folder,'slow-looks',name),path.join(folder,'slow-looks','kept-looks-mac.bin'));
  let ready:(value:{results:[]})=>void=()=>{};const slow=new KeptPictures({db:()=>db,originals:async()=>originals,original:async()=>saved},{available:true,ask:()=>new Promise(resolve=>{ready=resolve as never;})} as never,{directory:path.join(folder,'slow-looks')});
  await slow.refresh();const began=performance.now(),early=await slow.compare(place,'',AbortSignal.timeout(20_000));
  assert.ok(performance.now()-began<8_000,'it does not wait for the reader');
  assert.equal(early[0]?.alignment?.kind,'cut');assert.equal(slow.progress().reading,true,'not finished');
  ready({results:[]});await new Promise(resolve=>setTimeout(resolve,20));assert.equal(slow.progress().reading,false);slow.close();
  const fresh=make(),key=best.id.slice(5),photo=await fresh.picture(key,false);
  assert.ok(photo&&/^image\//.test(photo.mime),'a kept photo is found without the measured looks');
  const savedPicture=await fresh.picture(savedSha.slice(0,24),true);
  assert.ok(savedPicture&&savedPicture.bytes.length>0,'a saved file is found without the measured looks');fresh.close();

  // Only a part of the picture, the other way round: mine is a cut of the saved file.
  const part=await add(await sharp(saved).extract({left:300,top:120,width:420,height:330}).jpeg({quality:80}).toBuffer(),'part.jpg'),inFile=(await post(`/pictures/${part.imageId}/memory`,{})).body.matches[0];
  assert.deepEqual([inFile.alignment.kind,inFile.originalId,inFile.uses[0].kind],['part','original-1','saved']);
  // A chosen region of a picture is compared on its own.
  const region=(await post(`/pictures/${mine.imageId}/memory`,{box:[.15,.1,.5,.5]})).body.matches[0];
  assert.equal(region?.alignment?.kind,'part','the region stands in the kept cut');

  // The very file that is saved: it is named, and is not a match of itself.
  const again=await add(saved,'again.jpg'),self=(await post(`/pictures/${again.imageId}/memory`,{})).body;
  assert.deepEqual([self.same.originalId,self.matches.filter((match:any)=>match.alignment).length],['original-1',0]);
  // Nothing matches: an empty answer with what was compared, never a guess.
  const unknown=await add(await scene(9),'unknown.jpg'),none=(await post(`/pictures/${unknown.imageId}/memory`,{})).body;
  assert.equal(none.matches.filter((match:any)=>match.alignment).length,0);assert.equal(none.compared.compared,4);
  if(!helper.available)assert.deepEqual(none.matches,[]);

  // Rebuildable: a second owner reads the file; a removed photo is dropped; a new one is measured.
  const second=make();db.prepare("DELETE FROM intel_news_revision_photos WHERE source_url LIKE '%other-place%'").run();photos.removeUnused();
  await story('late','Harbor Post','2026-12-10T09:00:00Z',await scene(4));
  await second.refresh();assert.equal(second.progress().compared,4);
  assert.equal((await second.compare(await sharp(await scene(4)).resize(300).toBuffer(),'',AbortSignal.timeout(20_000)))[0].uses![0].by,'Harbor Post');
  assert.equal((await second.compare(await scene(2),'',AbortSignal.timeout(20_000))).filter(match=>match.alignment).length,0);second.close();
  // A cached likeness or residual photo row must never authorize a later
  // read when its actual article editions lose the image.
  db.prepare("DELETE FROM intel_news_revision_photos WHERE substr(photo_sha256,1,24)=?").run(key);
  assert.equal((await fetch(base+'/kept/'+key+'/content')).status,404);
  assert.equal(kept.current(best),false);
  Object.assign(originals[0],{trashedAt:new Date().toISOString()});
  assert.equal(await kept.picture(savedSha.slice(0,24),true),null);
 }finally{server.close();kept.close();await pictures.close();}
}finally{db.close();(store as any).close?.();fs.rmSync(folder,{recursive:true,force:true});}
console.log(`Lens finds kept pictures by how they look, ${helper.available?'with':'without'} the Mac reader.`);
