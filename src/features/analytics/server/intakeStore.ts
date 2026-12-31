import {randomUUID,createHash} from 'node:crypto';
import {getWorkspaceDb,encryptLocalSecret,decryptLocalSecret} from '../../../platform/workspace/server/workspaceStore';
import {intakeInputSchema,INTAKE_FORMATS,type IntakeSource,type IntakeUnit,type IntakeCandidate,type IntakeDetail,type IntakeRelation} from '../contracts/intake';
import {intakeHash} from './intakeExtraction';
import {intakeBinary} from './intakeBinary';
import type {IntakeExtraction} from './intakeWorker';
import type {CalculationRecipe,CalculationReceipt} from '../contracts/sourceCalculation';
const sealed=(value:unknown,key:string)=>JSON.stringify(encryptLocalSecret(JSON.stringify(value),key));
const opened=<T>(value:string,key:string):T=>JSON.parse(decryptLocalSecret(JSON.parse(value),key));
export class AnalyticsIntakeStore{
 private readonly db=getWorkspaceDb();
 constructor(){this.db.exec(`CREATE TABLE IF NOT EXISTS analytics_intake_sources(id TEXT PRIMARY KEY,content_hash TEXT NOT NULL,bytes INTEGER NOT NULL,metadata_json TEXT NOT NULL,original_sealed TEXT NOT NULL,candidates_sealed TEXT NOT NULL);CREATE INDEX IF NOT EXISTS analytics_intake_hash ON analytics_intake_sources(content_hash);CREATE TABLE IF NOT EXISTS analytics_intake_units(source_id TEXT NOT NULL,ordinal INTEGER NOT NULL,unit_id TEXT NOT NULL UNIQUE,payload_sealed TEXT NOT NULL,PRIMARY KEY(source_id,ordinal));`);
  this.db.exec('CREATE TABLE IF NOT EXISTS analytics_intake_relations(source_id TEXT PRIMARY KEY,payload_sealed TEXT NOT NULL);CREATE TABLE IF NOT EXISTS analytics_intake_calculations(id TEXT PRIMARY KEY,source_id TEXT NOT NULL,recipe_hash TEXT NOT NULL,payload_sealed TEXT NOT NULL,UNIQUE(source_id,recipe_hash))');
  for(const source of this.list())if(source.status==='extracting'||source.status==='structuring'||source.status==='mapping')this.update(source.id,{status:'interrupted',progress:'Interrupted by app exit. Retained source and completed local work are available.',generation:source.generation+1});
 }
 list():IntakeSource[]{return (this.db.prepare('SELECT metadata_json FROM analytics_intake_sources ORDER BY rowid DESC LIMIT 200').all() as {metadata_json:string}[]).map(row=>JSON.parse(row.metadata_json));}
 get(id:string):IntakeSource{const row=this.db.prepare('SELECT metadata_json FROM analytics_intake_sources WHERE id=?').get(id) as {metadata_json:string}|undefined;if(!row)throw Object.assign(Error('Source not found.'),{statusCode:404});const source=JSON.parse(row.metadata_json) as IntakeSource;return {...source,evidenceRevision:intakeHash(JSON.stringify([source.sourceRevision,source.extractionRevision||null,source.proposalRevision||null]))};}
 update(id:string,patch:Partial<IntakeSource>){const source={...this.get(id),...patch,updatedAt:new Date().toISOString()};this.db.prepare('UPDATE analytics_intake_sources SET metadata_json=? WHERE id=?').run(JSON.stringify(source),id);return source;}
 create(raw:unknown){const input=intakeInputSchema.parse(raw),data='dataBase64' in input?intakeBinary(input).data:input.text,bytes=Buffer.byteLength(data);if(bytes>6*1024*1024)throw Error('Source exceeds the 6 MiB intake limit.');
  const format='dataBase64' in input?intakeBinary(input).format:INTAKE_FORMATS.find(item=>(item.extensions as readonly string[]).includes(input.name.split('.').at(-1)?.toLowerCase()||''))?.format||'text';
  const hash=intakeHash(data),existing=this.db.prepare("SELECT id FROM analytics_intake_sources WHERE content_hash=? AND json_extract(metadata_json,'$.format')=?").get(hash,format) as {id:string}|undefined;if(existing)return{source:this.get(existing.id),replayed:true};
  const retained=(this.db.prepare('SELECT COALESCE(SUM(bytes),0) AS bytes,COUNT(*) AS count FROM analytics_intake_sources').get() as {bytes:number;count:number});if(retained.bytes+bytes>128*1024*1024||retained.count>=200)throw Error('The source library reached its bounded local storage budget. Export or manage retained sources before adding more.');
  const id=randomUUID(),createdAt=new Date().toISOString(),source:IntakeSource={id,name:input.name,sourceRevision:hash,bytes,format,status:'extracting',unitCount:0,headers:[],coverage:'Extraction pending.',progress:'Retaining original and detecting its local format…',generation:1,createdAt,updatedAt:createdAt};
  this.db.prepare('INSERT INTO analytics_intake_sources VALUES(?,?,?,?,?,?)').run(id,hash,bytes,JSON.stringify(source),sealed(input,id+':original'),sealed([],id+':candidates'));return{source,replayed:false};
 }
 remove(id:string){this.get(id);this.db.transaction(()=>{this.db.prepare('DELETE FROM analytics_intake_units WHERE source_id=?').run(id);this.db.prepare('DELETE FROM analytics_intake_relations WHERE source_id=?').run(id);this.db.prepare('DELETE FROM analytics_intake_calculations WHERE source_id=?').run(id);this.db.prepare('DELETE FROM analytics_intake_sources WHERE id=?').run(id);})();}
 original(id:string){const row=this.db.prepare('SELECT original_sealed FROM analytics_intake_sources WHERE id=?').get(id) as {original_sealed:string};return opened<ReturnType<typeof intakeInputSchema.parse>>(row.original_sealed,id+':original');}
 detail(id:string):IntakeDetail{const source=this.get(id),row=this.db.prepare('SELECT candidates_sealed FROM analytics_intake_sources WHERE id=?').get(id) as {candidates_sealed:string};return{source,candidates:opened<IntakeCandidate[]>(row.candidates_sealed,id+':candidates'),relations:this.relations(id)};}
 units(id:string,offset=0,limit=25){this.get(id);return(this.db.prepare('SELECT payload_sealed,unit_id FROM analytics_intake_units WHERE source_id=? AND ordinal>=? ORDER BY ordinal LIMIT ?').all(id,offset,limit) as {payload_sealed:string;unit_id:string}[]).map(row=>opened<IntakeUnit>(row.payload_sealed,row.unit_id));}
 unit(id:string,unitId:string){const row=this.db.prepare('SELECT payload_sealed FROM analytics_intake_units WHERE source_id=? AND unit_id=?').get(id,unitId) as {payload_sealed:string}|undefined;return row?opened<IntakeUnit>(row.payload_sealed,unitId):undefined;}
 async ensureExtractionRevision(id:string,signal:AbortSignal){
  const source=this.get(id);if(source.extractionRevision)return source;
  const hash=createHash('sha256').update(JSON.stringify([source.format,source.headers]));let count=0;
  // Existing libraries acquire an interpretation receipt only on explicit
  // calculation. Yield bounded batches; cancellation never publishes a prefix.
  for(let offset=0;offset<source.unitCount;offset+=100){signal.throwIfAborted();const units=this.units(id,offset,100);for(const unit of units){hash.update(JSON.stringify(unit));count++;}await new Promise<void>(resolve=>setImmediate(resolve));}
  signal.throwIfAborted();const current=this.get(id);
  if(count!==source.unitCount||current.generation!==source.generation||current.unitCount!==source.unitCount||['extracting','mapping','structuring'].includes(current.status))throw Object.assign(Error('Extracted inputs changed during calculation. Retry; the source and previous receipts remain intact.'),{statusCode:409});
  if(current.extractionRevision)return current;return this.update(id,{extractionRevision:hash.digest('hex')});
 }
 async installExtraction(id:string,generation:number,extraction:IntakeExtraction,signal?:AbortSignal){
  // Batches yield to other features. Incomplete extraction is not published as ready.
  if(signal?.aborted||this.get(id).generation!==generation)return;
  const extractionHash=createHash('sha256').update(JSON.stringify([extraction.format,extraction.headers]));
  const insert=this.db.prepare('INSERT OR REPLACE INTO analytics_intake_units VALUES(?,?,?,?)');
  this.db.prepare('DELETE FROM analytics_intake_units WHERE source_id=?').run(id);
  for(let offset=0;offset<extraction.units.length;offset+=100){if(signal?.aborted||this.get(id).generation!==generation)return;
   this.db.transaction(()=>{for(const unit of extraction.units.slice(offset,offset+100)){extractionHash.update(JSON.stringify(unit));insert.run(id,unit.ordinal,unit.id,sealed(unit,unit.id));}})();
   await new Promise<void>(resolve=>setImmediate(resolve));
  }
  if(!signal?.aborted&&this.get(id).generation===generation)this.update(id,{extractionRevision:extractionHash.digest('hex'),format:extraction.format,headers:extraction.headers,...(extraction.pageCount?{pageCount:extraction.pageCount}:{}),unitCount:extraction.units.length,coverage:extraction.coverage,status:'ready',error:undefined,progress:'Original retained. Local extraction complete; choose a field mapping or ask Codex to propose records.'});
 }

 appendRecognizedText(id:string,generation:number,text:string,page:number,model:string){
  const source=this.get(id);if(source.generation!==generation||source.admission)return;
  if(!text.trim())return this.update(id,{status:'ready',error:undefined,progress:'Codex found no readable text on this image/page. Original retained; no passages were invented.'});
  const insert=this.db.prepare('INSERT INTO analytics_intake_units VALUES(?,?,?,?)');let count=source.unitCount;
  this.db.transaction(()=>{for(let start=0;start<text.length;start+=4000){const end=Math.min(text.length,start+4000),unit:IntakeUnit={id:randomUUID(),ordinal:count++,text:text.slice(start,end),textOrigin:'native-codex-ocr',model,locator:source.format==='pdf'?{kind:'pdf-page',page,start,end}:{kind:'image-text',start,end}};insert.run(id,unit.ordinal,unit.id,sealed(unit,unit.id));}})();
  this.update(id,{extractionRevision:intakeHash(JSON.stringify([source.extractionRevision||source.sourceRevision,text,page])),unitCount:count,status:'ready',error:undefined,visualPages:[...new Set([...(source.visualPages||[]),page])],progress:'Recognized text is ready. Compare it with the original before preparing records.',coverage:'Original retained. Codex-recognized passages are machine transcriptions, may contain errors, and do not verify depicted claims. Other extracted passages retain their original locators.'});
 }
 relations(id:string):IntakeRelation[]{const row=this.db.prepare('SELECT payload_sealed FROM analytics_intake_relations WHERE source_id=?').get(id) as {payload_sealed:string}|undefined;return row?opened<IntakeRelation[]>(row.payload_sealed,id+':relations'):[];}
 setRelations(id:string,relations:IntakeRelation[]){this.db.prepare('INSERT OR REPLACE INTO analytics_intake_relations VALUES(?,?)').run(id,sealed(relations,id+':relations'));const candidates=this.detail(id).candidates;this.update(id,{proposalRevision:intakeHash(JSON.stringify({candidates,relations}))});return this.detail(id);}
 calculations(id:string):CalculationReceipt[]{return(this.db.prepare('SELECT id,payload_sealed FROM analytics_intake_calculations WHERE source_id=? ORDER BY rowid DESC LIMIT 50').all(id) as {id:string;payload_sealed:string}[]).map(row=>opened<CalculationReceipt>(row.payload_sealed,row.id+':calculation'));}
 saveCalculation(id:string,recipe:CalculationRecipe,value:Omit<CalculationReceipt,'id'|'recipe'>):CalculationReceipt{
  const source=this.get(id);if(value.extractionRevision!==source.extractionRevision)throw Object.assign(Error('Extracted inputs changed during calculation. Retry the exact recipe; no partial result was retained.'),{statusCode:409});const hash=intakeHash(JSON.stringify(recipe)),row=this.db.prepare('SELECT id,payload_sealed FROM analytics_intake_calculations WHERE source_id=? AND recipe_hash=?').get(id,hash) as {id:string;payload_sealed:string}|undefined;
  if(row){const previous=opened<CalculationReceipt>(row.payload_sealed,row.id+':calculation');
   if(JSON.stringify([previous.result,previous.unitOrdinals,previous.headers])!==JSON.stringify([value.result,value.unitOrdinals,value.headers]))throw Object.assign(Error('Rerun differs from the retained receipt: source values, fields or numeric method changed. The original receipt was not overwritten. Download it for comparison; remove it only if you intend to replace it.'),{statusCode:409});
   const verified={...previous,extractionRevision:value.extractionRevision,lastVerifiedAt:value.createdAt,verificationCount:(previous.verificationCount||0)+1};this.db.prepare('UPDATE analytics_intake_calculations SET payload_sealed=? WHERE id=? AND source_id=?').run(sealed(verified,row.id+':calculation'),row.id,id);return verified;
  }
  if(this.calculations(id).length>=50)throw Error('This source retains at most 50 calculation recipes. Download any receipts you need, then remove a retained recipe to free a slot. Exporting alone does not free storage.');
  const calculationId=randomUUID(),receipt={...value,id:calculationId,recipe};this.db.prepare('INSERT INTO analytics_intake_calculations VALUES(?,?,?,?)').run(calculationId,id,hash,sealed(receipt,calculationId+':calculation'));return receipt;
 }
 removeCalculation(id:string,calculationId:string){this.get(id);const result=this.db.prepare('DELETE FROM analytics_intake_calculations WHERE source_id=? AND id=?').run(id,calculationId);if(!result.changes)throw Object.assign(Error('Retained recipe not found for this source.'),{statusCode:404});return{removed:true};}
 proposals(id:string,candidates:IntakeCandidate[]){this.db.prepare('DELETE FROM analytics_intake_relations WHERE source_id=?').run(id);const proposalRevision=intakeHash(JSON.stringify(candidates));this.db.prepare('UPDATE analytics_intake_sources SET candidates_sealed=? WHERE id=?').run(sealed(candidates,id+':candidates'),id);this.update(id,{proposalRevision,status:'review',error:undefined,progress:`${candidates.length} proposed records await your decision.`});return this.detail(id);}
 decisions(id:string,candidates:IntakeCandidate[]){this.db.prepare('UPDATE analytics_intake_sources SET candidates_sealed=? WHERE id=?').run(sealed(candidates,id+':candidates'),id);this.update(id,{proposalRevision:intakeHash(JSON.stringify({candidates,relations:this.relations(id)})),progress:`${candidates.filter(item=>item.decision==='accepted').length} accepted · ${candidates.filter(item=>item.decision==='held').length} held · ${candidates.filter(item=>item.decision==='rejected').length} rejected.`});return this.detail(id);}
}
