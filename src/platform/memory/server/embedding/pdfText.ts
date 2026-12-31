import {createRequire} from 'node:module';

/** Text layer of a PDF (no OCR), bounded like Analytics intake: 200 pages, 6 MiB of text.
 * Page renders for visual-document retrieval are a later phase. */
export async function pdfText(bytes:Uint8Array){
 const {PDFParse}=createRequire(typeof __filename==='string'?__filename:import.meta.url)('pdf-parse') as typeof import('pdf-parse');
 const parser=new PDFParse({data:bytes,isEvalSupported:false,useSystemFonts:false,disableFontFace:true});
 try{
  const info=await parser.getInfo();
  if(info.total>200)throw Error('PDF has '+info.total+' pages; the semantic index reads up to 200.');
  const result=await parser.getText({pageJoiner:''});
  const text=result.pages.map(page=>page.text).join('\n\n');
  return text.length>6*1024*1024?text.slice(0,6*1024*1024):text;
 }finally{await parser.destroy();}
}
