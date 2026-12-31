import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {runtimeClientDirectory} from '../../../server/runtimePaths';
import type {NativeGraphFormat} from '../../../shared/desktopGraphExport';
import {graphExportJson,graphExportCsvZip,graphExportXlsx} from './graphExportTables';
import {graphExportGraphMl,graphExportHtml} from './graphExportMarkup';
import {graphExportFigure} from './graphExportFigure';
import {graphExportPng,graphExportPdf} from './graphExportBinary';
import {GRAPH_EXPORT_LIMITS,parseGraphExportPacket} from './graphExportPacket';

// The existing file worker receives the approved projection only, never a
// user-selected pathname, free-form markup, font or external resource.
export async function encodeGraphFile(bytes:Buffer,format:NativeGraphFormat):Promise<Uint8Array>{
  if(bytes.length>GRAPH_EXPORT_LIMITS.packetBytes)throw Error('Selection too large.');
  const packet=parseGraphExportPacket(JSON.parse(bytes.toString('utf8')));
  if(packet.receipt.exportPolicy!=='allowed'||packet.receipt.sensitivity==='sensitive')throw Error('Not approved for local export.');
  const text=(value:string)=>new TextEncoder().encode(value);
  switch(format){
    case 'json':return text(graphExportJson(packet));
    case 'csv':return new Uint8Array(graphExportCsvZip(packet));
    case 'graphml':return text(graphExportGraphMl(packet));
    case 'html':return text(graphExportHtml(packet));
    case 'xlsx':return new Uint8Array(graphExportXlsx(packet));
    case 'svg':return text(graphExportFigure(packet).svg);
    case 'png':return new Uint8Array(await graphExportPng(packet));
    case 'pdf':return new Uint8Array(await graphExportPdf(packet,{
      regular:await readFile(join(runtimeClientDirectory(),'fonts','source-serif','SourceSerif4-Regular.ttf')),
    }));
    default:throw Error('Unsupported file type.');
  }
}
