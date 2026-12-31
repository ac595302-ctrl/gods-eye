import {inflateSync} from 'node:zlib';
import type {LensFileFacts,LensFileField,LensFileFinding,LensMetadata} from '../contracts/lens';
import {clockOffset,nearestClock} from '../../tactical-tools/runtime/placeClock';
import {EXIF_TAGS,EXIF_WORDS,GPS_TAGS,IPTC_TAGS,SOURCE_TYPES,XMP_WORDS} from './pictureFileTags';

/** Everything a picture file says about itself (owner, 23 Dec 2026: "more file metadata extraction"), read from its bytes
 * on this computer, on every system: EXIF with GPS and the small preview, XMP with its edit history, IPTC, colour
 * profile, PNG text, WebP and HEIF parts, content credentials, how a JPEG was compressed and what stands after its end.
 * A file can say anything, so these are claims. Damaged parts are left out; nothing here writes or sends. */
const MAX_FIELDS=260,MAX_VALUE=1_200;
type Value=string|number|number[];
interface Tags{[tag:number]:Value}
interface Parts{exif?:Buffer;xmp:string[];iptc?:Buffer;icc?:Buffer;text:Array<[string,string]>;credentials?:Buffer;end?:number}
interface Tiff{main:Tags;photo:Tags;gps:Tags;preview?:Buffer}
const clean=(value:string)=>value.replace(/\0+$/,'').replace(/[\u0000-\u0008\u000b-\u001f]/g,' ').trim();
const attempt=<T,>(work:()=>T):T|undefined=>{try{return work();}catch{return undefined;}};

/** TIFF directories: the main one, the photo details, the position, and the small preview of the second one. */
function readTiff(data:Buffer):Tiff|undefined{
 const little=data.toString('latin1',0,2)==='II';if(!little&&data.toString('latin1',0,2)!=='MM')return undefined;
 const u16=(at:number)=>little?data.readUInt16LE(at):data.readUInt16BE(at),u32=(at:number)=>little?data.readUInt32LE(at):data.readUInt32BE(at),s32=(at:number)=>little?data.readInt32LE(at):data.readInt32BE(at);
 const sizes=[0,1,1,2,4,8,1,1,2,4,8,4,8],seen=new Set<number>();
 const read=(at:number):{tags:Tags;next:number}=>{
  const tags:Tags={};if(!at||seen.has(at)||at+2>data.length)return {tags,next:0};
  seen.add(at);const count=u16(at);if(count>1000)return {tags,next:0};
  for(let index=0;index<count;index++){
   const entry=at+2+index*12;if(entry+12>data.length)break;
   const tag=u16(entry),type=u16(entry+2),length=u32(entry+4),size=sizes[type]||0;if(!size||length>200_000)continue;
   const from=length*size>4?u32(entry+8):entry+8;if(from+length*size>data.length)continue;
   if(type===2||type===7||type===1&&tag>=0x9c9b&&tag<=0x9c9f){const raw=data.subarray(from,from+length);tags[tag]=type===1?clean(raw.toString('utf16le')):tag===0x9286?comment(raw,little):tag===0x9000?raw.toString('latin1'):type===7?raw.length<5?[...raw]:clean(raw.toString('utf8')):clean(raw.toString('utf8'));continue;}
   const one=(place:number)=>type===3?u16(place):type===8?(u16(place)<<16)>>16:type===4?u32(place):type===9?s32(place):type===5?u32(place)/(u32(place+4)||Number.NaN):type===10?s32(place)/(s32(place+4)||Number.NaN):type===11?little?data.readFloatLE(place):data.readFloatBE(place):type===12?little?data.readDoubleLE(place):data.readDoubleBE(place):data[place];
   const values=Array.from({length:Math.min(length,64)},(_,item)=>one(from+item*size));tags[tag]=values.length===1?values[0]:values;
  }
  const next=at+2+count*12;return {tags,next:next+4<=data.length?u32(next):0};
 };
 const first=read(u32(4)),number=(value:Value|undefined)=>typeof value==='number'?value:0,photo=read(number(first.tags[0x8769])).tags,gps=read(number(first.tags[0x8825])).tags,second=read(first.next).tags;
 const start=number(second[0x0201]),length=number(second[0x0202]),preview=start&&length&&start+length<=data.length&&data[start]===0xff&&data[start+1]===0xd8?data.subarray(start,start+length):undefined;
 return {main:first.tags,photo,gps,...(preview?{preview}:{})};
}
/** The comment field names its own alphabet in eight letters. Its UTF-16 is in the file's own byte order. */
function comment(raw:Buffer,little:boolean){
 const kind=raw.toString('latin1',0,8);if(!kind.startsWith('UNICODE'))return clean(raw.subarray(/^(ASCII|JIS|\0{4})/.test(kind)?8:0).toString('utf8'));
 const letters=Buffer.from(raw.subarray(8,raw.length-raw.length%2));return clean((little?letters:letters.swap16()).toString('utf16le'));
}

function jpegParts(bytes:Buffer,parts:Parts,fields:LensFileField[]){
 const icc:Buffer[]=[],credentials:Buffer[]=[];let at=2,scan=false,progressive=false,sampling='',table:number[]|undefined;
 while(at+4<=bytes.length){
  if(bytes[at]!==0xff){at++;continue;}
  const marker=bytes[at+1];
  if(marker===0xff){at++;continue;}
  if(marker===0||marker>=0xd0&&marker<=0xd8||marker===1){at+=2;continue;}
  if(marker===0xd9){parts.end=at+2;break;}
  const length=bytes.readUInt16BE(at+2),body=bytes.subarray(at+4,at+2+length),head=body.toString('latin1',0,36);
  if(marker===0xe1&&head.startsWith('Exif\0\0'))parts.exif??=body.subarray(6);
  else if(marker===0xe1&&head.startsWith('http://ns.adobe.com/xap/1.0/\0'))parts.xmp.push(body.toString('utf8',29));
  else if(marker===0xe1&&head.startsWith('http://ns.adobe.com/xmp/extension/\0'))parts.xmp.push(body.toString('utf8',75));
  else if(marker===0xe2&&head.startsWith('ICC_PROFILE\0'))icc.push(body.subarray(14));
  else if(marker===0xe2&&head.startsWith('MPF\0'))fields.push({group:'Compression',name:'More pictures in the file',value:'Yes, such as a depth or preview picture'});
  else if(marker===0xed&&head.startsWith('Photoshop 3.0\0'))parts.iptc=iptcOf(body.subarray(14))||parts.iptc;
  else if(marker===0xeb&&body.includes('jumb'))credentials.push(body);
  else if(marker===0xfe)parts.text.push(['Comment',clean(body.toString('utf8'))]);
  else if(marker===0xdb&&!table&&(body[0]&15)===0){table=Array.from({length:64},(_,index)=>body[0]>>4?body.readUInt16BE(1+index*2):body[1+index]);}
  else if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker)){
   progressive=marker===0xc2;const count=body[5];
   if(count===1)sampling='Grey only';else{const across=body[7]>>4,down=body[7]&15;sampling=across===2&&down===2?'Quarter (4:2:0)':across===2?'Half (4:2:2)':across===1&&down===1?'Full (4:4:4)':`${across}×${down}`;}
  }
  at+=2+length;if(marker===0xda)scan=true;
  // Between scans the data never holds FF followed by a real marker, so the next one found is real.
  if(scan)for(;;at+=2){at=bytes.indexOf(0xff,at);if(at<0)return finish();const next=bytes[at+1];if(next!==0&&next!==0xff&&!(next>=0xd0&&next<=0xd7))break;if(next===0xff)at--;}
 }
 finish();
 function finish(){
 if(icc.length)parts.icc=Buffer.concat(icc);if(credentials.length)parts.credentials=Buffer.concat(credentials);
 const quality=table&&jpegQuality(table);
 if(quality)fields.push({group:'Compression',name:'JPEG quality, estimated',value:`${quality.value} of 100${quality.usual?'':', with a table of its own (a camera or an editor)'}`});
 if(sampling)fields.push({group:'Compression',name:'Colour detail',value:sampling});
 if(scan)fields.push({group:'Compression',name:'Loads',value:progressive?'In passes, as websites save it':'From top to bottom'});
 }
}
const USUAL=[16,11,12,14,12,10,16,14,13,14,18,17,16,19,24,40,26,24,22,22,24,49,35,37,29,40,58,51,61,60,57,51,56,55,64,72,92,78,64,68,87,69,55,56,80,109,81,87,95,98,103,104,103,62,77,113,121,112,100,120,92,101,103,99];
export function jpegQuality(table:number[]):{value:number;usual:boolean}|undefined{
 const made=(quality:number)=>{const scale=quality<50?Math.floor(5000/quality):200-quality*2;return USUAL.map(value=>Math.min(255,Math.max(1,Math.floor((value*scale+50)/100))));};
 let best=0,miss=Infinity;for(let quality=1;quality<=100;quality++){const off=made(quality).reduce((sum,value,index)=>sum+Math.abs(value-table[index]),0);if(off<miss){miss=off;best=quality;}}
 return best?{value:best,usual:miss===0}:undefined;
}
/** The caption block inside Photoshop's own resources. */
function iptcOf(data:Buffer):Buffer|undefined{
 for(let at=0;at+12<=data.length&&data.toString('latin1',at,at+4)==='8BIM';){const name=data[at+6],from=at+6+name+(name%2?1:2),size=data.readUInt32BE(from);if(data.readUInt16BE(at+4)===0x0404)return data.subarray(from+4,from+4+size);at=from+4+size+size%2;}
 return undefined;
}
function pngParts(bytes:Buffer,parts:Parts,fields:LensFileField[]){
 for(let at=8;at+12<=bytes.length;){
  const size=bytes.readUInt32BE(at),kind=bytes.toString('latin1',at+4,at+8),body=bytes.subarray(at+8,at+8+size);at+=12+size;
  if(kind==='IEND'){parts.end=at;break;}
  if(kind==='IHDR')fields.push({group:'Compression',name:'Colours',value:`${body[8]} bits each${[4,6].includes(body[9])?', with see-through parts':body[9]===3?', from a small set':''}`});
  else if(kind==='tEXt'){const cut=body.indexOf(0);parts.text.push([body.toString('latin1',0,cut),clean(body.toString('latin1',cut+1))]);}
  else if(kind==='zTXt'){const cut=body.indexOf(0),text=attempt(()=>inflateSync(body.subarray(cut+2),{maxOutputLength:2_000_000}).toString('latin1'));if(text)parts.text.push([body.toString('latin1',0,cut),clean(text)]);}
  else if(kind==='iTXt'){const cut=body.indexOf(0),packed=body[cut+1]===1,language=body.indexOf(0,cut+3),from=body.indexOf(0,language+1)+1,raw=body.subarray(from),text=attempt(()=>(packed?inflateSync(raw,{maxOutputLength:2_000_000}):raw).toString('utf8'));if(text)body.toString('latin1',0,cut)==='XML:com.adobe.xmp'?parts.xmp.push(text):parts.text.push([body.toString('latin1',0,cut),clean(text)]);}
  else if(kind==='eXIf')parts.exif=body;
  else if(kind==='iCCP'){const icc=attempt(()=>inflateSync(body.subarray(body.indexOf(0)+2),{maxOutputLength:4_000_000}));if(icc)parts.icc=icc;}
  else if(kind==='pHYs'&&body[8]===1)fields.push({group:'Compression',name:'Print resolution',value:`${Math.round(body.readUInt32BE(0)*.0254)} dots an inch`});
  else if(kind==='tIME')fields.push({group:'File',name:'Changed (UTC)',value:`${body.readUInt16BE(0)}-${[body[2],body[3]].map(two).join('-')} ${[body[4],body[5],body[6]].map(two).join(':')}`});
  else if(kind==='caBX')parts.credentials=body;
 }
}
function webpParts(bytes:Buffer,parts:Parts,fields:LensFileField[]){
 for(let at=12;at+8<=bytes.length;){const kind=bytes.toString('latin1',at,at+4),size=bytes.readUInt32LE(at+4),body=bytes.subarray(at+8,at+8+size);at+=8+size+size%2;
  if(kind==='EXIF')parts.exif=body.toString('latin1',0,4)==='Exif'?body.subarray(6):body;else if(kind==='XMP ')parts.xmp.push(body.toString('utf8'));else if(kind==='ICCP')parts.icc=body;else if(kind==='C2PA')parts.credentials=body;
  else if(kind==='VP8L'||kind==='VP8 ')fields.push({group:'Compression',name:'Kind',value:kind==='VP8L'?'Nothing lost':'With loss'});}
}
/** HEIF, AVIF and TIFF: the blocks are found by their own openings. */
function otherParts(bytes:Buffer,parts:Parts){
 const start=bytes.toString('latin1',0,4);
 if(start==='II*\0'||start==='MM\0*')parts.exif=bytes;
 else{const at=bytes.indexOf('Exif\0\0');if(at>=0&&/^(II\*\0|MM\0\*)/.test(bytes.toString('latin1',at+6,at+10)))parts.exif=bytes.subarray(at+6);}
 const from=bytes.indexOf('<x:xmpmeta'),to=from<0?-1:bytes.indexOf('</x:xmpmeta>',from);if(to>0&&to-from<4_000_000)parts.xmp.push(bytes.toString('utf8',from,to+12));
 const seal=bytes.indexOf('c2pa');if(seal>=0&&bytes.includes('jumb'))parts.credentials=bytes.subarray(Math.max(0,seal-200),seal+400_000);
}
const two=(value:number)=>String(value).padStart(2,'0');
const plain=(value:number)=>Number.isInteger(value)?String(value):String(Number(value.toFixed(value<10?3:1)));
const unescape=(text:string)=>text.replace(/<[^>]*>/g,' ').replace(/&#(x?)([0-9a-f]+);/gi,(_,hex,code)=>attempt(()=>String.fromCodePoint(Number.parseInt(code,hex?16:10)))||'').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
/** `2024:05:01 10:20:30` and ISO forms, as one readable time. */
const when=(text:string)=>{const found=/^(\d{4})[:-](\d\d)[:-](\d\d)(?:[T ](\d\d:\d\d(?::\d\d)?))?(?:\.\d+)?\s*(Z|[+-]\d\d:?\d\d)?/.exec(text.trim());return found&&found[1]!=='0000'?`${found[1]}-${found[2]}-${found[3]}${found[4]?` ${found[4]}`:''}${found[5]?found[5]==='Z'?' UTC':` UTC${found[5]}`:''}`:text;};

function readXmp(xmp:string){
 const values=new Map<string,string>(),add=(space:string,name:string,text:string)=>{const value=unescape(text);if(value&&value.length<=MAX_VALUE&&!['xmlns','rdf','x','xml','stEvt','stRef','stDim','xmpG','crs','crd','aux0'].includes(space)&&!values.has(name))values.set(name,value);};
 const history=(/<xmpMM:History>([\s\S]*?)<\/xmpMM:History>/.exec(xmp)?.[1]||'').split(/<rdf:li/).slice(1).map(item=>{const one=(name:string)=>unescape(new RegExp(`stEvt:${name}(?:="([^"]*)"|>([^<]*)<)`).exec(item)?.slice(1).find(Boolean)||'');return {action:one('action'),...(one('when')?{when:when(one('when'))}:{}),...(one('softwareAgent')?{software:one('softwareAgent')}:{})};}).filter(item=>item.action).slice(0,60);
 const body=xmp.replace(/<xmpMM:History>[\s\S]*?<\/xmpMM:History>/g,'').replace(/<(?:crs|photoshop:DocumentAncestors)[\s\S]*?<\/photoshop:DocumentAncestors>/g,'');
 for(const [,space,name,,text] of body.matchAll(/([A-Za-z][\w-]*):([A-Za-z][\w-]*)=(["'])([\s\S]*?)\3/g))add(space,name,text);
 for(const [,space,name,text] of body.matchAll(/<(?!(?:rdf|x):)([A-Za-z][\w-]*):([A-Za-z][\w-]*)(?:\s[^>]*)?>([\s\S]*?)<\/\1:\2>/g)){const lines=[...text.matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g)].map(item=>unescape(item[1])).filter(Boolean);add(space,name,lines.length?lines.join(', '):text);}
 return {values,history};
}
/** Text in the credentials block right after a name: CBOR writes a short length, then the letters. */
function sealText(block:Buffer,name:string){
 for(let at=block.indexOf(name);at>=0;at=block.indexOf(name,at+1)){let from=at+name.length;const head=block[from];const size=head>=0x60&&head<=0x77?head-0x60:head===0x78?block[++from]:head===0x79?block.readUInt16BE((from+=2)-1):0;if(size>1&&size<400&&from+1+size<=block.length)return clean(block.toString('utf8',from+1,from+1+size));}
 return undefined;
}
const show=(tag:number,value:Value):string|undefined=>{
 if(typeof value==='string')return /^(0x|)$/.test(value)?undefined:[0x9003,0x9004,0x0132].includes(tag)?when(value):value;
 const first=Array.isArray(value)?value[0]:value;if(!Number.isFinite(first))return undefined;
 if(tag===0x829a)return first<1&&first>0?`1/${Math.round(1/first)} s`:`${plain(first)} s`;if(tag===0x829d)return `f/${plain(first)}`;if(tag===0x920a||tag===0xa405)return `${plain(first)} mm`;if(tag===0x9206)return `${plain(first)} m`;
 if(tag===0xa432&&Array.isArray(value))return `${plain(value[0])}–${plain(value[1])} mm`;
 const words=EXIF_WORDS[tag];if(words)return words(first);
 if(tag===0xa300||tag===0xa301)return tag===0xa300?first===3?'Digital camera':undefined:first===1?'Photographed directly':undefined;
 return Array.isArray(value)?value.length<=8?value.map(plain).join(', '):undefined:plain(first);
};

export interface PictureFile extends LensFileFacts{metadata:LensMetadata;previewBytes?:Buffer}
export function readPictureFile(bytes:Buffer,size?:{width:number;height:number}):PictureFile{
 const parts:Parts={xmp:[],text:[]},fields:LensFileField[]=[],findings:LensFileFinding[]=[],metadata:LensMetadata={};
 const find=(kind:LensFileFinding['kind'],title:string,detail='')=>{findings.push({kind,title,...(detail?{detail:detail.slice(0,600)}:{})});};
 attempt(()=>bytes[0]===0xff&&bytes[1]===0xd8?jpegParts(bytes,parts,fields):bytes.toString('latin1',1,4)==='PNG'?pngParts(bytes,parts,fields):bytes.toString('latin1',8,12)==='WEBP'?webpParts(bytes,parts,fields):otherParts(bytes,parts));
 const tiff=parts.exif&&attempt(()=>readTiff(parts.exif!)),text=(tags:Tags|undefined,tag:number)=>typeof tags?.[tag]==='string'?tags[tag] as string||undefined:undefined,number=(tags:Tags|undefined,tag:number)=>{const value=tags?.[tag],first=Array.isArray(value)?value[0]:value;return typeof first==='number'&&Number.isFinite(first)?first:undefined;};
 if(tiff){
  for(const [tags,group] of [[tiff.main,'Camera'],[tiff.photo,'Camera']] as const)for(const key of Object.keys(tags)){const tag=Number(key),name=EXIF_TAGS[tag],value=name&&show(tag,tags[tag]);if(value)fields.push({group,name,value:value.slice(0,MAX_VALUE)});}
  Object.assign(metadata,Object.fromEntries(Object.entries({taken:text(tiff.photo,0x9003),takenOffset:text(tiff.photo,0x9011),digitized:text(tiff.photo,0x9004),changed:text(tiff.main,0x0132),make:text(tiff.main,0x010f),model:text(tiff.main,0x0110),software:text(tiff.main,0x0131),artist:text(tiff.main,0x013b),copyright:text(tiff.main,0x8298),lens:text(tiff.photo,0xa434),exposure:number(tiff.photo,0x829a),aperture:number(tiff.photo,0x829d),iso:number(tiff.photo,0x8827),focal:number(tiff.photo,0x920a),focal35:number(tiff.photo,0xa405)}).filter(([,value])=>value!==undefined)));
  const angle=(tag:number)=>{const value=tiff.gps[tag];return Array.isArray(value)&&value.length>=2&&value.every(Number.isFinite)?value[0]+value[1]/60+(value[2]||0)/3600:undefined;},lat=angle(2),lng=angle(4);
  if(lat!==undefined&&lng!==undefined&&lat<=90&&lng<=180&&(lat||lng)){
   const heading=number(tiff.gps,17),high=number(tiff.gps,6),altitude=high===undefined?undefined:number(tiff.gps,5)===1||(tiff.gps[5] as unknown as number[])?.[0]===1?-high:high,date=text(tiff.gps,29)?.replaceAll(':','-'),clock=tiff.gps[7],time=Array.isArray(clock)?clock.map(value=>two(Math.floor(value))).join(':'):undefined;
   metadata.gps={lat:/^S/i.test(text(tiff.gps,1)||'')?-lat:lat,lng:/^W/i.test(text(tiff.gps,3)||'')?-lng:lng,...(altitude===undefined?{}:{altitude}),...(heading===undefined?{}:{heading}),...(date?{date}:{}),...(time?{time}:{})};
   fields.push({group:'Position',name:'Latitude and longitude',value:`${metadata.gps.lat.toFixed(6)}, ${metadata.gps.lng.toFixed(6)}`});
  }
  for(const key of Object.keys(tiff.gps)){const tag=Number(key),name=GPS_TAGS[tag];if(!name||tag===5)continue;const value=tag===7?metadata.gps?.time:tag===29?metadata.gps?.date:show(-1,tiff.gps[tag]);if(value)fields.push({group:'Position',name,value:tag===17||tag===15||tag===24?`${value}°`:tag===31?`${value} m`:value==='T'?'True north':value==='M'?'Magnetic north':value});}
  if(metadata.gps?.altitude!==undefined)fields.push({group:'Position',name:'Height above sea level',value:`${Math.round(metadata.gps.altitude)} m`});
 }
 const xmp=parts.xmp.length?attempt(()=>readXmp(parts.xmp.join('\n'))):undefined,said=(name:string)=>xmp?.values.get(name);
 for(const [name,value] of xmp?.values||[])fields.push({group:'Editor',name:XMP_WORDS[name]||name.replace(/([a-z])([A-Z])/g,'$1 $2'),value:/Date$/.test(name)?when(value):value});
 const iptc=new Map<number,string[]>();
 if(parts.iptc)attempt(()=>{const data=parts.iptc!;for(let at=0;at+5<=data.length&&data[at]===0x1c;){const length=data.readUInt16BE(at+3);if(data[at+1]===2){const value=clean(data.toString('utf8',at+5,at+5+length));if(value)iptc.set(data[at+2],[...(iptc.get(data[at+2])||[]),value]);}at+=5+length;}});
 for(const [tag,values] of iptc)if(IPTC_TAGS[tag])fields.push({group:'Caption',name:IPTC_TAGS[tag],value:values.join(', ').slice(0,MAX_VALUE)});
 const caption=iptc.get(120)?.[0]||said('description')||text(tiff?.main,0x010e),byline=iptc.get(80)?.[0]||said('creator'),credit=iptc.get(110)?.[0]||said('Credit'),city=iptc.get(90)?.[0]||said('City'),country=iptc.get(101)?.[0]||said('Country');
 Object.assign(metadata,caption?{caption}:{},byline?{byline}:{},credit?{credit}:{},city?{city}:{},country?{country}:{},metadata.software||!said('CreatorTool')?{}:{software:said('CreatorTool')});
 for(const [name,value] of parts.text)if(value)fields.push({group:'Text in the file',name:name||'Comment',value:value.slice(0,MAX_VALUE)});
 if(parts.icc&&parts.icc.length>=128){const icc=parts.icc,name=attempt(()=>{const count=icc.readUInt32BE(128);for(let index=0;index<count;index++){const at=132+index*12;if(icc.toString('latin1',at,at+4)!=='desc')continue;const from=icc.readUInt32BE(at+4);if(icc.toString('latin1',from,from+4)==='desc')return clean(icc.toString('latin1',from+12,from+12+icc.readUInt32BE(from+8)));const length=icc.readUInt32BE(from+20),start=from+icc.readUInt32BE(from+24);return clean(Buffer.from(icc.subarray(start,start+length)).swap16().toString('utf16le'));}return undefined;});if(name){metadata.profile=name;fields.push({group:'Compression',name:'Colour profile',value:name});}}

 // What stands out, in plain words. The strongest first.
 const type=said('DigitalSourceType')?.split('/').pop()||'',kind=SOURCE_TYPES[type],recipe=parts.text.find(([name,value])=>/^(parameters|prompt|workflow|sd-metadata|dream|invokeai_metadata|generation_data)$/i.test(name)&&value.length>8);
 if(kind)find(kind.machine?'made':'origin',kind.words,kind.machine?'The file marks itself so, with the news industry’s own field for it.':'The file says so.');
 if(recipe)find('made','Holds the settings of an image generator',recipe[1]);
 if(parts.credentials&&(parts.credentials.includes('c2pa')||parts.credentials.includes('jumb'))){
  const seal=parts.credentials,by=sealText(seal,'claim_generator')||sealText(seal,'name'),made=!kind?.machine&&seal.includes('trainedAlgorithmicMedia');
  if(made)find('made','Its content credentials say an image generator had a part in it');
  find('origin','Carries content credentials',`${by?`Written by ${by}. `:''}They tell how the picture was made and changed. Lens shows that they are there; it does not check the signature.`);
 }
 const last=xmp?.history.at(-1),program=metadata.software||said('CreatorTool');
 if(xmp&&xmp.history.length>1)find('edited',`Changed ${xmp.history.length-1} ${xmp.history.length===2?'time':'times'} after it was made`,`${[...new Set(xmp.history.map(item=>item.software).filter(Boolean))].join(', ')}${last?.when?`. Last on ${last.when}`:''}.`);
 else if(program&&/photoshop|gimp|lightroom|snapseed|affinity|pixelmator|canva|firefly|midjourney|stable diffusion|dall|facetune|picsart|capture one|darktable/i.test(program))find('edited',`Saved with ${program}`,'That is normal for published pictures.');
 const taken=metadata.taken&&Date.parse(when(metadata.taken).slice(0,19).replace(' ','T')+'Z'),changed=metadata.changed&&Date.parse(when(metadata.changed).slice(0,19).replace(' ','T')+'Z');
 if(taken&&changed&&changed-taken>86_400_000)find('time',`The file was changed ${Math.round((changed-taken)/86_400_000).toLocaleString('en-US')} days after the picture was taken`);
 const gps=metadata.gps;
 if(taken&&gps?.date&&gps.time){
  const satellite=Date.parse(`${gps.date}T${gps.time}Z`),offset=Math.round((taken-satellite)/900_000)*15,near=nearestClock(gps.lat,gps.lng),there=clockOffset(near.zone,gps.date);
  if(Number.isFinite(offset)&&there!==null)Math.abs(offset-there)<=20?find('time','Its clock fits its place',`The camera’s time and the satellites’ time differ as they should near ${near.city}.`):find('time','Its clock does not fit its place',`The camera’s time is ${hours(offset)} the satellites’ time. Near ${near.city} it is ${hours(there)} it on that date. A clock that was not set explains this often.`);
 }
 const serial=text(tiff?.photo,0xa431)||said('SerialNumber'),lensSerial=text(tiff?.photo,0xa435)||said('LensSerialNumber');
 if(serial||lensSerial)find('origin',`${serial?'The camera':'The lens'} can be known again`,`Serial number ${serial||lensSerial}. Pictures with the same number come from the same ${serial?'camera':'lens'}.`);
 if(iptc.get(40)?.some(value=>value.startsWith('FBMD')))find('origin','Came through Facebook or Instagram','They leave this mark in the pictures that they send out.');
 if(/screenshot|screen capture/i.test([text(tiff?.photo,0x9286),...parts.text.map(([,value])=>value)].join(' ')))find('origin','It is a picture of a screen');
 const preview=tiff?.preview,small=preview&&attempt(()=>jpegSize(preview));
 if(small&&size?.width&&size.height){const a=Math.max(small.width,small.height)/Math.min(small.width,small.height),b=Math.max(size.width,size.height)/Math.min(size.width,size.height);if(Math.abs(a-b)>.06)find('edited','It was cut after it was taken','The small preview in the file has another shape. Compare the two.');}
 const after=parts.end?bytes.length-parts.end:0;
 if(after>64){const rest=bytes.subarray(parts.end),head=rest.toString('latin1',0,16);find('hidden',`${after<1024?`${after} bytes`:`${Math.round(after/1024).toLocaleString('en-US')} KB`} stand after the end of the picture`,rest.subarray(0,64).includes('ftyp')?'A short video, as phones keep with a photo.':head.startsWith('\xff\xd8')?'One more picture, such as a depth or preview picture.':head.startsWith('PK')?'A packed archive.':'What they are is not known. Phones and editors add such parts often.');}
 if(!tiff&&!xmp&&!iptc.size)find('origin','No camera details','Social networks and messaging apps remove them, so this is common and proves nothing.');
 return {fields:fields.slice(0,MAX_FIELDS),findings,...(xmp?.history.length?{history:xmp.history}:{}),...(small?{preview:small}:{}),metadata,...(preview?{previewBytes:preview}:{})};
}
const hours=(minutes:number)=>{const size=Math.abs(minutes);return minutes?`${Math.floor(size/60)}${size%60?`:${two(size%60)}`:''} h ${minutes<0?'behind':'ahead of'}`:'the same as';};
export function jpegSize(bytes:Buffer){for(let at=2;at+9<bytes.length;){if(bytes[at]!==0xff){at++;continue;}const marker=bytes[at+1];if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return {width:bytes.readUInt16BE(at+7),height:bytes.readUInt16BE(at+5)};at+=2+bytes.readUInt16BE(at+2);}return undefined;}
