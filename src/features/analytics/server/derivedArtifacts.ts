import {artifactContextsEqual} from '../contracts/artifactContextIdentity';
import {analyticsOutputSourceId} from '../../../shared/analyticsOutputLocator';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {getWorkspaceDb,workspaceStore,encryptLocalSecret,decryptLocalSecret} from '../../../platform/workspace/server/workspaceStore';
import {artifactContextSchema,sourceContextSchema,investigationContextKey,type ArtifactContext,type SourceContext} from '../../../shared/investigationContext';
import {contextCheckBaseline,pinnedContextVersion,type InvestigationCheck} from '../../../shared/investigationChecks';
import type {CalculationReceipt} from '../contracts/sourceCalculation';
import type {AnalyticsIntakeStore} from './intakeStore';
import type {CalculationArtifact,DerivedArtifact,WorkflowArtifact} from '../contracts/derivedArtifact';
import {formatMeasure} from '../contracts/measureValue';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const receiptState=(receipt:CalculationReceipt)=>digest([receipt.id,receipt.recipe,receipt.result,receipt.unitOrdinals,receipt.headers,receipt.extractionRevision||null]);
const failure=(message:string,statusCode=409)=>Object.assign(Error(message),{statusCode});
/** Canonical retention of a calculation output follows its source's own
 * Memory admission: only outputs of an admitted, non-withdrawn source enter
 * Memory, under the source's policy and linked to it. */
export interface DerivedArtifactMemory{
 retain(value:CalculationArtifact,admission:{sourceId:string}):void;
 withdraw(artifactId:string,reason:string):void;
 restore(artifactId:string):void;
 recordTextRevision(objectId:string):string|null;
}
export const derivedArtifactSourceId=analyticsOutputSourceId;
/** Immutable, encrypted result snapshots outlive source/recipe removal. An output
 * of a source the operator admitted to Memory is also retained canonically; an
 * output of an unadmitted source is never silently admitted. */
export class DerivedArtifacts {
 private db=getWorkspaceDb();
 constructor(private sources:AnalyticsIntakeStore,private memory?:()=>DerivedArtifactMemory){this.db.exec('CREATE TABLE IF NOT EXISTS analytics_derived_artifacts(id TEXT PRIMARY KEY,identity_hash TEXT UNIQUE NOT NULL,bytes INTEGER NOT NULL,payload_sealed TEXT NOT NULL)');}
 private currentState(receipt:CalculationReceipt){
  const source=this.sources.get(receipt.sourceId);
  const current=this.sources.calculations(source.id).find(row=>row.id===receipt.id);
  // OCR appends and extraction retries change the input interpretation, even if
  // the retained original hash did not change. A check is never a recipe rerun.
  return digest([source.sourceRevision,Boolean(source.admission?.withdrawnAt),source.extractionRevision||'legacy-unversioned',source.unitCount,source.visualPages||[],current?receiptState(current):'recipe-missing']);
 }
 capture(sourceId:string,receiptId:string,chart=false):CalculationArtifact{
  const source=this.sources.get(sourceId),receipt=this.sources.calculations(sourceId).find(row=>row.id===receiptId);
  if(!receipt)throw failure('Retained calculation not found for this source.',404);
  if(!receipt.extractionRevision||receipt.extractionRevision!==source.extractionRevision)throw failure('Extracted inputs differ from this receipt or predate extraction tracking. Rerun the exact recipe before retaining this output; the original receipt is preserved.');
  if(source.sourceRevision!==receipt.recipe.sourceRevision)throw failure('The retained source version differs from this recipe. The original receipt remains available for download.');
  if(chart&&(!receipt.result.groups?.length||receipt.recipe.groupBy===undefined))throw failure('A comparison chart requires a retained grouped calculation.');
  const parent=chart?this.capture(sourceId,receiptId).context:undefined;
  const parents=parent?[{artifactId:parent.artifactId,artifactRevision:parent.artifactRevision,title:parent.title}]:[];
  const inputState=this.calculationInputState(receipt,parents),identity=digest([receiptState(receipt),inputState,chart?'horizontal-bar':'calculation']);
  const known=this.db.prepare('SELECT id FROM analytics_derived_artifacts WHERE identity_hash=?').get(identity) as {id:string}|undefined;
  if(known){const saved=this.get(known.id);if(!('receipt'in saved))throw failure('Stored output kind differs.');if(source.admission&&!source.admission.withdrawnAt)this.memory?.().retain(saved,source.admission);return saved;}
  const measureUnit=receipt.unitOrdinals.length?this.sources.units(sourceId,receipt.unitOrdinals[0],1)[0]:undefined;
  const artifactId=randomUUID(),context=artifactContextSchema.parse({kind:'artifact',title:(chart?'Chart · ':'Calculation · ')+receipt.sourceTitle,artifactId,artifactRevision:identity,artifactType:chart?'chart':'calculation',capturedAt:new Date().toISOString(),operation:(`${receipt.recipe.operation}(${receipt.headers[receipt.recipe.column]||receipt.recipe.column})`+(receipt.recipe.groupBy===undefined?'':` by ${receipt.headers[receipt.recipe.groupBy]}`)).slice(0,300),summary:`${receipt.result.value===null?'No numeric values':formatMeasure(receipt.result.value,receipt.result.measure)} · ${receipt.result.included} included · ${receipt.result.blank} blank · ${receipt.result.invalid} excluded`,inputs:[{kind:'analytics',title:source.name,sourceId,sourceRevision:receipt.recipe.sourceRevision,withdrawn:Boolean(source.admission?.withdrawnAt),...(measureUnit?{unitId:measureUnit.id,quote:measureUnit.text.slice(0,1200)}:{})}],...(parent?{parents}:{})});
  const value:CalculationArtifact={schema:'gods-eye.derived-artifact/v1',context,receipt,...(chart?{chart:{type:'horizontal-bar' as const}}:{}),inputState};this.save(value,identity);
  if(source.admission&&!source.admission.withdrawnAt)this.memory?.().retain(value,source.admission);
  return value;
 }
 private save(value:DerivedArtifact,identity:string){
  const text=JSON.stringify(value),bytes=Buffer.byteLength(text),artifactId=value.context.artifactId;
  const total=this.db.prepare('SELECT COUNT(*) AS count,COALESCE(SUM(bytes),0) AS bytes FROM analytics_derived_artifacts').get() as {count:number;bytes:number};
  if(bytes>512*1024||total.count>=500||total.bytes+bytes>32*1024*1024)throw failure('Retained output capacity reached. Download the calculation receipt; no saved output was removed.');
  this.db.prepare('INSERT INTO analytics_derived_artifacts VALUES(?,?,?,?)').run(artifactId,identity,bytes,JSON.stringify(encryptLocalSecret(text,artifactId+':derived-artifact')));
 }
 private calculationInputState(receipt:CalculationReceipt,parents:NonNullable<ArtifactContext['parents']>){const input=this.currentState(receipt);if(!parents.length)return input;return digest([input,parents.map(parent=>{try{return [parent.artifactId,this.get(parent.artifactId).context.artifactRevision];}catch(error){if((error as {statusCode?:number}).statusCode===404)return [parent.artifactId,'parent-missing'];throw error;}})]);}
 private workflowInputVersions(inputs:SourceContext[],current:boolean){
  return inputs.map(input=>{
   const pinned=pinnedContextVersion(input);
   if(!current||!pinned)return pinned||null;
   if(input.kind==='memory')return this.memory?.().recordTextRevision(input.objectId)||'memory-unavailable';
   if(input.kind!=='analytics')return pinned;
   try{
    const source=this.sources.get(input.sourceId);
    return (input.evidenceRevision?source.evidenceRevision:source.sourceRevision)+':'+(source.admission?.withdrawnAt?'withdrawn':'active');
   }catch(error){
    if((error as {statusCode?:number}).statusCode===404)return 'source-missing';
    throw error;
   }
  });
 }
 private workflowState(id:string){const value=workspaceStore.getArtifact(id);return value?digest([value.id,value.kind,value.payload,value.sourceRefs]):'workflow-output-missing';}
 captureWorkflow(id:string):WorkflowArtifact{
  const output=workspaceStore.getArtifact(id);if(!output||!output.kind.startsWith('automation.'))throw failure('Choose a retained automation output.',404);
  const inputs=new Map<string,SourceContext>();
  const keep=(raw:unknown)=>{const parsed=sourceContextSchema.safeParse(raw);if(!parsed.success)throw failure('A workflow input reference is incomplete. No dependency was dropped; inspect the original output.');const key=investigationContextKey(parsed.data),previous=inputs.get(key);if(previous&&JSON.stringify(previous)!==JSON.stringify(parsed.data))throw failure('Conflicting captured versions or locations in this workflow input. No reference was silently replaced; inspect its original output.');inputs.set(key,parsed.data);};
  for(const ref of output.sourceRefs||[])if((ref as {context?:unknown})?.context)keep((ref as {context:unknown}).context);
  // Older feed workflow outputs already retain their exact selected publisher
  // links. Read that explicit producer contract, never names or free text.
  const payload=output.payload as {content?:{selectedArticles?:Array<{title?:string;link?:string}>};sourceRefs?:Array<{context?:unknown}>}|null;
  for(const ref of payload?.sourceRefs||[])if(ref?.context)keep(ref.context);
  if(output.kind==='automation.global-feed-search')for(const article of payload?.content?.selectedArticles||[])keep({kind:'article',title:article.title,url:article.link});
  if(!inputs.size||inputs.size>8)throw failure('This output needs 1–8 explicit retained source references for a complete investigation receipt. Its original remains available; no dependencies are guessed or dropped.');
  const inputState=digest([this.workflowState(id),this.workflowInputVersions([...inputs.values()],false)]),identity=digest(['workflow',inputState,[...inputs.values()]]),known=this.db.prepare('SELECT id FROM analytics_derived_artifacts WHERE identity_hash=?').get(identity) as {id:string}|undefined;
  if(known){const saved=this.get(known.id);if(!('workflow'in saved))throw failure('Stored output kind differs.');return saved;}
  const sources=[...inputs.values()],unversionedInputs=sources.filter(input=>!pinnedContextVersion(input)).length;
  const context=artifactContextSchema.parse({kind:'artifact',artifactType:'workflow',artifactId:randomUUID(),artifactRevision:identity,capturedAt:new Date().toISOString(),title:output.title.slice(0,500),operation:output.kind.slice(0,300),summary:(output.summary||'Retained automation output; inspect its captured content and input references.').slice(0,1000),inputs:sources});
  const value:WorkflowArtifact={schema:'gods-eye.derived-artifact/v1',context,workflow:{workspaceArtifactId:id,producerKind:output.kind,capturedPayload:output.payload,unversionedInputs},inputState};this.save(value,identity);return value;
 }
 get(id:string):DerivedArtifact{
  z.string().uuid().parse(id);const row=this.db.prepare('SELECT payload_sealed FROM analytics_derived_artifacts WHERE id=?').get(id) as {payload_sealed:string}|undefined;
  if(!row)throw failure('This historical output is not retained on this device. Its captured dependency receipt remains available.',404);
  return JSON.parse(decryptLocalSecret(JSON.parse(row.payload_sealed),id+':derived-artifact'));
 }
 list(offset=0){
  const rows=this.db.prepare('SELECT id FROM analytics_derived_artifacts ORDER BY rowid DESC LIMIT 21 OFFSET ?').all(offset) as {id:string}[];
  return {outputs:rows.slice(0,20).map(row=>this.get(row.id).context),nextOffset:rows.length>20?offset+20:null};
 }
 remove(id:string,revision:string){const value=this.get(id);if(value.context.artifactRevision!==revision)throw failure('Output version differs. Refresh before removing.');this.db.prepare('DELETE FROM analytics_derived_artifacts WHERE id=?').run(id);if('receipt'in value)this.memory?.().withdraw(id,'analytics_output_removed');return {removed:true};}
 /** Calculation outputs computed from one Analytics source (for withdraw/restore). */
 calculationIdsFor(sourceId:string){
  const ids:string[]=[];
  for(const row of this.db.prepare('SELECT id FROM analytics_derived_artifacts').all() as {id:string}[]){const value=this.get(row.id);if('receipt'in value&&value.receipt.sourceId===sourceId)ids.push(row.id);}
  return ids;
 }
 /** Bounded reconciliation for already-retained local calculation receipts whose
  * canonical source was written before typed calculation_receipt projection. */
 reconcileCanonicalOutputs(limit=40,existsInMemory?:(artifactId:string)=>boolean){
  let projected=0;
  const rows=this.db.prepare('SELECT id FROM analytics_derived_artifacts ORDER BY rowid DESC LIMIT ?').all(Math.max(1,Math.min(200,limit))) as {id:string}[];
  for(const row of rows){
   try{
    const value=this.get(row.id);if(!('receipt'in value))continue;
    if(existsInMemory&&!existsInMemory(value.context.artifactId))continue;
    const source=this.sources.get(value.receipt.sourceId);
    if(source.admission&&!source.admission.withdrawnAt){this.memory?.().retain(value,source.admission);projected++;}
   }catch{/* Missing or unadmitted local sources remain local. */}
  }
  return projected;
 }
 check(context:ArtifactContext):InvestigationCheck{
  const base={checkedAt:new Date().toISOString(),baseline:contextCheckBaseline(context)};
  try{
   const artifact=this.get(context.artifactId);
   if(!artifactContextsEqual(artifact.context,context))return {...base,state:'unavailable',detail:'The captured output receipt does not match this device’s retained artifact. Historical metadata grants no source access.'};
   let current:string;try{current='receipt'in artifact?this.calculationInputState(artifact.receipt,artifact.context.parents||[]):digest([this.workflowState(artifact.workflow.workspaceArtifactId),this.workflowInputVersions(artifact.context.inputs,true)]);}catch(error){if((error as {statusCode?:number}).statusCode!==404)throw error;current='source-missing';}
   const changed=current!==artifact.inputState;
   return {...base,state:changed?'changed':'unchanged',observedVersion:changed?digest([context.artifactRevision,current]):context.artifactRevision,detail:changed?'An input version, retained producer output, extraction or recipe changed or is unavailable. Review this output and its dependent briefs; the captured result is preserved.':'workflow'in artifact?`The retained workflow output matches its snapshot. ${artifact.workflow.unversionedInputs} input sources have no captured version; publisher/live changes are not checked. This does not verify the workflow’s conclusions.`:'Inputs and retained recipe match the captured output. This is a dependency check, not a mathematical rerun or verification of its claims.'};
  }catch{return {...base,state:'unavailable',detail:'The retained output is unavailable. Its captured summary and input references remain historical; no access is granted by importing them.'};}
 }
}
