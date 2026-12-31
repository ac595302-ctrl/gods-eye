import {memoryRecordType} from '../../../shared/memoryRecordPresentation';

/** Bounded label pilot. Reuses the renderer's collision-aware camera overlay;
 * no force restart, timer, per-node fetch or new animation loop. */
type CaptionNode={id:string;entity?:{type?:string;metadata?:Record<string,unknown>}};
type CaptionLink={source:unknown;target:unknown};
/** A large map ranks this many records for names; the label layer names the first 140 of them that are in view. */
export const CAPTION_CANDIDATES=4000;
export function neuralCaptionNodeIds(nodes:readonly CaptionNode[],links:readonly CaptionLink[],anchors:readonly string[]=[]):string[] {
  const degree=new Map<string,number>(),preferred=new Set(anchors);
  const id=(value:unknown)=>String(value&&typeof value==='object'?(value as {id?:string}).id:value);
  const isSemantic=(node:CaptionNode)=>memoryRecordType({kind:String(node.entity?.metadata?.worldMemoryKind||(node.entity?.type==='document'?'evidence':'entity')),subtype:node.entity?.type})!=='source';
  for(const link of links)for(const key of [id(link.source),id(link.target)])degree.set(key,(degree.get(key)||0)+1);
  // Compute classification once per candidate, outside the comparison sort.
  const ranked = nodes.map(node => {
    const key = String(node.id);
    return { key, score: (preferred.has(key) ? 2 : 0) + Number(isSemantic(node)), count: degree.get(key) ?? 0 };
  });
  ranked.sort((a,b) => b.score - a.score || b.count - a.count || a.key.localeCompare(b.key));
  return ranked.slice(0, CAPTION_CANDIDATES).map(entry => entry.key);
}
