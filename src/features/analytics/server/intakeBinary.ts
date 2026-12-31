import {extractOfficePassages} from './intakeOffice';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {intakeInputSchema,type IntakeUnit} from '../contracts/intake';
import {inspectInlineImage} from '../../ask-ai/server/research/inlineImages';
import {isOffice,officeText} from '../../ask-ai/server/research/officeReader';
import {archiveExtension,readTar,readZip} from '../../ask-ai/server/research/archiveReader';
import {intakeHash} from './intakeExtraction';
import {intakePdfBytes} from './intakePdf';

/** Retain only byte-checked originals. No member becomes an executable or path. */
export function intakeBinary(raw:unknown){
 const input=intakeInputSchema.parse(raw);if(!('dataBase64' in input))throw Error('Expected a binary original.');
 const data=Buffer.from(input.dataBase64,'base64');
 if(!data.length||data.length>6*1024*1024||data.toString('base64')!==input.dataBase64)throw Error('Choose a valid original of at most 6 MiB.');
 if(input.mime==='application/pdf')return{input,data:intakePdfBytes(input),format:'pdf' as const,mime:input.mime};
 if(input.mime.startsWith('image/')){const image=inspectInlineImage(data);if(image.mime!==input.mime||!/\.(png|jpe?g|webp)$/i.test(input.name))throw Error('The image bytes and declared format do not match.');return{input,data,format:'image' as const,mime:image.mime};}
 if(isOffice(input.name)&&data.subarray(0,2).toString()==='PK')return{input,data,format:'office' as const,mime:'application/octet-stream'};
 if(archiveExtension(input.name))return{input,data,format:'archive' as const,mime:'application/octet-stream'};
 throw Error('Use PNG/JPEG/WebP, PDF, DOCX/XLSX/PPTX, OpenDocument or ZIP/TAR.');
}
export async function extractIntakeBinary(raw:unknown){
 const {data,input,format}=intakeBinary(raw),units:IntakeUnit[]=[];let total=0;
 const append=(text:string,member?:string)=>{
  total+=text.length;if(total>6*1024*1024)throw Error('Extracted text exceeded its 6 MiB budget. Original retained.');
  for(let start=0,line=1;start<text.length;){const end=Math.min(text.length,start+4000),part=text.slice(start,end),next=line+(part.match(/\n/g)||[]).length;
   units.push({id:randomUUID(),ordinal:units.length,text:part,locator:member?{kind:'archive-member',member,start,end,lineStart:line,lineEnd:next}:{kind:'document-text',start,end,lineStart:line,lineEnd:next}});start=end;line=next;}
 };
 let coverage='Original image retained. Read visible text with Codex to prepare reviewable passages.';
 if(format==='office'){for(const passage of await extractOfficePassages(input.name,data))units.push({id:randomUUID(),ordinal:units.length,...passage});coverage='Structured text projection · Word paragraphs, presentation slides/notes or worksheet cells retain their exact part and character offsets. Cached formulas are not recalculated. Images, fonts and page layout are not reconstructed; the original file stays retained.';}
 if(format==='archive'){
  const members=/\.zip$/i.test(input.name)?await readZip(data):await readTar(data,/\.(gz|tgz)$/i.test(input.name));let read=0;
  for(const member of members){
   if(isOffice(member.name)){append(await officeText(member.name,member.data),member.name);read++;}
   else if(!member.data.some(byte=>byte<32&&![9,10,13].includes(byte))){try{const text=new TextDecoder('utf-8',{fatal:true}).decode(member.data);append(text,member.name);read++;}catch(error){if(error instanceof Error&&error.message.includes('budget'))throw error;}}
  }
  coverage=`${read} of ${members.length} archive members extracted as text. Other binary members and nested archives were not decoded. Exact positions name the retained member/text projection; no files are executed.`;
 }
 return{format,sourceRevision:intakeHash(data),bytes:data.length,headers:[] as string[],units,coverage};
}

export async function renderIntakeImageCover(raw:unknown){
 const original=intakeBinary(raw);if(original.format!=='image')throw Error('Choose an image source.');
 const {loadImage,createCanvas}=createRequire(typeof __filename==='string'?__filename:import.meta.url)('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
 const image=await loadImage(original.data),scale=Math.min(210/image.width,274/image.height,1),canvas=createCanvas(Math.max(1,Math.floor(image.width*scale)),Math.max(1,Math.floor(image.height*scale)));
 canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
 return{data:new Uint8Array(canvas.toBuffer('image/png')),mime:'image/png' as const};
}
