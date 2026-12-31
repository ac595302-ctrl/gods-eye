import { requireReportAction } from './reportActions';
import { mapPictureCitation, mapPictureExporter, MAP_PICTURE_UNAVAILABLE } from './reportMapPictures';
import { reportScenePictures, SCENE_ONLY_IN_APP } from './reportScenes';
import {investigationReportText} from '../../../shared/investigationReport';
import { datasetBlockText } from '../../../platform/datasets/shared/datasetBlock';
import { readDatasetBlocks } from '../../../platform/datasets/client/datasetBlockClient';
import type { StudioReport } from '../contracts/report';
import { publicationReportSections } from '../contracts/report';
import { parseResearchVisual,orderedResearchVisualItems,researchVisualDateLabel,researchVisualSources } from '../../../shared/researchVisual';
import { asOfNoteLines } from './reportAsOf';
import { parseResearchMarketChart } from '../../../shared/researchMarketChart';
import { generatedImageUrl } from '../../../shared/generatedImageUrl';
import { researchOutputUrl } from '../../../shared/researchOutputUrl';
import {reportPdfBlocks,reportPdfLead,reportPdfText} from './reportPdfBlocks';
import {reportPdfReferences} from './reportPdfReferences';
const historicalReceiptId=(turnId:string,citationId:string)=>'historical:'+turnId+':'+citationId;
/** Selectable-text PDF with complete prose and source appendix; no silent DOM clipping. */
export async function buildReportPdf(report: StudioReport, signal?: AbortSignal, fontData?: {regular:Uint8Array;bold:Uint8Array;japanese?:Uint8Array;arabic?:Uint8Array;chinese?:Uint8Array}) {
  signal?.throwIfAborted();
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({title:report.title,subject:'Source-backed research report',creator:'God’s Eye Report Studio'});
  // Bundled, licensed fonts: fallback loads only when this report needs its script.
  const fonts:Array<{name:string;style:string;has:(code:number)=>boolean}>=[];
  const addFont=async(path:string,name:string,style:string,supplied?:Uint8Array)=>{
    const load=async()=>{const response=await fetch(path,{credentials:'same-origin',signal});if(!response.ok)throw Error('Report font could not be loaded.');return new Uint8Array(await response.arrayBuffer());};
    const bytes=supplied||await load();if(bytes.length>16*1024*1024||bytes.length<1000)throw Error('Report font is unavailable.');
    let binary='';for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
    const file=name+'-'+style+'.ttf';pdf.addFileToVFS(file,btoa(binary));pdf.addFont(file,name,style);pdf.setFont(name,style);
    const metadata=pdf.getFont().metadata as {characterToGlyph(code:number):number};fonts.push({name,style,has:code=>!!metadata.characterToGlyph(code)});
  };
  await addFont('/fonts/source-serif/SourceSerif4-Regular.ttf','SourceSerif','normal',fontData?.regular);
  await addFont('/fonts/source-serif/SourceSerif4-Bold.ttf','SourceSerif','bold',fontData?.bold);
  const allText=JSON.stringify({investigationSnapshot:report.investigationSnapshot,title:report.title,answer:report.answer,citations:report.citations});
  if(/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(allText))await addFont('/fonts/noto-pdf/GodsEyeJapanese.ttf','PublicationJapanese','normal',fontData?.japanese);
  if(/[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/.test(allText))await addFont('/fonts/noto-pdf/GodsEyeArabic.ttf','PublicationArabic','normal',fontData?.arabic);
  if(/[\u2e80-\u9fff]/.test(allText)&&Array.from(allText).some(c=>/[\u2e80-\u9fff]/.test(c)&&!fonts.some(f=>f.has(c.codePointAt(0)!))))await addFont('/fonts/noto-pdf/GodsEyeChinese.ttf','PublicationChinese','normal',fontData?.chinese);
  const selectFont=(value:string,bold=false)=>{
    const characters=Array.from(value).filter(char=>!/^\s$/.test(char)).map(char=>char.codePointAt(0)!);
    const font=fonts.find(item=>item.name==='SourceSerif'&&item.style===(bold?'bold':'normal')&&characters.every(item.has))||fonts.find(item=>item.name!=='SourceSerif'&&characters.every(item.has));
    if(!font)throw Error('This report includes characters outside the bundled PDF fonts. Its complete text remains in Source data.');pdf.setFont(font.name,font.style);
  };
  const references=reportPdfReferences([...report.citations,...(report.investigationSnapshot?.receipts||[]).map(r=>({id:historicalReceiptId(r.turnId,r.citationId),provider:r.provider,remoteId:r.remoteId,title:r.title,...(r.url?{url:r.url}:{}),...(r.date?{date:r.date}:{})}))]);
  let y = 23, currentSection='Research report';
  const newPage=()=>{pdf.addPage();y=25;pdf.setFont('SourceSerif','normal');pdf.setFontSize(8);pdf.setTextColor(95,115,128);selectFont(reportPdfText(currentSection));pdf.text(reportPdfText(currentSection),20,14);pdf.setDrawColor(205,216,222);pdf.line(20,17,190,17);};
  const ensureSpace = (height: number) => { if (y + height > 276) newPage(); };
  const annotate=(row:string,left:number,baseline:number,size:number)=>{for(const match of row.matchAll(/\[(\d+)\]/g)){const entry=references.entries[Number(match[1])-1];if(entry?.url){const x=left+pdf.getTextWidth(row.slice(0,match.index));pdf.link(x,baseline-size*.32,pdf.getTextWidth(match[0]),size*.43,{url:entry.url});}}};
  const line = (text: string, size = 11, bold = false, left = 20, width = 170) => {
    const value=reportPdfText(references.text(text)).trim().replace(/\n{3,}/g,'\n\n');
    selectFont(value,bold);pdf.setFontSize(size);pdf.setTextColor(35,51,65);const rows = pdf.splitTextToSize(value, width) as string[];
    if(bold)ensureSpace(Math.min(35,rows.length*(size*.43+1.2)+12));else if(rows.length<=4)ensureSpace(rows.length*(size*.43+1.2)+3);
    selectFont(value,bold);pdf.setFontSize(size);pdf.setTextColor(35,51,65);
    for (const row of rows) {signal?.throwIfAborted();if (!row.trim()) {y+=2;continue;}if(y>275){newPage();selectFont(value,bold);pdf.setFontSize(size);pdf.setTextColor(35,51,65);}pdf.text(row,left,y);annotate(row,left,y,size);y+=size*.43+1.2;}
    y+=3;
  };
  const table=(headings:string[],body:string[][])=>{
    if(!headings.length)return;
    const columns=Math.max(headings.length,...body.map(row=>row.length));
    headings=Array.from({length:columns},(_,index)=>headings[index]||'Column '+(index+1));
    if(columns>12){for(const row of body)for(let column=0;column<columns;column++)line(headings[column]+': '+(row[column]||''),9);return;}
    const widths=headings.length===3?[32,55,83]:headings.map(()=>170/headings.length),size=8,rowLine=4;
    const wrap=(cells:string[])=>cells.map((cell,index)=>{const value=reportPdfText(references.text(cell));selectFont(value);pdf.setFontSize(size);return pdf.splitTextToSize(value,widths[index]-6) as string[];});
    const paint=(rows:string[][],header=false)=>{
      const height=Math.max(1,...rows.map(cell=>cell.length))*rowLine+6;
      let x=20;pdf.setFont('SourceSerif',header?'bold':'normal');pdf.setFontSize(size);pdf.setDrawColor(211,220,228);pdf.setLineWidth(.2);
      for(let column=0;column<widths.length;column++){pdf.setFillColor(header?226:249,header?235:251,header?242:252);pdf.rect(x,y,widths[column],height,'FD');pdf.setTextColor(35,51,65);for(const[row,value]of(rows[column]||[]).entries()){selectFont(value,header);pdf.text(value,x+3,y+5+row*rowLine);annotate(value,x+3,y+5+row*rowLine,size);}x+=widths[column];}
      y+=height;
    };
    const headerRows=wrap(headings),headerHeight=Math.max(...headerRows.map(cell=>cell.length))*rowLine+6;
    if(headerHeight>70){for(const values of body)for(const [column,heading]of headings.entries())line(heading+': '+(values[column]||''),9);return;}
    ensureSpace(headerHeight+25);paint(headerRows,true);
    for(const values of body){signal?.throwIfAborted();const rows=wrap(headings.map((_,column)=>values[column]||''));let offset=0,total=Math.max(1,...rows.map(cell=>cell.length));
      if(y+Math.min(total*rowLine+6,55)>275){newPage();paint(headerRows,true);}
      while(offset<total){if(y+rowLine+6>275){newPage();paint(headerRows,true);}const room=Math.max(1,Math.floor((275-y-6)/rowLine)),count=Math.min(room,total-offset);paint(rows.map(cell=>cell.slice(offset,offset+count)));offset+=count;if(offset<total){newPage();paint(headerRows,true);}}
    }
    y+=8;
  };
  const visualSources=(item:Parameters<typeof researchVisualSources>[0])=>{const sources=researchVisualSources(item,report.citations);return [...sources.found.map(source=>{const entry=references.byId.get(source.id);return entry?'['+entry.number+']':source.title;}),...sources.missing.map(ref=>ref+' - source not in this report')].join(', ');};
  const visual = (code: string) => {
    const view = parseResearchVisual(code);
    ensureSpace(40);line(view.title, 14, true);
    if (view.note) line(view.note, 9);
    if (view.kind === 'graph') {
      const graphHeight = view.items.length>8?Math.ceil(view.items.length/2)*20+14:105;
      ensureSpace(graphHeight + 8);
      const center=[...view.items].sort((a,b)=>(view.edges||[]).filter(edge=>edge.source===b.id||edge.target===b.id).length-(view.edges||[]).filter(edge=>edge.source===a.id||edge.target===a.id).length)[0],others=view.items.filter(item=>item.id!==center.id);
      const points = view.items.map((item, index) => ({ item, x: view.items.length>8?index%2?155:55:item.id===center.id?105:105+62*Math.cos(others.findIndex(node=>node.id===item.id)*Math.PI*2/Math.max(1,others.length)-Math.PI/2), y:y+(view.items.length>8?10+Math.floor(index/2)*20:item.id===center.id?52:52+40*Math.sin(others.findIndex(node=>node.id===item.id)*Math.PI*2/Math.max(1,others.length)-Math.PI/2)) }));
      pdf.setDrawColor(112,142,164); pdf.setLineWidth(.3);
      for (const edge of view.edges || []) { const a = points.find(p => p.item.id === edge.source)!, b = points.find(p => p.item.id === edge.target)!; pdf.line(a.x, a.y, b.x, b.y); }
      pdf.setFont('SourceSerif','normal');pdf.setFontSize(7); pdf.setTextColor(33,55,74);
      for (const [index,point] of points.entries()) {pdf.setFillColor(239,245,248);pdf.roundedRect(point.x-18,point.y-7,36,14,2,2,'FD');const label=pdf.splitTextToSize(String(index+1)+'. '+reportPdfText(point.item.label),32) as string[];// A label that needs more than two lines shows its number only; the full label is printed in the list below.
const rows=label.length<=2?label:[String(index+1)+'.'];for(const [row,value]of rows.entries())pdf.text(value,point.x,point.y-1+(rows.length===1?1.6:row*3.3),{align:'center'});}
      y += graphHeight + 5;
      // Retain full labels/details and edge meanings beside the printed graph.
      for (const [index,item] of view.items.entries()) line(String(index+1)+'. '+item.label + (item.detail ? ': ' + item.detail : '') + (visualSources(item) ? ' Sources: '+visualSources(item) : ''), 8);
      for (const edge of view.edges || []) line(view.items.find(item => item.id === edge.source)!.label + ' -> ' + view.items.find(item => item.id === edge.target)!.label + (edge.label ? ': ' + edge.label : ''), 8);
    } else if (view.kind === 'timeline') {
      const ordered = orderedResearchVisualItems(view);
      for (const item of ordered) { ensureSpace(22); pdf.setDrawColor(117,144,166); pdf.line(23,y-3,23,y+13); pdf.setFillColor(70,104,135); pdf.circle(23,y,1.5,'F'); line(researchVisualDateLabel(item.date) + ' - ' + item.label, 10, true,29,161); if (item.detail) line(item.detail, 9,false,29,161); if (visualSources(item)) line('Sources: '+visualSources(item),8,false,29,161); }
    } else if(view.kind==='compare'&&view.items.some(item=>typeof item.value==='string')) {
      table(['Dimension','Recorded comparison','Context and sources'],view.items.map(item=>[item.label,String(item.value??''),[item.detail,visualSources(item)].filter(Boolean).join(' ')]));
    } else {
      if (view.kind === 'scenario') line('Illustrative linear baseline - not a forecast. Interactive scaling remains in the app.', 8);
      const maximum = Math.max(1,...view.items.map(item=>Math.abs(typeof item.value==='number'?item.value:0)));
      for (const item of view.items) { ensureSpace(26); line(item.label + (item.value !== undefined ? ' - ' + item.value.toLocaleString() + ' ' + (view.unit || '') : ''), 10, true); if (typeof item.value==='number') { ensureSpace(10); pdf.setFillColor(item.value < 0 ? 145 : 78, item.value < 0 ? 83 : 116, item.value < 0 ? 93 : 148); pdf.roundedRect(20,y,Math.max(.8,Math.abs(item.value)/maximum*155),3.5,1,1,'F'); y+=8; } if (item.detail) line(item.detail,9); if (visualSources(item)) line('Sources: '+visualSources(item),8); }
    }
  };
  pdf.setFont('SourceSerif','normal');pdf.setFontSize(9);pdf.setTextColor(73,112,133);pdf.text('GOD’S EYE  /  REPORT STUDIO',20,y);y+=13;
  line(report.title, 27, true);line(new Date(report.updatedAt).toLocaleDateString()+' · '+publicationReportSections(report.answer,report.title).length+' sections · '+report.citations.length+' retained source receipts',9);
  pdf.setDrawColor(99,143,158);pdf.setLineWidth(.6);pdf.line(20,y,190,y);y+=11;
  // A report written as of a date names its later and undated sources in the exported copy too (gap 9).
  if (report.asOf) { for (const text of asOfNoteLines(report.citations, report.asOf, (iso) => { const at = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso + 'T12:00:00Z' : iso); return Number.isFinite(at) ? new Date(at).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : iso; }, Intl.DateTimeFormat().resolvedOptions().timeZone)) line(text, 9); y += 4; }
  let imageCount = 0;
  const mapPicture = mapPictureExporter(report, signal);
  const printedMaps = new Set<string>();
  const image = async (url: string, caption: string) => {
    const local = url.startsWith('/api/workspace/originals/');
    if (local) {
      const result = await mapPicture(url);
      if ('omitted' in result) { line(result.omitted, 8); return; }
      const { id, picture } = result;
      if (printedMaps.has(id)) { line(caption + ' · See the earlier map picture.', 9); return; }
      if (picture.width * picture.height > 16_000_000) {
        line('Map picture omitted from the PDF because it exceeds 16 megapixels. Use the original PNG or the standalone web page.', 8);
        return;
      }
      const source = mapPictureCitation(url, report.citations, report.mapEvidence);
      const credit = source && references.byId.get(source.citation.id);
      const height = Math.min(205, 170 * picture.height / picture.width), width = height * picture.width / picture.height;
      ensureSpace(height + 24);
      try {
        // Fit the page in millimetres. Retain all PNG pixels including fine attribution text.
        pdf.addImage(picture.bytes, 'PNG', 20 + (170 - width) / 2, y, width, height, id, 'FAST');
      } catch { line(MAP_PICTURE_UNAVAILABLE, 8); return; }
      printedMaps.add(id);
      y += height + 6;
      line(caption + ' · PNG fitted to page' + (credit ? ' · Source [' + credit.number + ']' : ''), 9);
      return;
    }
    const receipt=report.citations.find(source=>source.image&&(source.image===url || (researchOutputUrl(url) && researchOutputUrl(source.image)===researchOutputUrl(url))));
    const attribution=receipt?references.byId.get(receipt.id):undefined;
    const generated = generatedImageUrl(url), safe = researchOutputUrl(url);
    if ((!generated && !safe) || imageCount++ >= 8 || typeof document === 'undefined') { line('Image not embedded; original link retained: ' + url, 8); return; }
    let objectUrl = '';
    let element: HTMLImageElement | undefined, canvas: HTMLCanvasElement | undefined;
    const imageSignal = AbortSignal.any([AbortSignal.timeout(12000), ...(signal ? [signal] : [])]);
    try {
      const response = await fetch(generated || '/api/connectors/research/image?url=' + encodeURIComponent(safe!), { credentials: 'same-origin', signal: imageSignal });
      if (!response.ok || !/^image\/(?:png|jpeg|webp)$/i.test((response.headers.get('content-type') || '').split(';')[0])) throw Error('Unsupported image');
      const blob = await response.blob();
      if (blob.size > 8 * 1024 * 1024) throw Error('Image exceeded its byte budget');
      objectUrl = URL.createObjectURL(blob); element = new Image(); element.src = objectUrl;
      await new Promise<void>((resolve, reject) => {
        const abort = () => { element!.src = ''; reject(imageSignal.reason); };
        if (imageSignal.aborted) { abort(); return; }
        imageSignal.addEventListener('abort', abort, { once: true });
        element!.decode().then(resolve, reject).finally(() => imageSignal.removeEventListener('abort', abort));
      });
      imageSignal.throwIfAborted();
      const width = Math.min(1400,element.naturalWidth), height = Math.max(1,Math.round(element.naturalHeight*width/element.naturalWidth));
      if (!width || height > 5600) throw Error('Image dimensions unsupported');
      canvas = document.createElement('canvas'); canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d'); if(!ctx)throw Error('Image rendering unavailable'); ctx.fillStyle='#ffffff';ctx.fillRect(0,0,width,height);ctx.drawImage(element,0,0,width,height);
      const printHeight=Math.min(90,170*height/width),printWidth=printHeight*width/height; selectFont(reportPdfText(caption));pdf.setFontSize(9);const captionRows=pdf.splitTextToSize(caption,170) as string[];ensureSpace(printHeight+captionRows.length*5.1+18);
      pdf.addImage(canvas.toDataURL('image/jpeg',.88),'JPEG',20+(170-printWidth)/2,y,printWidth,printHeight);y+=printHeight+6;canvas.width=0;canvas.height=0;
      line(caption+(attribution?' · Source ['+attribution.number+']':''),9);
      const imageReference=references.reference(url);if(imageReference)line('Original image ['+imageReference.number+']',8);
    } catch { signal?.throwIfAborted(); line('Source image unavailable during export. Original link: '+url,8); }
    finally { if(element)element.src=''; if(canvas){canvas.width=0;canvas.height=0;} if(objectUrl)URL.revokeObjectURL(objectUrl); }
  };
  // Live dataset blocks are read once now; the PDF holds the table each one shows at this moment, with its version.
  const datasets = await readDatasetBlocks(report.answer, report.citations, signal);
  // A drawing of a chapter is printed as a picture, whole, at the width of the page (25 Dec 2026: its code was printed).
  const scenes = await reportScenePictures(report, signal);
  const drawingHeight = (picture: { width: number; height: number }) => Math.min(216, 170 * picture.height / picture.width);
  const scene = (code: string) => {
    const picture = scenes.get(code); if (!picture) { line(SCENE_ONLY_IN_APP, 9); return; }
    const height = drawingHeight(picture), width = height * picture.width / picture.height;
    ensureSpace(height + 8); pdf.addImage(picture.bytes, 'PNG', 20 + (170 - width) / 2, y, width, height, undefined, 'FAST'); y += height + 8;
  };
  // Keep authored photos and visuals at their exact narrative position.
  for (const [sectionIndex,section] of publicationReportSections(report.answer,report.title).entries()) {
    // A chapter that starts with a picture goes to the next page with it: its title does not stay behind alone.
    currentSection=section.title;ensureSpace(Math.max(32,reportPdfLead(section.text,code=>{const picture=scenes.get(code);return picture&&drawingHeight(picture);})));line(/^\d+[.)]\s/.test(section.title)?section.title:String(sectionIndex+1).padStart(2,'0')+'  '+section.title,16,true);
    let offset=0;
    const prose=(text:string)=>{for(const block of reportPdfBlocks(text,true)){if(block.kind==='table')table(block.headings,block.rows);else{for(const paragraph of block.text.split(/\n(?=\s*(?:[-*]|\d+[.)])\s)/)){const value=paragraph.replace(/^\s*[-*]\s/,'• ').replace(/^#{1,6}\s+/,'');line(value,11,/^\*\*[^*]+\*\*(?::|$)/.test(value));}}}};
    for(const match of section.text.matchAll(/(^|\n)\s*```([\w+-]*)\s*\n([\s\S]*?)\n\s*```|!\[([^\]\n]{1,300})\]\(([^\s<>]{1,4000})\)/g)){
      prose(section.text.slice(offset,match.index));offset=match.index!+match[0].length;
      if(match[5])await image(match[5],match[4]);else if(match[2]==='godseye-ui'){try{visual(match[3]);}catch{line('An invalid visual is preserved in Source data; it was not fabricated into a chart.',9);}}else if(match[2]==='godseye-scene')scene(match[3]);else if(match[2]==='godseye-dataset'){const found=datasets.get(match[3].trim());if(found&&'view' in found){const block=datasetBlockText(found.block,found.view,iso=>new Date(iso).toLocaleDateString('en-US',{day:'numeric',month:'long',year:'numeric'}));line(block.title,11,true);if(found.block.note)line(found.block.note,9);line(block.caption,9);if(block.rows.length)table(block.headings,block.rows);else line('No rows match.',9);for(const problem of found.view.problems)line(problem,8);}else line('A live dataset table was left out: '+(found&&'error' in found?found.error:'it could not be read')+'.',9);}else if(match[2]==='godseye-market'){try{const chart=parseResearchMarketChart(match[3]);line(`Market chart: ${chart.symbol}, ${chart.range}`,11,true);line(`Drawn in God's Eye from the app's market data when the report is opened there; this file holds no prices for it.${chart.note?' '+chart.note:''}`,9);}catch{line('An invalid market chart block was left out; no chart was made from it.',9);}}else{line(match[2]+' artifact',10,true);line(match[3],8);}
    }
    prose(section.text.slice(offset));y+=6;
  }
  if(report.investigationSnapshot){currentSection='Investigation evidence';newPage();line('Investigation evidence and open questions',20,true);for(const paragraph of investigationReportText(report.investigationSnapshot).split('\n\n'))line(paragraph,9);}
  currentSection='Source references';newPage();line('Source references',20,true);
  line('All retained source titles and links are included below. Repeated retrievals of the same URL are grouped. Retrieval does not independently verify every claim. Exact receipt IDs and the original report text remain in Source data.',9);
  let columnTop=y,column=0;
  const nextColumn=()=>{if(column===0){column=1;y=columnTop;}else{newPage();column=0;columnTop=y;}};
  const columnLine=(value:string,size:number,bold=false)=>{selectFont(reportPdfText(value),bold);pdf.setFontSize(size);pdf.setTextColor(bold?35:80,bold?51:99,bold?65:112);const rows=pdf.splitTextToSize(reportPdfText(value),79) as string[];
    for(const row of rows){if(y>274){nextColumn();selectFont(reportPdfText(value),bold);pdf.setFontSize(size);pdf.setTextColor(bold?35:80,bold?51:99,bold?65:112);}pdf.text(row,20+91*column,y);y+=size*.42+1;}
    y+=1;
  };
  for(const reference of references.entries){
    signal?.throwIfAborted();
    const parts:Array<{text:string;size:number;bold?:boolean;url?:string}>=[{text:'['+reference.number+'] '+reference.titles.join(' / '),size:9,bold:true},...(reference.metadata.length?[{text:reference.metadata.join(' · '),size:8}]:[]),...(reference.originalUrl?[{text:reference.originalUrl,size:7.5,url:reference.url}]:[]),...(!reference.observed?[{text:'Document link · no retained retrieval receipt',size:7.5}]:[]),...(reference.receipts>1?[{text:reference.receipts+' retained retrievals · original IDs in Source data',size:7.5}]:[])];
    const height=parts.reduce((sum,part)=>{selectFont(reportPdfText(part.text),part.bold);pdf.setFontSize(part.size);return sum+(pdf.splitTextToSize(reportPdfText(part.text),79) as string[]).length*(part.size*.42+1)+1;},5);
    if(height<274-columnTop&&y+height>274)nextColumn();
    for(const part of parts){const startPage=pdf.getNumberOfPages(),startY=y,startColumn=column;columnLine(part.text,part.size,part.bold);if(part.url&&startPage===pdf.getNumberOfPages()&&startColumn===column)pdf.link(20+91*column,startY-3,79,y-startY+3,{url:part.url});}
    y+=5;
  }
  for (let page=1;page<=pdf.getNumberOfPages();page++) { pdf.setPage(page);pdf.setFont('SourceSerif','normal');pdf.setFontSize(8);pdf.setTextColor(115,125,135);pdf.setDrawColor(220,226,231);pdf.line(20,284,190,284);pdf.text('God’s Eye · Report Studio',20,289);pdf.text(String(page)+' / '+pdf.getNumberOfPages(),190,289,{align:'right'}); }
  return pdf;
}
export async function exportReportPdf(report: StudioReport, signal?: AbortSignal) {
  const deadline = AbortSignal.any([AbortSignal.timeout(60000), ...(signal ? [signal] : [])]);
  await requireReportAction(report, 'local', deadline);
  const pdf = await buildReportPdf(report, deadline);
  await requireReportAction(report, 'local', deadline);
  deadline.throwIfAborted();
  pdf.save(report.title.replace(/[^\p{L}\p{N}\s._-]/gu, '').slice(0,100) + '.pdf');
}
export async function exportReportJson(report: StudioReport) {
  await requireReportAction(report, 'local');
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'report-studio-' + report.id + '.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
