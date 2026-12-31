import { graphDiagram } from '../../../shared/graphDiagram';
import { parseGraphExportPacket, type GraphExportPacket } from './graphExportPacket';
import { graphEscape } from './graphExportText';

export const GRAPH_FIGURE_LIMITS = { nodes: 12, relations: 24, textLength: 2000, pixels: 4_000_000, maxHeight: 2400 } as const;
type Figure = { svg: string; width: number; height: number };
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function wrap(value: string, width: number): string[] {
  const rows: string[] = []; let line = '';
  // A visual's spaces may flow as on a page. No words are cut out; very long
  // unbroken words wrap as grapheme clusters. Structured formats keep exact text.
  for (const word of value.replace(/\s+/g,' ').trim().split(' ')) {
    const glyphs = Array.from(segmenter.segment(word), chunk=>chunk.segment);
    if (line && Array.from(segmenter.segment(line+' '+word)).length <= width) { line += ' '+word; continue; }
    if (line) rows.push(line);
    while (glyphs.length > width) rows.push(glyphs.splice(0,width).join(''));
    line=glyphs.join('');
  }
  if(line||!rows.length) rows.push(line);
  return rows;
}
function label(namespace: 'N'|'R', index: number) { return namespace + String(index+1).padStart(2,'0'); }
function legend(packet: GraphExportPacket) {
  const nodes=new Map(packet.nodes.map((node,index)=>[node.objectId,label('N',index)]));
  return [
    ...packet.nodes.map((node,index)=>`${label('N',index)} · ${node.title}`),
    ...packet.relations.map((relation,index)=>`${label('R',index)} · ${nodes.get(relation.sourceObjectId)} ${relation.direction==='directed'?'→':'↔'} ${nodes.get(relation.targetObjectId)} · ${relation.label} (${relation.status})`),
  ].flatMap(item=>wrap(item,38));
}
const width=1600;
function layoutHeight(packet: GraphExportPacket) {
  const header=wrap(packet.title,48).length*36 + wrap('Scope · '+packet.scope.origin+' · '+packet.scope.profile+' · '+packet.scope.label,78).length*20 + 136;
  const diagram=graphDiagram(packet.nodes,packet.relations);
  const graphic=diagram?Math.ceil(diagram.height*1.4):packet.relations.length*34+24+Math.ceil(packet.nodes.length/6)*36;
  const body=Math.max(100+graphic,legend(packet).length*21+78);
  return {header,body,height:header+body+48,diagram};
}
export function graphFigureSupported(packet: GraphExportPacket): boolean {
  if(packet.nodes.length>GRAPH_FIGURE_LIMITS.nodes||packet.relations.length>GRAPH_FIGURE_LIMITS.relations) return false;
  if(packet.title.length+packet.scope.label.length+packet.nodes.reduce((sum,node)=>sum+node.title.length,0)+packet.relations.reduce((sum,edge)=>sum+edge.label.length,0)>GRAPH_FIGURE_LIMITS.textLength) return false;
  const {height}=layoutHeight(packet);
  return height<=GRAPH_FIGURE_LIMITS.maxHeight&&width*height<=GRAPH_FIGURE_LIMITS.pixels;
}

// A3 landscape for this page only. Check the smallest text (12px) at
// physical page size. Both the preview and the PDF writer use this test.
export function graphPdfDiagram(packet:GraphExportPacket){
  if(!graphFigureSupported(packet))return null;
  const {height}=layoutHeight(packet);
  const scale=Math.min((420-36)/width,(297-36)/height);
  return 12*scale*72/25.4>=7?{width:width*scale,height:height*scale}:null;
}

/** Exact selected graph, numbered node/edge glyphs and a complete readable key.
 * No screenshots, arbitrary SVG fragments, remote assets or inferred edges. */
export function graphExportFigure(raw: unknown): Figure {
  const packet=parseGraphExportPacket(raw);
  if(!graphFigureSupported(packet)) throw Error('This graph exceeds the readable figure limit. Narrow its selection or use the complete structured export.');
  const {header,body,height,diagram}=layoutHeight(packet);
  const start=header+82;
  const nodeIndex=new Map(packet.nodes.map((node,i)=>[node.objectId,i]));
  const lines=packet.relations.map((relation,i)=>{
    const arrow=relation.direction==='directed'?' marker-end="url(#graph-arrow)"':'';
    const dash=relation.status==='draft'?' stroke-dasharray="7 5"':'';
    const name=label('R',i);
    if(!diagram){
      // Keep every direction and review state when crossings would obscure a link.
      const y=start+16+i*34;
      const a=label('N',nodeIndex.get(relation.sourceObjectId)!);
      const b=label('N',nodeIndex.get(relation.targetObjectId)!);
      return `<g font-size="15" font-weight="600"><text x="170" y="${y+5}">${a}</text><path d="M225 ${y} L709 ${y}" fill="none" stroke="#426b88" stroke-width="2"${dash}${arrow}/><text x="738" y="${y+5}">${b}</text><text x="467" y="${y+5}" text-anchor="middle" stroke="#f9fbfc" stroke-width="6" paint-order="stroke">${name}</text></g>`;
    }
    const {path,label:p}=diagram.routes[i];
    return `<path d="${path}" fill="none" stroke="#426b88" stroke-width="1.75"${dash}${arrow}/><rect x="${p.x-15}" y="${p.y-9}" width="30" height="18" rx="5" stroke="#cedce5" fill="white"/><text x="${p.x}" y="${p.y+3.6}" font-size="10" fill="#132c40" font-weight="600" text-anchor="middle">${name}</text>`;
  }).join('');
  const nodes=packet.nodes.map((_,i)=>{
    const p=diagram?.nodes[i]??{x:142+(i%6)*132,y:start+packet.relations.length*34+35+Math.floor(i/6)*36};
    const r=diagram?22:17;
    return `<circle cx="${p.x}" cy="${p.y}" r="${r}" fill="#ecf4f9" stroke="#2c6e9c" stroke-width="1.5"/><text x="${p.x}" y="${p.y+4}" font-size="12" font-weight="600" text-anchor="middle" fill="#17354a">${label('N',i)}</text>`;
  }).join('');
  const plot=diagram?`<g transform="translate(80 ${start}) scale(1.4)">${lines}${nodes}</g>`:lines+nodes;
  const titleRows=wrap(packet.title,48);
  const scopeRows=wrap('Scope · '+packet.scope.origin+' · '+packet.scope.profile+' · '+packet.scope.label,78);
  const note=`Authorized ${packet.receipt.authorizedAt} · ${packet.nodes.length} nodes · ${packet.relations.length} relations · ${packet.sources.length} source versions`;
  const omissions=`Scope omissions: ${packet.scope.omissions.nodes} nodes · ${packet.scope.omissions.relations} relations · ${packet.scope.omissions.sources} sources`;
  const content=`<title>${graphEscape(packet.title)}</title><desc>Exact approved graph selection. Numbered nodes and links are identified in the visible key. Directed arrows and dashed drafts are explicit.</desc>
    <defs><marker id="graph-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L8 4 L0 8 Z" fill="#426b88"/></marker></defs>
    <rect width="${width}" height="${height}" fill="#fff"/>
    <g font-family="system-ui,sans-serif" fill="#132333">
      ${titleRows.map((row,index)=>`<text x="48" y="${54+index*36}" font-size="30" font-weight="600">${graphEscape(row)}</text>`).join('')}
      ${scopeRows.map((row,index)=>`<text x="48" y="${54+titleRows.length*36+index*20}" font-size="15">${graphEscape(row)}</text>`).join('')}
      <text x="48" y="${header-62}" font-size="15">${graphEscape(note)}</text>
      <text x="48" y="${header-39}" font-size="15">${graphEscape(omissions)}</text>
      <rect x="42" y="${header}" width="860" height="${body}" fill="#f9fbfc" stroke="#cedce5" rx="12"/>
      <rect x="926" y="${header}" width="630" height="${body}" fill="#fff" stroke="#cedce5" rx="12"/>
      <text x="68" y="${header+32}" font-size="17" font-weight="600">Exact selected relationships</text>
      <text x="68" y="${header+58}" font-size="14">Arrow = directed · line = symmetric · dashes = draft</text>
      ${plot}
      <text x="952" y="${header+32}" font-size="17" font-weight="600">Node and relationship key</text>
      ${legend(packet).map((row,index)=>`<text x="952" y="${header+62+index*21}" font-size="15">${graphEscape(row)}</text>`).join('')}
      <text x="48" y="${height-24}" font-size="12">Proof ${packet.receipt.proofDigest} · Exact IDs and source receipts in the structured export.</text>
    </g>`;
  return {svg:`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">${content}</svg>`,width,height};
}
