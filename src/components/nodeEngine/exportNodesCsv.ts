import type {NodeScene,SceneNode} from './nodeScene';

/** A data-backed Build as a table (F-145): one row per node that stands for supplied data (a record, an observation
 * or a calculation), with its evidence id and its position in every arrangement, so the output can be checked,
 * joined and reused, not only looked at. Sampled surface nodes (illustration) are never rows. */
export type NodesCsv={csv:string;rows:number;withEvidence:number};

/** Spreadsheet apps run a cell that starts with one of these as a formula. Labels and details can come from untrusted
 * sources (an imported table, a model's scene), so such text cells are prefixed with an apostrophe. Numbers are not. */
const FORMULA=/^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/;
function cell(value:unknown,text=true){
 let out=value===undefined||value===null?'':String(value);
 if(text&&FORMULA.test(out))out="'"+out;
 return /[",\n\r]/.test(out)?`"${out.replace(/"/g,'""')}"`:out;
}
const isData=(node:Pick<SceneNode,'ref'>)=>node.ref.kind!=='illustration';
const round=(value:number)=>Number.isFinite(value)?Number(value.toPrecision(7)):'';

/** Indices of the scene's data nodes, in scene order. A solid scene keeps its points as one-node parts among
 * millions of sampled nodes; only the parts themselves are tested, so this stays cheap. */
export function dataNodeIndices(scene:NodeScene):number[]{
 const out:number[]=[];
 const add=(index:number)=>{if(out.length>=100000)throw Error('CSV export supports up to 100,000 data nodes. Narrow this data view before exporting.');out.push(index);};
 if(!scene.cloud){scene.nodes.forEach((node,index)=>{if(isData(node))add(index);});return out;}
 const dataParts=new Set(scene.cloud.parts.flatMap((part,index)=>isData(part)?[index]:[]));
 if(!dataParts.size)return out;
 const owner=scene.cloud.part;
 for(let index=0;index<owner.length;index++)if(dataParts.has(owner[index]))add(index);
 return out;
}
export const hasDataNodes=(scene:NodeScene|null|undefined)=>Boolean(scene&&(scene.cloud?scene.cloud.parts.some(isData):scene.nodes.some(isData)));

export function nodesToCsv(scene:NodeScene):NodesCsv{
 const indices=dataNodeIndices(scene),groups=new Map((scene.groups||[]).map(group=>[group.id,group.label]));
 const nodeAt=(index:number):SceneNode=>{
  if(!scene.cloud)return scene.nodes[index];
  const part=scene.cloud.parts[scene.cloud.part[index]];
  return {id:`${part.id}#${index}`,label:part.label,tone:part.tone,ref:part.ref,details:part.details,...(part.group?{group:part.group}:{})};
 };
 const header=['node_id','label','group','kind','evidence_id','tone',...scene.formations.flatMap(formation=>['x','y','z'].map(axis=>`${formation.label} ${axis}`)),'details'];
 let withEvidence=0;
 const encoder=new TextEncoder(),lines=[header.map(name=>cell(name)).join(',')];let bytes=encoder.encode(lines[0]).length+2;
 for(const index of indices){
  const node=nodeAt(index);if(node.ref.id)withEvidence++;
  const positions=scene.formations.flatMap(formation=>[0,1,2].map(axis=>cell(round(formation.positions[index*3+axis]),false)));
  const details=node.details.map(([key,value])=>`${key}: ${value}`).join('; ');
  const line=[cell(node.id),cell(node.label),cell(node.group?groups.get(node.group)||node.group:''),cell(node.ref.kind),cell(node.ref.id),cell(round(node.tone),false),...positions,cell(details)].join(',');
  bytes+=encoder.encode(line).length+2;if(bytes>32*1024*1024)throw Error('This CSV exceeds 32 MiB. Narrow the data view before exporting.');lines.push(line);
 }
 return {csv:lines.join('\r\n')+'\r\n',rows:indices.length,withEvidence};
}
