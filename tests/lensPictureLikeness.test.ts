import assert from 'node:assert/strict';
import sharp from 'sharp';
import {ALIGN_EDGE,alignPictures,raster} from '../src/features/lens/server/pictureLikeness';

/** Whether one picture is another one, with drawn pictures. The owner saw a dark, soft photograph called "the same
 * picture, cut smaller" as a press photo of a person, a screenshot and a portrait (21 Dec 2026): their light and shade
 * agreed, their edges did not. */
async function scene(seed:number,width=960,height=640){
 let value=seed*7919+13;const next=()=>{value=(value*1103515245+12345)&0x7fffffff;return value/0x7fffffff;};
 const color=()=>`rgb(${Math.round(next()*230)},${Math.round(next()*230)},${Math.round(next()*230)})`;
 let shapes=`<rect width="${width}" height="${height}" fill="${color()}"/>`;
 for(let index=0;index<40;index++)shapes+=`<rect x="${next()*width*.95}" y="${next()*height*.95}" width="${20+next()*180}" height="${20+next()*160}" fill="${color()}"/>`;
 return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes}</svg>`)).jpeg({quality:90}).toBuffer();
}
/** Light that falls off over a wall, with `over` drawn on it. */
const wall=(over:string,light='#9a8b78')=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><defs><radialGradient id="g" cx=".3" cy=".35" r=".9"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="#0c0906"/></radialGradient></defs><rect width="900" height="600" fill="url(#g)"/>${over}</svg>`)).jpeg({quality:88}).toBuffer();
const look=async(picture:Buffer)=>(await raster(picture,ALIGN_EDGE,true))!;

const place=await scene(3),yours=await look(place);
const cut=await sharp(place).extract({left:180,top:90,width:560,height:400}).resize(420).jpeg({quality:60}).toBuffer();
assert.equal(alignPictures(yours,await look(cut))?.kind,'cut');
assert.equal(alignPictures(await look(cut),yours)?.kind,'part');
assert.equal(alignPictures(yours,await look(await sharp(place).resize(300).greyscale().jpeg({quality:50}).toBuffer()))?.colors,'removed');
assert.equal(alignPictures(yours,await look(await scene(4))),null);

// The same light on two walls with different things on them: light and shade agree, the things do not.
const faces=Array.from({length:7},(_,index)=>`<circle cx="${120+index*110}" cy="${180+index%3*120}" r="26" fill="#6d5f50" opacity=".5"/>`).join('');
const words=Array.from({length:9},(_,index)=>`<rect x="${70+index*88}" y="${120+index%4*96}" width="62" height="13" fill="#59503f" opacity=".6"/>`).join('');
const empty=await look(await wall('')),withFaces=await look(await wall(faces)),withWords=await look(await wall(words,'#a39684'));
assert.equal(alignPictures(empty,withFaces),null,'a picture without edges is not called the same as one that has them');
assert.equal(alignPictures(empty,withWords),null);
assert.equal(alignPictures(withFaces,withWords),null);
const clear=await wall(faces.replaceAll('opacity=".5"','').replaceAll('#6d5f50','#efe3cf'));
assert.equal(alignPictures(await look(clear),await look(await sharp(clear).resize(500).jpeg({quality:55}).toBuffer()))?.kind,'whole','a soft picture with clear things on it is found again');
assert.equal(alignPictures(await look(clear),withWords),null);
// Two pictures that share one hard line down the middle, as wallpapers with a day and a night half do.
const halves=(over:string)=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="450" height="600" fill="#e9ecf5"/><rect x="450" width="450" height="600" fill="#0b2a4d"/>${over}</svg>`)).jpeg({quality:88}).toBuffer();
const arcs=await look(await halves('<circle cx="640" cy="620" r="300" fill="none" stroke="#1b4a7d" stroke-width="6"/>')),waves=await look(await halves('<path d="M0 420Q240 300 450 180" fill="none" stroke="#cfd6ea" stroke-width="7"/>'));
assert.equal(alignPictures(arcs,waves),null,'one shared line is not the same picture');
console.log('lensPictureLikeness ok');
