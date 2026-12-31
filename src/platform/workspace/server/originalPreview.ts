import {gunzipSync} from 'node:zlib';
import {listZipEntries} from '../../../features/world-map/server/datasets/zipEntries';
import {boundedText,PREVIEW_LIMITS,tablePreview,textPreview,valuePreview,type ItemPreview,type PreviewFile} from '../../../shared/itemPreview';
import type {RetainedOriginal} from '../shared/originals';
import {pictureType} from '../shared/pictureType';

/** What one kept file holds (21 Dec 2026), for the Recycle Bin: read in the originals worker, bounded, never written.
 * Pictures, sound, video and PDF pages are drawn from the file itself; documents, sheets and slides show their words. */
const OPEN_BYTES=16*1024*1024;
const CODE=/\.(?:[cm]?[jt]sx?|json[l5]?|geojson|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|zsh|bash|sql|r|m|lua|pl|css|scss|html?|xml|svg|ya?ml|toml|ini|conf|env|log|diff|patch|tex)$/i;
const fileOf=(original:RetainedOriginal,mimeType=original.mimeType):PreviewFile=>({id:original.id,name:original.name,mimeType,bytes:original.bytes});

/** Text when the bytes are text: UTF-8, or UTF-16 with its mark. Null for anything else. */
export function textOf(bytes:Buffer):string|null{
 const head=bytes.subarray(0,PREVIEW_LIMITS.text*4+4);
 if(head[0]===0xff&&head[1]===0xfe)return new TextDecoder('utf-16le').decode(head);
 if(head[0]===0xfe&&head[1]===0xff)return new TextDecoder('utf-16be').decode(head);
 if(head.includes(0))return null;
 // The cut may fall inside a letter: up to three bytes at the end are left out.
 for(let end=head.length;end>=head.length-(bytes.length>head.length?3:0);end--)try{return new TextDecoder('utf-8',{fatal:true}).decode(head.subarray(0,end));}catch{/* The next shorter end. */}
 // An older one-byte text still reads as text when almost none of it is a control character.
 const controls=head.reduce((sum,byte)=>sum+(byte<9||(byte>13&&byte<32)?1:0),0);
 return head.length&&controls/head.length<.01?new TextDecoder('windows-1252').decode(head):null;
}
async function packagePreview(bytes:Buffer,name:string):Promise<ItemPreview>{
 const names=listZipEntries(bytes,{entries:20_000,entryBytes:512*1024*1024}).map(entry=>entry.name).filter(entry=>!entry.endsWith('/'));
 const has=(pattern:RegExp)=>names.some(entry=>pattern.test(entry));
 // Each reader is loaded only for a file of its kind.
 if(has(/^word\/document\.xml$/i)||/\.odt$/i.test(name)){
  const {openDocFile}=await import('../../documents/server/docFiles'),{blockPlainText}=await import('../../documents/shared/docModel');
  return textPreview(openDocFile(bytes,name,'preview').blocks.map(blockPlainText).filter(Boolean).join('\n\n'));
 }
 if(has(/^ppt\/presentation\.xml$/i)||/\.odp$/i.test(name)){
  const {openDeckFile}=await import('../../decks/server/deckFiles'),{slidePlainText}=await import('../../decks/shared/deckModel');
  return textPreview(openDeckFile(bytes,name,'preview').slides.map((slide,index)=>`Slide ${index+1}\n${slidePlainText(slide)}`).join('\n\n'));
 }
 if(has(/^xl\/workbook\.xml$/i)||/\.ods$/i.test(name))return sheetPreview(bytes,name);
 return {show:'names',names:names.slice(0,PREVIEW_LIMITS.names),note:names.length>PREVIEW_LIMITS.names?`This archive holds ${names.length.toLocaleString('en-US')} files. The first ${PREVIEW_LIMITS.names} are listed.`:`This archive holds ${names.length} ${names.length===1?'file':'files'}.`};
}
async function sheetPreview(bytes:Buffer,name:string):Promise<ItemPreview>{
 const {openSheetFile}=await import('../../sheets/server/sheetFiles'),{shownCell}=await import('../../sheets/shared/sheetDisplay'),{parseAddress,cellAddress}=await import('../../sheets/shared/sheetDocument');
 const doc=openSheetFile(bytes,name,'preview'),sheets=doc.sheets.filter(sheet=>!sheet.state),sheet=sheets.find(item=>Object.keys(item.cells).length)??sheets[0];
 if(!sheet)return {show:'none',note:'This workbook is empty.'};
 let rows=0,columns=0;for(const address of Object.keys(sheet.cells)){const at=parseAddress(address);if(at){rows=Math.max(rows,at.row+1);columns=Math.max(columns,at.column+1);}}
 const cell=(row:number,column:number)=>{const found=sheet.cells[cellAddress(row,column)];return found?.v===undefined||found.v===null?'':shownCell(found.v as never,found.s===undefined?undefined:doc.styles[found.s],16).text;};
 const table=tablePreview(Array.from({length:Math.min(rows,PREVIEW_LIMITS.rows)},(_,row)=>Array.from({length:Math.min(columns,PREVIEW_LIMITS.columns)},(_,column)=>cell(row,column))),rows,columns);
 return sheets.length>1?{...table,note:[`Sheet “${sheet.name}”, one of ${sheets.length}.`,table.note].filter(Boolean).join(' ')}:table;
}

/** The preview of a file's bytes. `whole` is false when only its start could be read. */
export async function previewOriginalBytes(original:RetainedOriginal,given:Uint8Array,whole=true):Promise<ItemPreview>{
 let bytes=Buffer.from(given.buffer,given.byteOffset,given.byteLength),name=original.name;
 const picture=pictureType(bytes);
 if(picture)return {show:'picture',file:fileOf(original,picture)};
 if(/^audio\//.test(original.mimeType))return {show:'audio',file:fileOf(original)};
 if(/^video\//.test(original.mimeType))return {show:'video',file:fileOf(original)};
 if(bytes.toString('latin1',0,1024).includes('%PDF-'))return {show:'pdf',file:fileOf(original,'application/pdf')};
 if(whole&&bytes[0]===0x1f&&bytes[1]===0x8b){
  try{bytes=gunzipSync(bytes,{maxOutputLength:OPEN_BYTES});name=name.replace(/\.gz$/i,'');}
  catch{return {show:'none',note:'This compressed file is too large to show here. Restore it to open it.'};}
 }
 if(bytes.length>=4&&bytes.readUInt32LE(0)===0x04034b50){
  if(!whole||bytes.length>OPEN_BYTES)return {show:'none',note:'This file is too large to show here. Restore it to open it.'};
  try{return await packagePreview(bytes,name);}catch{return {show:'none',note:'This file could not be read as a document or an archive.'};}
 }
 if(whole&&/\.(?:csv|tsv)$/i.test(name)&&bytes.length<=OPEN_BYTES)try{return await sheetPreview(bytes,name);}catch{/* It is shown as text. */}
 const text=textOf(bytes);
 if(text===null)return {show:'none',note:'This kind of file has no preview. Restore it to open it.'};
 // A saved record body or another short JSON file reads as its fields; other code keeps its own form.
 if(original.role==='record-body'&&whole&&bytes.length<=OPEN_BYTES)try{return valuePreview(JSON.parse(bytes.toString('utf8')));}catch{/* It is shown as text. */}
 const code=CODE.test(name);
 if(/\.svg$/i.test(name)&&whole&&bytes.length<=1024*1024&&/<svg[\s>]/i.test(text))return {show:'picture',image:`data:image/svg+xml;base64,${bytes.toString('base64')}`};
 let shown=text;
 if(/\.(?:geo)?json$/i.test(name)&&whole&&bytes.length<=1024*1024)try{shown=JSON.stringify(JSON.parse(text),null,2);}catch{/* It is shown as it is. */}
 const start=boundedText(shown);
 return !start.cut&&(!whole||bytes.length>PREVIEW_LIMITS.text*4+4)?{...textPreview(shown,code),note:'This is the start. Restore the item to see all of it.'}:textPreview(shown,code);
}
