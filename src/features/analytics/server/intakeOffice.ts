import path from 'node:path';
import {load} from 'cheerio';
import {readZip} from '../../ask-ai/server/research/archiveReader';
import type {IntakeLocator} from '../contracts/intake';
import {classifySpreadsheetFormat,type CellNumberFormat,type CellValueType} from '../contracts/measureValue';
export type OfficePassage={text:string;locator:IntakeLocator;values?:Array<string|number|boolean|null>};
function parseXml(data:Buffer){const text=new TextDecoder('utf-8',{fatal:true}).decode(data);if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('XML entities are not supported.');return load(text,{xmlMode:true});}
/** Style index → declared number format. Display formatting only; the stored cell value is unchanged. */
function workbookCellFormats(styles:Buffer|undefined):Array<CellNumberFormat|undefined>{
 if(!styles)return [];const $=parseXml(styles),codes=new Map<number,string>();
 $('numFmts > numFmt').each((_,node)=>{const id=Number($(node).attr('numFmtId'));if(Number.isInteger(id))codes.set(id,$(node).attr('formatCode')||'');});
 const formats:Array<CellNumberFormat|undefined>=[];
 $('cellXfs > xf').slice(0,65536).each((_,node)=>{const id=Number($(node).attr('numFmtId')||0);formats.push(Number.isInteger(id)?classifySpreadsheetFormat(id,codes.get(id)):undefined);});
 return formats;
}
/** Source structure, not a page-layout renderer. External relationships and formula execution are excluded. */
export async function extractOfficePassages(name:string,data:Buffer,retainedEntries?:Array<{name:string;data:Buffer}>):Promise<OfficePassage[]>{
 const entries=retainedEntries??await readZip(data),files=new Map(entries.map(entry=>[entry.name,entry.data])),units:OfficePassage[]=[];let chars=0;
 const append=(text:string,locator:(start:number,end:number)=>IntakeLocator,values?:OfficePassage['values'])=>{
  chars+=text.length;if(chars>6*1024*1024||units.length>=30000)throw Error('Office projection exceeded its local text/structure budget. Original retained.');
  if(!text.length)return;for(let start=0;start<text.length;start+=4000){const end=Math.min(text.length,start+4000);if(units.length>=30000)throw Error('Office projection exceeded its local text/structure budget. Original retained.');units.push({text:text.slice(start,end),locator:locator(start,end),...(values?{values}: {})});}
 };
 const rels=(file:string)=>{const found=new Map<string,string>(),bytes=files.get(file);if(!bytes)return found;const $=parseXml(bytes),base=path.posix.dirname(path.posix.dirname(file));$('Relationship').each((_,node)=>{const item=$(node),raw=item.attr('Target')||'',id=item.attr('Id');if(!id||item.attr('TargetMode')==='External'||/[\\\u0000-\u001f]|^[a-z]+:/i.test(raw))return;const target=path.posix.normalize(raw.startsWith('/')?raw.slice(1):path.posix.join(base,raw));if(!target.startsWith('../')&&files.has(target))found.set(id,target);});return found;};
 const paragraphs=(part:string,selector:string,words:string,slide?:number,notes=false)=>{const bytes=files.get(part);if(!bytes)return;const $=parseXml(bytes);$(selector).each((index,node)=>{const text=$(node).find(words).map((_,child)=>$(child).text()).get().join('');append(text,(start,end)=>slide?{kind:'office-slide',part,slide,paragraph:index+1,notes,start,end}:{kind:'office-paragraph',part,paragraph:index+1,start,end});});};
 if(/\.docx$/i.test(name)){if(!files.has('word/document.xml'))throw Error('Not a Word document.');for(const part of ['word/document.xml',...[...files.keys()].filter(key=>/^word\/(header\d+|footer\d+|footnotes|endnotes)\.xml$/.test(key)).sort()])paragraphs(part,'w\\:p','w\\:t');return units;}
 if(/\.pptx$/i.test(name)){
  const manifest=files.get('ppt/presentation.xml'),relations=rels('ppt/_rels/presentation.xml.rels'),$=manifest?parseXml(manifest):null;
  const ordered=$?$('p\\:sldId').map((_,node)=>relations.get($(node).attr('r:id')||'')).get().filter((file):file is string=>typeof file==='string'&&/^ppt\/slides\/slide\d+\.xml$/.test(file)):[];
  const slides=ordered.length?ordered:[...files.keys()].filter(key=>/^ppt\/slides\/slide\d+\.xml$/.test(key)).sort((a,b)=>Number(a.match(/\d+/)![0])-Number(b.match(/\d+/)![0]));if(!slides.length)throw Error('Not a PowerPoint document.');if(slides.length>500)throw Error('Split presentations with more than 500 slides before intake.');
  slides.forEach((part,index)=>{paragraphs(part,'a\\:p','a\\:t',index+1);for(const target of rels(`ppt/slides/_rels/${path.posix.basename(part)}.rels`).values())if(/^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(target))paragraphs(target,'a\\:p','a\\:t',index+1,true);});return units;
 }
 if(/\.xlsx$/i.test(name)){
  const workbook=files.get('xl/workbook.xml');if(!workbook)throw Error('Not an Excel workbook.');const $w=parseXml(workbook),relations=rels('xl/_rels/workbook.xml.rels'),shared=files.get('xl/sharedStrings.xml'),$s=shared?parseXml(shared):null;
  const strings=$s?$s('si').map((_,node)=>$s(node).find('t').map((_,text)=>$s(text).text()).get().join('')).get():[];
  const ordered=$w('sheet').map((_,node)=>{const item=$w(node),part=relations.get(item.attr('r:id')||'');return part&&/^xl\/worksheets\/sheet\d+\.xml$/.test(part)?{part,sheet:(item.attr('name')||path.posix.basename(part)).slice(0,180)}:undefined;}).get().filter(Boolean);
  const sheets=ordered.length?ordered:[...files.keys()].filter(key=>/^xl\/worksheets\/sheet\d+\.xml$/.test(key)).sort().map(part=>({part,sheet:path.posix.basename(part)}));if(sheets.length>200)throw Error('Split workbooks with more than 200 sheets before intake.');
  // Date serials count from 1904-01-01 in workbooks saved with that system; the flag travels with each date format.
  const date1904=/^(?:1|true)$/i.test($w('workbookPr').attr('date1904')||''),formats=workbookCellFormats(files.get('xl/styles.xml')).map(format=>format?.kind==='date'&&date1904?{...format,date1904:true as const}:format);
  for(const {part,sheet}of sheets){const $=parseXml(files.get(part)!);$('c').each((_,node)=>{const cell=$(node),address=cell.attr('r')||'',type=cell.attr('t'),cached=cell.find('f').length>0,value=cell.find('v').text();if(!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(address))return;const text=type==='s'?strings[Number(value)]||'':type==='inlineStr'?cell.find('t').map((_,word)=>$(word).text()).get().join(''):value;
   // Cell values keep their original lexical form. No number/date conversion or formula execution.
   const valueType:CellValueType=type==='s'||type==='inlineStr'||type==='str'?'text':type==='b'?'boolean':type==='e'?'error':type==='d'?'date':'number';
   const format=valueType==='number'?formats[Number(cell.attr('s')||0)]:undefined;
   append(text,(start,end)=>({kind:'office-cell',part,sheet,cell:address,cachedFormula:cached,valueType,...(format?{format}:{}),start,end}));});}
  return units;
 }
 // OpenDocument retains paragraph structure; sheet/slide reconstruction needs a qualified adapter.
 const bytes=files.get('content.xml');if(!bytes)throw Error('Not an OpenDocument file.');const $=parseXml(bytes);$('text\\:p, text\\:h').each((index,node)=>append($(node).text(),(start,end)=>({kind:'office-paragraph',part:'content.xml',paragraph:index+1,start,end})));return units;
}
