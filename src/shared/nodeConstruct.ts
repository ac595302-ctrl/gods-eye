import {z} from 'zod';
import {nodeSceneSpecSchema,type NodeSceneSpec} from './nodeSceneSpec';
import {readNodeSceneSnapshot,type NodeSceneSnapshot} from './nodeSceneSnapshot';
import {composedSceneStateSchema,type ComposedSceneState} from './neuralSceneComposition';

export type SavedNodeConstruct={spec?:NodeSceneSpec;snapshot?:NodeSceneSnapshot;composedScene?:ComposedSceneState}&{coordinateSpace?:'map'|'source';layoutRecordIds?:string[];evidenceIds:string[];memoryRecordIds:string[];model?:string;effort?:string;request:string;attachmentExcerpt?:{id:string;title:string;text:string;original?:BuildInputOriginal};referencePicture?:BuildInputOriginal&{title:string}};
/** A Build input kept whole in the canonical originals store (F-165). The construct record lists the same id in its
 * originalIds, so the complete file travels with the record, its policy and its recovery. */
export type BuildInputOriginal={originalId:string;sha256:string;bytes:number};
const buildInputOriginal=z.object({originalId:z.string().regex(/^[A-Za-z0-9._:-]{1,180}$/),sha256:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().min(0)}).strict();
/** Shared readable contract; does not import geometry or allocate the sampled nodes. */
export function readNodeConstruct(source:unknown):SavedNodeConstruct|null{
 const root=(source&&typeof source==='object'?source:{}) as Record<string,any>;
 const content=[root.content,root.data?.content,root.data,root].find(item=>item&&typeof item==='object'&&(item.spec||item.snapshot||item.composedScene));
 if(!content)return null;
 if(content.constructVersion!==undefined&&content.constructVersion!==1&&content.constructVersion!==2&&content.constructVersion!==3&&content.constructVersion!==4)return null;
 const variantCount=Number(Boolean(content.spec))+Number(Boolean(content.snapshot))+Number(Boolean(content.composedScene));
 if(variantCount!==1)return null;
 const snapshot=content.snapshot&&content.constructVersion===2?readNodeSceneSnapshot(content.snapshot):null;
 const composed=content.composedScene&&(content.constructVersion===3||content.constructVersion===4)?composedSceneStateSchema.safeParse(content.composedScene):null;
 const captures=composed?.success?composed.data.constructs.flatMap(c=>c.capture?[c.capture]:[]):[];
 if(captures.length&&content.constructVersion!==4||content.constructVersion===4&&!captures.length)return null;
 // The canonical adapter attaches these exact original IDs to the retained source.
 if(captures.length&&(!Array.isArray(content.originalIds)||captures.some(c=>!content.originalIds.includes(c.originalId))))return null;
 const parsed=nodeSceneSpecSchema.safeParse(content.spec);
 if(!parsed.success&&!snapshot&&!composed?.success)return null;
 if(content.constructVersion===2&&!snapshot||(content.constructVersion===3||content.constructVersion===4)&&!composed?.success)return null;
 if(snapshot&&(content.layoutRecordIds!==undefined||content.coordinateSpace!==undefined))return null;
 const references=z.array(z.string().min(1).max(300)).max(200);
 const memory=references.safeParse(content.memoryRecordIds||[]),evidence=references.safeParse(Array.isArray(content.evidenceIds)?content.evidenceIds.filter((id:unknown)=>typeof id==='string'):[]);
 const layout=content.layoutRecordIds===undefined?undefined:z.array(z.string().min(1).max(300)).min(1).max(200).safeParse(content.layoutRecordIds);
 if(layout&&(!layout.success||new Set(layout.data).size!==layout.data.length))return null;
 if(layout?.success&&parsed.success){const ids=new Set(layout.data);if(parsed.data.parts.length||parsed.data.points.length!==ids.size||parsed.data.points.some(point=>!point.evidenceId||!ids.has(point.evidenceId))||new Set(parsed.data.points.map(point=>point.evidenceId)).size!==ids.size)return null;}
 if(layout?.success&&composed?.success){const grouped=new Set(composed.data.constructs.flatMap(c=>c.memberRecordIds||[]));const ids=new Set(layout.data);if([...grouped].some(id=>!ids.has(id)))return null;}
 if(!memory.success||!evidence.success||typeof content.request==='string'&&content.request.length>4000)return null;
 const excerpt=z.object({id:z.string().max(300),title:z.string().max(400),text:z.string().max(6000),original:buildInputOriginal.optional()}).safeParse(content.attachmentExcerpt);
 const picture=buildInputOriginal.extend({title:z.string().min(1).max(400)}).safeParse(content.referencePicture);
 // A complete original is claimed only when the record also attaches it; otherwise the excerpt stays an excerpt.
 const attachedOriginals=new Set(Array.isArray(content.originalIds)?content.originalIds:[]);
 const keptExcerpt=excerpt.success?(excerpt.data.original&&!attachedOriginals.has(excerpt.data.original.originalId)?{id:excerpt.data.id,title:excerpt.data.title,text:excerpt.data.text}:excerpt.data):null;
 const keptPicture=picture.success&&attachedOriginals.has(picture.data.originalId)?picture.data:null;
 if(content.coordinateSpace!==undefined&&!['map','source'].includes(content.coordinateSpace))return null;
 // A table view is source-backed: it is readable only with its complete file attached (F-165).
 if(snapshot?.recipe.translator==='table'&&!keptExcerpt?.original)return null;
 const geometry=composed?.success?{composedScene:composed.data}:snapshot?{snapshot}:{spec:parsed.success?parsed.data:undefined!};
 return {...geometry,...(content.coordinateSpace?{coordinateSpace:content.coordinateSpace}:{}),...(layout?.success?{layoutRecordIds:layout.data}:{}),request:typeof content.request==='string'?content.request:'',memoryRecordIds:[...new Set(memory.data)],evidenceIds:[...new Set(evidence.data)],...(typeof content.model==='string'?{model:content.model}:{}),...(typeof content.effort==='string'?{effort:content.effort}:{}),...(keptExcerpt?{attachmentExcerpt:keptExcerpt}:{}),...(keptPicture?{referencePicture:keptPicture}:{})};
}
export const constructNodeCount=(spec:NodeSceneSpec)=>spec.points.length+spec.parts.reduce((sum,part)=>sum+part.count*(part.repeat?.times||1)*(part.mirror?2:1),0);
export const composedSceneNodeCount=(scene:ComposedSceneState)=>scene.constructs.reduce((sum,c)=>sum+(c.spec?constructNodeCount(c.spec):c.memberRecordIds?.length||0),0);

/** Searchable meaning of a construct, with a locator back to its complete
 * retained geometry. Typed-array bytes are storage, not natural-language input. */
export function nodeConstructSearchText(payload:unknown):string|null{
 const saved=readNodeConstruct(payload);if(!saved)return null;
 if(saved.composedScene){
  const pieces=[saved.composedScene.title,saved.request];
  for(const c of saved.composedScene.constructs){
   pieces.push(c.label);
   if(c.capture)pieces.push(`Retained ${c.capture.format} capture: ${c.capture.name}; ${c.capture.splatCount} splats; ${c.capture.orient}; complete original attached. Renderer not available; excluded from CAD.`);
   if(c.spec){
    pieces.push(c.spec.title,c.spec.summary,c.spec.basis.note);
    for(const g of c.spec.groups)pieces.push(g.label);
    for(const n of [...c.spec.parts,...c.spec.points])pieces.push(n.label,...n.details.map(([k,v])=>k+': '+v));
   }
  }
  return pieces.filter(Boolean).join('\n');
 }
 const spec=saved.spec,scene=saved.snapshot?.scene;
 const pieces=[spec?.title||scene!.title,saved.request,spec?.summary||scene!.legend,spec?.basis.note||scene!.basis.note];
 const groups=spec?.groups||scene?.groups||[];for(const group of groups)pieces.push(group.label);
 const nodes=spec?[...spec.parts,...spec.points]:[...scene!.nodes,...(scene!.cloud?.parts||[])];
 for(const node of nodes)pieces.push(node.label,...node.details.map(([key,value])=>key+': '+value));
 for(const view of spec?.arrangements||scene!.formations)pieces.push(view.label,view.description,...view.axes.map(axis=>axis.label));
 if(saved.snapshot?.recipe.translator==='rna')pieces.push('RNA sequence: '+saved.snapshot.recipe.sequence);
 return pieces.filter(Boolean).join('\n');
}
