import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {intakePdfInputSchema,type IntakeUnit} from '../contracts/intake';
import {intakeHash} from './intakeExtraction';

/** Original bytes and text stay separate; a PDF is never decoded as UTF-8. */
export function intakePdfBytes(raw:unknown){
 const input=intakePdfInputSchema.parse(raw),data=Buffer.from(input.dataBase64,'base64');
 if(!/\.pdf$/i.test(input.name)||data.length===0||data.length>6*1024*1024||data.toString('base64')!==input.dataBase64||data.subarray(0,5).toString()!=='%PDF-')throw Error('Choose a valid PDF of at most 6 MiB.');
 return data;
}
export async function extractIntakePdf(raw:unknown){
 const data=intakePdfBytes(raw),sourceRevision=intakeHash(data);
 const {PDFParse}=createRequire(typeof __filename==='string'?__filename:import.meta.url)('pdf-parse') as typeof import('pdf-parse');
 const parser=new PDFParse({data,isEvalSupported:false,useSystemFonts:false,disableFontFace:true});
 try{
  const info=await parser.getInfo();if(info.total>200)throw Error('PDF intake currently reads up to 200 pages. Split this document before preparing records.');
  const result=await parser.getText({pageJoiner:''}),units:IntakeUnit[]=[];let chars=0;
  for(const page of result.pages){chars+=page.text.length;if(chars>6*1024*1024)throw Error('Extracted PDF text exceeded its local budget. Original retained.');
   for(let start=0;start<page.text.length;start+=4000){const end=Math.min(page.text.length,start+4000);units.push({id:randomUUID(),ordinal:units.length,locator:{kind:'pdf-page',page:page.num,start,end},text:page.text.slice(start,end)});}
  }
  return{bytes:data.length,format:'pdf' as const,sourceRevision,headers:[],pageCount:result.total,units,coverage:`Original PDF retained · ${result.total} pages · ${units.length} extracted text passages. No OCR; scans and diagrams remain visible in the original.`};
 }finally{await parser.destroy();}
}

/** One bounded, host-rendered original page for an explicit native vision request. */
export async function renderIntakePdfPage(raw:unknown,page:number){
 const {PDFParse}=createRequire(typeof __filename==='string'?__filename:import.meta.url)('pdf-parse') as typeof import('pdf-parse');
 const parser=new PDFParse({data:intakePdfBytes(raw),isEvalSupported:false,useSystemFonts:false,disableFontFace:true});
 try{const info=await parser.getInfo({partial:[page],parsePageInfo:true}),size=info.pages.find(item=>item.pageNumber===page);
  if(!size||info.total>200||!Number.isFinite(size.width)||!Number.isFinite(size.height)||size.width<=0||size.height<=0)throw Error('Choose an available PDF page.');
  const desiredWidth=Math.max(1,Math.floor(Math.min(1400,1800*size.width/size.height))),result=await parser.getScreenshot({partial:[page],desiredWidth,imageBuffer:true,imageDataUrl:false});
  const image=result.pages[0];if(!image||image.width*image.height>2600000||image.data.length>6*1024*1024)throw Error('This page exceeds the bounded visual-reading budget.');
  return{data:image.data,mime:'image/png' as const};
 }finally{await parser.destroy();}
}
