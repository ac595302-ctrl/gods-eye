import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {jpegQuality,readPictureFile} from '../src/features/lens/server/pictureFileFacts';

/** Made-up files only: nothing here is a real photograph. */
const sharp=createRequire(import.meta.url)('sharp') as typeof import('sharp').default;
const plain=(width=64,height=48)=>sharp({create:{width,height,channels:3,background:'#8090a0'}});
const value=(file:ReturnType<typeof readPictureFile>,name:string)=>file.fields.find(field=>field.name===name)?.value;
const has=(file:ReturnType<typeof readPictureFile>,text:RegExp)=>file.findings.find(item=>text.test(item.title));
/** A TIFF block with an EXIF and a GPS directory, little-endian. */
function exif(main:Array<[number,number,number,Buffer|number]>,photo:Array<[number,number,number,Buffer|number]>,gps:Array<[number,number,number,Buffer|number]>){
 const parts:Buffer[]=[];let end=8;const place=(data:Buffer)=>{const at=end;parts.push(data);end+=data.length;if(end%2){parts.push(Buffer.alloc(1));end++;}return at;};
 const directory=(rows:Array<[number,number,number,Buffer|number]>)=>{const table=Buffer.alloc(2+rows.length*12+4);table.writeUInt16LE(rows.length,0);rows.forEach(([tag,type,count,data],index)=>{const at=2+index*12;table.writeUInt16LE(tag,at);table.writeUInt16LE(type,at+2);table.writeUInt32LE(count,at+4);if(typeof data==='number')type===3?table.writeUInt16LE(data,at+8):table.writeUInt32LE(data,at+8);else if(data.length<=4)data.copy(table,at+8);else table.writeUInt32LE(place(data),at+8);});return place(table);};
 const photoAt=directory(photo),gpsAt=directory(gps),mainAt=directory([...main,[0x8769,4,1,photoAt],[0x8825,4,1,gpsAt]]);
 const head=Buffer.alloc(8);head.write('II*\0',0,'latin1');head.writeUInt32LE(mainAt,4);return Buffer.concat([head,...parts]);
}
const text=(value:string)=>Buffer.from(`${value}\0`),ratio=(...pairs:Array<[number,number]>)=>{const out=Buffer.alloc(pairs.length*8);pairs.forEach(([a,b],index)=>{out.writeUInt32LE(a,index*8);out.writeUInt32LE(b,index*8+4);});return out;};
const segment=(marker:number,body:Buffer)=>{const head=Buffer.from([0xff,marker,0,0]);head.writeUInt16BE(body.length+2,2);return Buffer.concat([head,body]);};
const insert=(jpeg:Buffer,...segments:Buffer[])=>Buffer.concat([jpeg.subarray(0,2),...segments,jpeg.subarray(2)]);
const camera=(offset='2024:05:01 14:20:30')=>exif([[0x010f,2,6,text('Maker')],[0x0110,2,8,text('Model 1')],[0x0132,2,20,text('2024:05:09 08:00:00')]],
 [[0x829a,5,1,ratio([1,250])],[0x829d,5,1,ratio([28,10])],[0x8827,3,1,200],[0x9003,2,20,text(offset)],[0xa431,2,7,text('SN-042')]],
 [[1,2,2,text('N')],[2,5,3,ratio([48,1],[51,1],[30,1])],[3,2,2,text('E')],[4,5,3,ratio([2,1],[17,1],[40,1])],[6,5,1,ratio([35,1])],[7,5,3,ratio([12,1],[20,1],[30,1])],[17,5,1,ratio([90,1])],[29,2,11,text('2024:05:01')]]);

test('camera, position and clock are read, and the clock is compared with the place',async()=>{
 const jpeg=await plain().jpeg({quality:80}).toBuffer(),file=readPictureFile(insert(jpeg,segment(0xe1,Buffer.concat([Buffer.from('Exif\0\0'),camera()]))),{width:64,height:48});
 assert.equal(value(file,'Camera'),'Model 1');assert.equal(value(file,'Exposure time'),'1/250 s');assert.equal(value(file,'Aperture'),'f/2.8');assert.equal(value(file,'Taken'),'2024-05-01 14:20:30');
 assert.equal(file.metadata.gps?.lat.toFixed(4),'48.8583');assert.equal(file.metadata.gps?.lng.toFixed(4),'2.2944');assert.equal(file.metadata.gps?.heading,90);
 assert.ok(has(file,/clock fits its place/));assert.match(has(file,/known again/)!.detail!,/SN-042/);assert.match(has(file,/after the picture was taken/)!.title,/7 days|8 days/);
 const wrong=readPictureFile(insert(jpeg,segment(0xe1,Buffer.concat([Buffer.from('Exif\0\0'),camera('2024:05:01 20:20:30')]))));
 assert.match(has(wrong,/does not fit/)!.detail!,/8 h ahead of the satellites’ time\. Near Paris it is 2 h ahead of it/);
});
test('compression: the quality of a JPEG, its colour detail and bytes after its end',async()=>{
 for(const quality of [35,60,85,95]){
  const file=readPictureFile(await plain().jpeg({quality}).toBuffer());
  assert.equal(value(file,'JPEG quality, estimated'),`${quality} of 100`);
 }
 const jpeg=await plain().jpeg({progressive:true}).toBuffer();
 assert.match(value(readPictureFile(jpeg),'Loads')!,/In passes/);assert.equal(value(readPictureFile(jpeg),'Colour detail'),'Quarter (4:2:0)');
 assert.equal(readPictureFile(jpeg).findings.some(item=>item.kind==='hidden'),false);
 const hidden=has(readPictureFile(Buffer.concat([jpeg,Buffer.from('PK\x03\x04'),Buffer.alloc(3000,7)])),/after the end/)!;assert.match(hidden.title,/3 KB/);assert.match(hidden.detail!,/packed archive/);
 assert.equal(jpegQuality(Array(64).fill(1))?.value,100);
});
test('an editor’s history, a made-up picture’s marks and captions are told in plain words',async()=>{
 const jpeg=await plain().jpeg().toBuffer(),xmp=`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmp:CreatorTool="Editor &amp; Co" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"><dc:creator><rdf:Seq><rdf:li>A. Writer</rdf:li></rdf:Seq></dc:creator><dc:subject><rdf:Bag><rdf:li>sea</rdf:li><rdf:li>harbour</rdf:li></rdf:Bag></dc:subject><xmpMM:History><rdf:Seq><rdf:li stEvt:action="created" stEvt:when="2024-05-01T10:00:00Z" stEvt:softwareAgent="Editor 1"/><rdf:li stEvt:action="saved" stEvt:when="2024-05-02T11:00:00Z" stEvt:softwareAgent="Editor 2"/></rdf:Seq></xmpMM:History></rdf:Description></rdf:RDF></x:xmpmeta>`;
 const file=readPictureFile(insert(jpeg,segment(0xe1,Buffer.from(`http://ns.adobe.com/xap/1.0/\0${xmp}`))));
 assert.equal(file.findings[0].title,'Made by an image generator');assert.equal(value(file,'Program'),'Editor & Co');assert.equal(value(file,'Author'),'A. Writer');assert.equal(value(file,'Keywords'),'sea, harbour');
 assert.deepEqual(file.history?.map(item=>[item.action,item.when,item.software]),[['created','2024-05-01 10:00:00 UTC','Editor 1'],['saved','2024-05-02 11:00:00 UTC','Editor 2']]);
 assert.match(has(file,/Changed 1 time/)!.detail!,/Editor 1, Editor 2\. Last on 2024-05-02/);
 const caption=(tag:number,words:string)=>{const body=Buffer.from(words),head=Buffer.from([0x1c,2,tag,0,0]);head.writeUInt16BE(body.length,3);return Buffer.concat([head,body]);};
 const block=Buffer.concat([caption(120,'A made-up caption'),caption(90,'Harbour'),caption(40,'FBMD0100')]),head=Buffer.alloc(12);head.write('8BIM',0,'latin1');head.writeUInt16BE(0x0404,4);head.writeUInt32BE(block.length,8);
 const news=readPictureFile(insert(jpeg,segment(0xed,Buffer.concat([Buffer.from('Photoshop 3.0\0'),head,block]))));
 assert.equal(value(news,'Caption'),'A made-up caption');assert.equal(news.metadata.city,'Harbour');assert.ok(has(news,/Facebook or Instagram/));
});
test('PNG text, WebP and a damaged file never stop the reading',async()=>{
 const png=await plain().png().toBuffer(),crc=Buffer.alloc(4),body=Buffer.from('parameters\0a made-up harbour, steps: 20'),head=Buffer.alloc(8);head.writeUInt32BE(body.length,0);head.write('tEXt',4,'latin1');
 const made=readPictureFile(Buffer.concat([png.subarray(0,33),head,body,crc,png.subarray(33)]));
 assert.match(has(made,/image generator/)!.detail!,/steps: 20/);assert.equal(value(made,'parameters'),'a made-up harbour, steps: 20');
 const webp=await plain().withExif({IFD0:{Artist:'Someone',Software:'Tool 3'}}).webp().toBuffer();
 assert.equal(value(readPictureFile(webp),'Artist'),'Someone');assert.equal(readPictureFile(webp).metadata.software,'Tool 3');
 const jpeg=insert(await plain().jpeg().toBuffer(),segment(0xe1,Buffer.concat([Buffer.from('Exif\0\0'),camera()])));
 for(let cut=0;cut<jpeg.length;cut+=7)assert.doesNotThrow(()=>readPictureFile(jpeg.subarray(0,cut)));
 for(let at=30;at<400;at+=3){const bad=Buffer.from(jpeg);bad[at]^=0xff;assert.doesNotThrow(()=>readPictureFile(bad));}
 assert.ok(has(readPictureFile(await plain().jpeg().toBuffer()),/No camera details/));
});
