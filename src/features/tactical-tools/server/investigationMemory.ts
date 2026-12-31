import {findingPoint} from '../contracts/mapFinding';
import {researchModelsMayReadOnServer} from '../../../platform/memory/server/adapter/memoryAdapterRoutes';
import {createHash} from 'node:crypto';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import type {WorldMemoryPromotionObjectInput,WorldMemoryPromotionRelationInput} from '../../../types/worldMemory';
import {investigationText,TOOL_IDS,type ToolResult} from '../contracts/investigate';

const SUBTYPE={domain:'internet_domain','ip-address':'ip_address',organization:'organization',wallet:'crypto_address',account:'online_account',page:'web_page',aircraft:'aircraft',vulnerability:'security_vulnerability'} as const;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
/** What the record says when another feature reads it: the summary, then the facts and rows with their sources. */
const findingText=(result:ToolResult,text:string)=>[result.summary,text.split('\n').filter(line=>line.trim()&&!line.includes(result.summary)).join('\n')].join('\n').slice(0,8000);
/** One finding per tool and subject (reading it again revises it), and one record per thing it names, joined by the
 * relations the sources state. Shared identifiers use the same keys as the rest of the app. */
/** Where findings saved on 17 and 18 Dec 2026 kept only the data their visuals are drawn from. Still read; not written. */
export const INVESTIGATION_VISUALS_NAMESPACE='investigation-visuals';
/** The whole result as the tool gave it, with the data its visuals are drawn from (18 Dec 2026), so Tactical Tools can
 * open a saved finding again as it was. Kept under the finding's own source. Over 900 KB the visual data is left out
 * and the record says so; a result still over the bound without it is kept as text only. A source's payload cannot be
 * overwritten, and saving the same subject again revises the same source, so each saved version has its own name:
 * the record's metadata.result names the current one. (Saving changed visual data again used to fail with 409.) */
export const INVESTIGATION_RESULT_NAMESPACE='investigation-result';
const RESULT_BYTES=900_000;
const fits=(value:unknown)=>Buffer.byteLength(JSON.stringify(value))<=RESULT_BYTES;
export function retainInvestigation(memory:IntelRuntimeStore,result:ToolResult,fromLens=false){
 const plain={...result,extra:null},withVisuals=result.extra!=null&&fits(result),kept=withVisuals?result:fits(plain)?plain:null;
 const visualsOmitted=result.extra!=null&&!withVisuals?'The visual data was over 900 KB and was not kept.':undefined;
 const base=`investigation:${result.tool}:${result.subject.toLowerCase()}`.slice(0,300),text=investigationText(result),revision=hash([base,text,...(kept?[hash(kept)]:[])]);
 const namespace=`${INVESTIGATION_RESULT_NAMESPACE}-${revision}`;
 const personal=result.tool==='mail'||result.tool==='username',sensitivity=personal?'sensitive' as const:'internal' as const;
 // A new public result may be shared on its first save. A retry may
 // recover the exact committed answer, never upgrade or repair a source.
 const sourceId='investigation:'+hash(base);
 let recovered:string|null=null;
 if(fromLens){
  const refused=()=>Object.assign(Error('This lookup cannot be shared with Lens. Its existing permissions are unchanged.'),{statusCode:409});
  if(personal||result.tool==='shadow'||!TOOL_IDS.includes(result.tool)||!kept||visualsOmitted)throw refused();
  try{recovered=memory.lensMemoryOwner().lookupReplay(sourceId,base,revision,namespace,kept);}
  catch{throw refused();}
 }
 if(!recovered){
  const ingress=memory.ingestWorldMemoryEnvelopeV2({schemaVersion:2,idempotencyKey:`investigation:${revision}`,producerId:'investigation-tools',originClass:'raw_observation',
   packet:{id:sourceId,title:result.title.slice(0,200),sourceApp:'tools',sourceKind:'manual_packet',scopeKey:'investigation',sensitivity,text,tags:['investigation',result.tool],labels:['Investigation',result.tool],
    metadata:{schemaVersion:1,basis:'public_record_lookup',tool:result.tool,subject:result.subject,retrievedAt:result.retrievedAt,sources:result.sources,failed:result.failed,...(kept?{result:namespace}:{}),...(visualsOmitted?{visualsOmitted}:{})},
    policy:{...(fromLens?{allowedApplications:['tools','lens-findings']}:{}),retention:'indefinite',exportPolicy:'restricted',modelProcessing:!personal&&researchModelsMayReadOnServer('tactical-tools')?'allowed':'local_only',piiClassification:personal?'possible':'none'}}},{clientSubmission:false});
  if((ingress.receipt.sourceId||ingress.receipt.sourceIds[0])!==sourceId)throw Error('Memory did not confirm this finding.');
  if(kept)memory.retainStructuredMemoryPayload(sourceId,namespace,kept);
 }
 const objects:WorldMemoryPromotionObjectInput[]=[{clientRef:'finding',object:{canonicalKey:base,kind:'evidence',subtype:'investigation_finding',displayLabel:result.title.slice(0,220),description:findingText(result,text),epistemicClass:'source_observation',sensitivity,
  metadata:{...findingPoint(result),sourceApp:'tools',originSourceId:sourceId,tool:result.tool,subject:result.subject,retrievedAt:result.retrievedAt,sources:result.sources,labels:['Investigation'],...(kept?{result:namespace}:{}),...(visualsOmitted?{visualsOmitted}:{})}}}];
 const relations:WorldMemoryPromotionRelationInput[]=[],refs=new Map<string,string>();
 const entities=personal?result.entities.slice(0,20):result.entities.slice(0,60);
 entities.forEach((entity,index)=>{
  const ref=`entity:${index}`;refs.set(entity.key,ref);
  objects.push({clientRef:ref,object:{canonicalKey:entity.key.slice(0,400),kind:'entity',subtype:SUBTYPE[entity.kind],displayLabel:entity.label.slice(0,220),description:`${entity.detail?`${entity.detail}. `:''}Named in an investigation of ${result.title}.`.slice(0,1000),epistemicClass:'source_observation',sensitivity,
   metadata:{sourceApp:'tools',originSourceId:sourceId,...(entity.url?{url:entity.url}:{})}}});
  relations.push({clientRef:`mention:${index}`,sourceRef:'finding',targetRef:ref,relation:{relationType:'mentions',description:`${result.title} names ${entity.label}.`,evidence:[{text:result.summary.slice(0,600)}],metadata:{basis:'public_record_lookup',sourceApp:'tools'}}});
 });
 result.links.slice(0,120).forEach((link,index)=>{
  const from=refs.get(link.from),to=refs.get(link.to);
  if(from&&to&&from!==to)relations.push({clientRef:`link:${index}`,sourceRef:from,targetRef:to,relation:{relationType:link.relation,description:link.text.slice(0,600),evidence:[{text:`${link.source}: ${link.text}`.slice(0,1000)}],metadata:{basis:'public_record_lookup',sourceApp:'tools',source:link.source}}});
 });
 const recordId=recovered??memory.commitWorldMemoryPromotionBatch({producerId:'investigation-project',originSourceId:sourceId,idempotencyKey:`investigation-project:${revision}`,objects,relations},{clientSubmission:false}).objects[0]?.object?.id;
 if(!recordId)throw Error('Memory did not confirm the record for this finding.');
 return {recordId,sourceId,objects:objects.length,relations:relations.length};
}
