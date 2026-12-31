import { graphExportSummary, parseGraphExportPacket, type GraphExportPacket } from './graphExportPacket';
import { graphExportTables, enforceGraphExportText } from './graphExportTables';
import { graphExportFigure, graphFigureSupported } from './graphExportFigure';

import { graphEscape } from './graphExportText';

export function graphExportGraphMl(raw: unknown): string {
  const packet=parseGraphExportPacket(raw);
  const nodes=new Map(packet.nodes.map((item,index)=>[item.objectId,'n'+index]));
  const keys = [
    ['scope','graph'],['sources','graph'],['objectId','node'],['revision','node'],['title','node'],['kind','node'],['subtype','node'],['reviewStatus','node'],['epistemicClass','node'],
    ['nodeLocation','node'],['nodeTime','node'],['nodeSources','node'],['nodeOriginals','node'],
    ['relationId','edge'],['relationRevision','edge'],['relationKey','edge'],['sourceObjectId','edge'],['targetObjectId','edge'],
    ['direction','edge'],['relationType','edge'],['label','edge'],['status','edge'],['epistemicStatus','edge'],
    ['validationStatus','edge'],['basis','edge'],['scheme','edge'],['validity','edge'],['edgeSources','edge'],['edgeOriginals','edge'],
  ];
  const data=(name:string,value:unknown)=>value===null||value===undefined?'':`<data key="${name}">${graphEscape(typeof value==='object'?JSON.stringify(value):value)}</data>`;
  const nodeRows=packet.nodes.map(item=>`<node id="${nodes.get(item.objectId)}">${data('objectId',item.objectId)}${data('revision',item.revision)}${data('title',item.title)}${data('kind',item.kind)}${data('subtype',item.subtype)}${data('reviewStatus',item.reviewStatus)}${data('epistemicClass',item.epistemicClass)}${data('nodeLocation',item.location)}${data('nodeTime',item.observedAt)}${data('nodeSources',item.sourceIds)}${data('nodeOriginals',item.originals)}</node>`);
  const edgeRows=packet.relations.map((item,index)=>`<edge id="e${index}" source="${nodes.get(item.sourceObjectId)}" target="${nodes.get(item.targetObjectId)}" directed="${item.direction==='directed'}">${data('relationId',item.relationId)}${data('relationRevision',item.revision)}${data('relationKey',item.relationKey)}${data('sourceObjectId',item.sourceObjectId)}${data('targetObjectId',item.targetObjectId)}${data('direction',item.direction)}${data('relationType',item.relationType)}${data('label',item.label)}${data('status',item.status)}${data('epistemicStatus',item.epistemicStatus)}${data('validationStatus',item.validationStatus)}${data('basis',item.basis)}${data('scheme',item.scheme)}${data('validity',{from:item.validFrom,to:item.validTo,fromPrecision:item.validFromPrecision,toPrecision:item.validToPrecision})}${data('edgeSources',item.sourceIds)}${data('edgeOriginals',item.originals)}</edge>`);
  return enforceGraphExportText('<?xml version="1.0" encoding="UTF-8"?>\n<graphml xmlns="http://graphml.graphdrawing.org/xmlns">' +
    keys.map(([name,forType])=>`<key id="${name}" for="${forType}" attr.name="${name}" attr.type="${name==='revision'||name==='relationRevision'?'long':'string'}"/>`).join('') +
    '<graph id="G" edgedefault="directed">'+data('scope',graphExportSummary(packet))+data('sources',packet.sources)+nodeRows.join('')+edgeRows.join('')+'</graph></graphml>');
}

function safeFigure(packet:GraphExportPacket) {
  return graphFigureSupported(packet) ? graphExportFigure(packet).svg : '<p>This selection exceeds the readable diagram limit. All approved data remains in the tables below. Narrow the selection for a separate figure.</p>';
}

export function graphExportHtml(raw: unknown): string {
  const packet=parseGraphExportPacket(raw);
  const tables=graphExportTables(packet).map(table=>`<section><h2>${graphEscape(table.name)}</h2><div class="table"><table><thead><tr>${table.columns.map(column=>`<th scope="col">${graphEscape(column.name)}</th>`).join('')}</tr></thead><tbody>${table.rows.map(row=>'<tr>'+row.map(cell=>'<td>'+graphEscape(cell)+'</td>').join('')+'</tr>').join('')}</tbody></table></div></section>`).join('');
  return enforceGraphExportText(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${graphEscape(packet.title)}</title><style>body{margin:24px auto;padding:0 24px;max-width:1600px;font:15px/1.5 system-ui,sans-serif;color:#132333;background:white}h1{font-size:32px;letter-spacing:-.04em;overflow-wrap:anywhere}h2{margin:26px 0 10px}svg{width:100%;height:auto;display:block}table{border-collapse:collapse;min-width:100%;font-size:14px}th,td{border:1px solid #d0dce4;padding:8px 12px;min-width:100px;max-width:360px;text-align:left;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap}th{background:#eaf0f4}.table{overflow-x:auto}caption{text-align:left}</style></head><body><main><h1>${graphEscape(packet.title)}</h1><p>Exact approved graph selection. This document is not a complete Memory backup; current source access must be rechecked before reuse.</p>${safeFigure(packet)}${tables}</main></body></html>`);
}
