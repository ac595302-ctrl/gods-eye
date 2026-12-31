import {slideLayout} from './intakeSlideLayout';
import {JSDOM} from 'jsdom';
import {renderAsync} from 'docx-preview';
import {readZip} from '../../ask-ai/server/research/archiveReader';
import {intakeBinary} from './intakeBinary';
import {extractOfficePassages,type OfficePassage} from './intakeOffice';
import {columnName,parseCellAddress} from '../contracts/sheetTable';
import {displayStoredCell} from '../contracts/measureValue';
import type {IntakeLocator} from '../contracts/intake';
const previewPolicy="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
/** Sanitize the parsed final document, including markup created by CSS raw-text
 * breakouts during serialization. No document-originated navigation survives. */
function inertPreview(html:string){
 const parsed=new JSDOM(html);
 try{
  const document=parsed.window.document;
  document.querySelectorAll('script,iframe,object,embed,form,link,meta,base,template').forEach(node=>node.remove());
  document.querySelectorAll('*').forEach(node=>{
   for(const attr of [...node.attributes])if(/^on/i.test(attr.name)||['href','target','srcdoc','action','formaction','xlink:href','srcset','ping','download'].includes(attr.name)||['src','poster'].includes(attr.name)&&!/^data:image\/(?:png|jpeg|gif|webp|svg\+xml);/i.test(attr.value))node.removeAttribute(attr.name);
   // HTML serializes style text verbatim. CSS escapes preserve a literal '<'
   // without letting a second browser parse create new elements from it.
   if(node.localName==='style')node.textContent=(node.textContent||'').replace(/</g,'\\3c ');
  });
  const csp=document.createElement('meta');csp.httpEquiv='Content-Security-Policy';csp.content=previewPolicy;document.head.prepend(csp);
  return parsed.serialize();
 }finally{parsed.window.close();}
}
const escapeHtml=(value:string)=>value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]!);
const SHEET_PREVIEW={sheets:12,rows:300,columns:40};
function embeddedThumbnail(entries:Array<{name:string;data:Buffer}>){const part=entries.find(item=>/^docProps\/thumbnail\.(?:png|jpe?g)$/i.test(item.name));if(!part)return;const mime=part.data[0]===137?'image/png':part.data[0]===255&&part.data[1]===216?'image/jpeg':null;return mime?`data:${mime};base64,${part.data.toString('base64')}`:undefined;}
function sheetGridHtml(units:OfficePassage[]){
 const sheets=new Map<string,Map<number,Map<number,{text:string;locator:Extract<IntakeLocator,{kind:'office-cell'}>}>>>();
 for(const unit of units){const loc=unit.locator;if(loc.kind!=='office-cell')continue;const at=parseCellAddress(loc.cell);if(!at)continue;let rows=sheets.get(loc.sheet);if(!rows){rows=new Map();sheets.set(loc.sheet,rows);}let row=rows.get(at.row);if(!row){row=new Map();rows.set(at.row,row);}const cell=row.get(at.column);if(cell)cell.text+=unit.text;else row.set(at.column,{text:unit.text,locator:loc});}
 const sections=[...sheets.entries()].slice(0,SHEET_PREVIEW.sheets).map(([name,rows])=>{
  const numbers=[...rows.keys()].sort((a,b)=>a-b),shown=numbers.slice(0,SHEET_PREVIEW.rows),width=Math.max(...[...rows.values()].flatMap(row=>[...row.keys()]))+1,columns=Math.min(width,SHEET_PREVIEW.columns);
  const head='<tr><th></th>'+Array.from({length:columns},(_,index)=>`<th scope="col">${columnName(index)}</th>`).join('')+'</tr>';
  const body=shown.map(number=>{const row=rows.get(number)!;return `<tr><th scope="row">${number}</th>`+Array.from({length:columns},(_,index)=>{const cell=row.get(index);if(!cell)return '<td></td>';const loc=cell.locator,shownText=displayStoredCell(cell.text,loc.valueType,loc.format),numeric=loc.valueType==='number',title=[loc.cell,loc.cachedFormula?'cached formula result, not recalculated':'',loc.format?loc.format.kind+(loc.format.marker?' '+loc.format.marker:'')+' format · stored '+cell.text:''].filter(Boolean).join(' · ');return `<td class="${[numeric?'n':'',loc.cachedFormula?'f':''].join(' ').trim()}" title="${escapeHtml(title)}">${escapeHtml(shownText.slice(0,240))}</td>`;}).join('')+'</tr>';}).join('');
  const note=numbers.length>shown.length||width>columns?`<p>Showing ${shown.length} of ${numbers.length} populated rows and columns A–${columnName(columns-1)} of ${columnName(width-1)}. Extracted cells retain every value.</p>`:'';
  return `<section><h2>${escapeHtml(name)}</h2>${note}<div class="grid"><table><thead>${head}</thead><tbody>${body}</tbody></table></div></section>`;
 }).join('');
 const more=sheets.size>SHEET_PREVIEW.sheets?`<p>Showing ${SHEET_PREVIEW.sheets} of ${sheets.size} sheets.</p>`:'';
 return `<!doctype html><html><head><style>body{margin:0;padding:20px;background:#c5ccd3;color:#161b22;font:12px/1.45 system-ui,sans-serif}section{margin:0 0 22px;padding:16px;background:#fff;border-radius:6px;box-shadow:0 6px 20px #0002}h2{margin:0 0 10px;font-size:14px}p{margin:0 0 10px;color:#4b5563}.grid{overflow:auto;max-height:70vh;border:1px solid #d0d7de}table{border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{border:1px solid #d8dee4;padding:4px 8px;max-width:260px;overflow-wrap:break-word}thead th{position:sticky;top:0;background:#eef1f4;color:#57606a;font-weight:600}tbody th{position:sticky;left:0;background:#eef1f4;color:#57606a;font-weight:500;text-align:right}td.n{text-align:right}td.f{background:#f3f6fb;font-style:italic}</style></head><body>${more}${sections||'<p>No retained cells.</p>'}</body></html>`;
}
function slideOutlineHtml(units:OfficePassage[],thumbnail?:string){
 const slides=new Map<number,{body:string[];notes:string[]}>();
 for(const unit of units){const loc=unit.locator;if(loc.kind!=='office-slide')continue;let slide=slides.get(loc.slide);if(!slide){slide={body:[],notes:[]};slides.set(loc.slide,slide);}const list=loc.notes?slide.notes:slide.body;if(loc.start>0&&list.length)list[list.length-1]+=unit.text;else list.push(unit.text);}
 const cards=[...slides.entries()].sort((a,b)=>a[0]-b[0]).map(([number,slide])=>`<section><span>Slide ${number}</span><div class="slide">${slide.body.map((text,index)=>index===0?`<h2>${escapeHtml(text)}</h2>`:`<p>${escapeHtml(text)}</p>`).join('')||'<p class="empty">No text on this slide; graphics are not rendered.</p>'}</div>${slide.notes.length?`<aside><b>Speaker notes</b>${slide.notes.map(text=>`<p>${escapeHtml(text)}</p>`).join('')}</aside>`:''}</section>`).join('');
 return `<!doctype html><html><head><style>body{margin:0;padding:20px;background:#c5ccd3;color:#161b22;font:13px/1.55 system-ui,sans-serif}section{max-width:760px;margin:0 auto 22px}span{display:block;margin:0 0 6px;color:#4b5563;font-size:11px;font-weight:600}.slide{aspect-ratio:16/9;overflow:auto;padding:28px 34px;background:#fff;border-radius:6px;box-shadow:0 6px 20px #0002;box-sizing:border-box}h2{margin:0 0 14px;font-size:20px}p{margin:0 0 8px}.empty{color:#6b7280;font-style:italic}aside{margin-top:8px;padding:10px 14px;background:#eef1f4;border-radius:6px}aside b{display:block;font-size:11px;color:#4b5563;margin-bottom:4px}img{display:block;max-width:100%;height:auto;border-radius:6px;box-shadow:0 6px 20px #0002}</style></head><body>${thumbnail?`<section><span>Embedded thumbnail saved by the authoring application</span><img alt="Embedded original thumbnail" src="${thumbnail}"></section>`:''}${cards||'<p>No retained slide text.</p>'}</body></html>`;
}
/** Isolated worker only. Original formatting/media is rendered locally; no
 * scripts, external resources, macros, formulas or document actions execute. */
export async function renderOfficePreview(raw:unknown){
 const {input,data,format}=intakeBinary(raw);if(format!=='office')throw Error('Choose a retained Office original.');
 const entries=await readZip(data);for(const part of entries)if(/\.(?:xml|rels)$/i.test(part.name)&&/<!DOCTYPE|<!ENTITY/i.test(part.data.toString('utf8').replace(/\0/g,'')))throw Error('Office preview excludes XML entities.');
 if(/\.(?:xlsx|pptx)$/i.test(input.name)){
  const units=await extractOfficePassages(input.name,data,entries);
  const layout=/\.pptx$/i.test(input.name)?slideLayout(entries):null;
  const html=inertPreview(/\.xlsx$/i.test(input.name)?sheetGridHtml(units):layout||slideOutlineHtml(units,embeddedThumbnail(entries)));
  if(Buffer.byteLength(html)>24*1024*1024)throw Error('Office visual preview exceeded its local budget. Use structured text or a PDF export.');
  return{html,kind:/\.xlsx$/i.test(input.name)?'sheet-grid' as const:layout?'slide-layout' as const:'slide-outline' as const};
 }
 if(!/\.docx$/i.test(input.name)){
  const thumbnail=entries.find(part=>/^docProps\/thumbnail\.(?:png|jpe?g)$/i.test(part.name));
  if(!thumbnail)throw Error('This original has no embedded preview. Use its structured text/cell view, or import a PDF export for full page layout.');
  const mime=thumbnail.data[0]===137?'image/png':thumbnail.data[0]===255&&thumbnail.data[1]===216?'image/jpeg':null;if(!mime)throw Error('Embedded preview has an unsupported image signature.');
  return{html:inertPreview(`<!doctype html><html><head><style>body{margin:24px;background:#c5ccd3;text-align:center}img{max-width:100%;height:auto;box-shadow:0 10px 25px #0004}</style></head><body><img alt="Embedded original document thumbnail" src="data:${mime};base64,${thumbnail.data.toString('base64')}"><p>Embedded original preview · may show only the first page or slide. Use structured text for source locations.</p></body></html>`),kind:'embedded-thumbnail' as const};
 }
 if(!entries.some(part=>part.name==='word/document.xml'))throw Error('Original is not a Word document.');
 const dom=new JSDOM('<!doctype html><html><head></head><body></body></html>');
 try{
  // Per-job worker globals retire with the worker, never leak into server state.
  for(const key of ['document','DOMParser','Node','HTMLElement','Element','XMLSerializer','FileReader','Blob','CSSStyleSheet'] as const)Object.defineProperty(globalThis,key,{configurable:true,value:(dom.window as any)[key]});
  const styles=dom.window.document.createElement('div'),body=dom.window.document.createElement('div');
  await renderAsync(data,body,styles,{useBase64URL:true,renderAltChunks:false,renderChanges:false,renderComments:false,ignoreLastRenderedPageBreak:false,ignoreFonts:true,experimental:false});
  for(const root of [styles,body])root.querySelectorAll('style').forEach(node=>{node.textContent=(node.textContent||'').replace(/</g,'\\3c ');});
  const html=inertPreview(`<!doctype html><html><head>${styles.innerHTML}<style>body{margin:0;background:#c5ccd3;color:#161b22}.docx-wrapper{padding:24px!important}.docx-wrapper>section.docx{margin:0 auto 24px!important;max-width:calc(100vw - 48px);box-sizing:border-box}</style></head><body>${body.innerHTML}</body></html>`);
  if(Buffer.byteLength(html)>24*1024*1024)throw Error('Office visual preview exceeded its local budget. Use structured text or a PDF export.');
  return{html,kind:'docx-layout' as const};
 }finally{dom.window.close();}
}
