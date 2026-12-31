import {pictureCodec} from '../../media/server/smallPicture';
import { GRAPH_FIGURE_LIMITS, graphExportFigure, graphPdfDiagram } from './graphExportFigure';
import { graphExportTables, enforceGraphExportBytes } from './graphExportTables';
import { parseGraphExportPacket } from './graphExportPacket';

/** Server-only rasterization of generated static SVG. No supplied markup is
 * accepted. The request/worker owner rechecks authorization before release. */
export async function graphExportPng(raw: unknown, signal?: AbortSignal): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const figure=graphExportFigure(raw);
  const sharp=pictureCodec();if(!sharp)throw Error('Graph image processing is unavailable.');
  const {data,info}=await sharp(Buffer.from(figure.svg),{limitInputPixels:GRAPH_FIGURE_LIMITS.pixels,animated:false}).png().toBuffer({resolveWithObject:true});
  signal?.throwIfAborted();
  if(info.width!==figure.width||info.height!==figure.height||info.width*info.height>GRAPH_FIGURE_LIMITS.pixels)
    throw Error('The graph figure could not be rasterized at its approved size.');
  enforceGraphExportBytes(data);return data;
}

/** The caller supplies bundled licensed fonts from the application's existing
 * report font owner. No file is opened by this serializer. */
export type GraphPdfFonts = { regular: Uint8Array; fallbacks?: readonly Uint8Array[] };
export async function graphExportPdf(raw: unknown, fonts: GraphPdfFonts, signal?: AbortSignal): Promise<ArrayBuffer> {
  const packet=parseGraphExportPacket(raw);
  signal?.throwIfAborted();
  const {jsPDF}=await import('jspdf');
  const pdf=new jsPDF({unit:'mm',format:'a4',compress:true});
  pdf.setProperties({title:packet.title,subject:'Exact approved graph selection',creator:"God's Eye"});
  const faces=[fonts.regular,...(fonts.fallbacks||[])];
  if(faces.length>4||faces.some(font=>font.byteLength<1000||font.byteLength>16*1024*1024))throw Error('Bundled graph PDF fonts are unavailable.');
  const coverage=faces.map((font,index)=>{
    const name='GraphFont'+index,file=name+'.ttf';
    pdf.addFileToVFS(file,Buffer.from(font).toString('base64'));pdf.addFont(file,name,'normal');pdf.setFont(name);
    const metadata=pdf.getFont().metadata as { characterToGlyph(code:number):number };
    return {name,has:(code:number)=>Boolean(metadata.characterToGlyph(code))};
  });
  function useFont(value:string){
    const points=Array.from(value).filter(character=>!/\s/u.test(character)).map(character=>character.codePointAt(0)!);
    const face=coverage.find(candidate=>points.every(candidate.has));
    if(!face)throw Error('A graph field uses characters not covered by the bundled PDF fonts. Use the complete Unicode HTML or JSON export.');
    pdf.setFont(face.name);
  }
  let y=19;
  function page(diagram=false){signal?.throwIfAborted();if(pdf.getNumberOfPages()>=200)throw Error('This graph PDF exceeds its page budget. Use the complete structured export.');pdf.addPage(diagram?'a3':'a4',diagram?'landscape':'portrait');y=19;}
  function line(text:string,size=10){
    signal?.throwIfAborted();useFont(text);pdf.setFontSize(size);pdf.setTextColor(19,35,51);
    const rows=pdf.splitTextToSize(text,174) as string[];
    for(const row of rows){const height=size*.46;if(y+height>278)page();pdf.text(row,18,y);y+=height;}
    y+=2;
  }
  line(packet.title,19);
  line('Exact approved graph selection. Current source access must be rechecked before reuse.');
  const diagram=graphPdfDiagram(packet);
  if(diagram){
    const png=await graphExportPng(packet,signal);
    page(true);pdf.addImage(png,'PNG',18,18,diagram.width,diagram.height);page();
  }else line('This selection exceeds the readable diagram limit. All approved records and relationships are listed below.');
  for(const table of graphExportTables(packet)){
    if(y+20>278)page();
    line(table.name,14);
    for(let index=0;index<table.rows.length;index++){
      if(y+14>278)page();line('Row '+(index+1),10);
      const row=table.rows[index];
      for(let at=0;at<table.columns.length;at++)line(table.columns[at].name+': '+String(row[at]??''));
      y+=3;
    }
  }
  signal?.throwIfAborted();const bytes=pdf.output('arraybuffer');enforceGraphExportBytes(bytes);return bytes;
}
