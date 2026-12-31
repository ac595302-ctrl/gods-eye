import {displayStoredCell} from '../contracts/measureValue';
import {parseCellAddress} from '../contracts/sheetTable';
import {createHash,randomUUID} from 'node:crypto';
import {compatibleResearchIdentifier,normalizeResearchIdentifier} from '../../../shared/researchIdentity';
import {parseTypedDataset} from './datasets';
import {occursAsWholeExpression,resolveSourceDate,type DateOptions,resolveStatedDate} from '../contracts/statedDate';
import {intakeTextInputSchema,INTAKE_FORMATS,type IntakeUnit,type IntakeFormat,type IntakeCandidate,intakeMappingSchema,intakeProposalSchema} from '../contracts/intake';
export const intakeHash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
export function extractIntake(raw:unknown){
 const input=intakeTextInputSchema.parse(raw),bytes=Buffer.byteLength(input.text);
 if(bytes>6*1024*1024)throw Error('This local intake accepts up to 6 MiB of UTF-8 text per file.');
 if(input.text.includes('\0'))throw Error('Binary null bytes are not supported by this text reader. Convert the source before intake.');
 const extension=input.name.split('.').at(-1)?.toLowerCase(),format=INTAKE_FORMATS.find(item=>(item.extensions as readonly string[]).includes(extension||''))?.format as IntakeFormat|undefined;
 if(!format)throw Error('This format needs an additional qualified reader. Local intake currently supports CSV, TSV, flat-record JSON and UTF-8 text/code.');
 const sourceRevision=intakeHash(input.text),units:IntakeUnit[]=[];
 let headers:string[]=[],coverage='Complete UTF-8 source; code is inert text.';
 if(format!=='text'){
  const dataset=parseTypedDataset({name:input.name,format,text:input.text.replace(/^\uFEFF/,'')});headers=dataset.headers;
  dataset.rows.forEach((values,index)=>units.push({id:randomUUID(),ordinal:index,locator:{kind:format==='json'?'json-record':format==='csv'?'csv-record':'tsv-record',record:dataset.sourceRecords[index]},values,text:headers.map((header,i)=>`${header}: ${String(values[i]??'')}`).join('\n')}));
  coverage=`Complete parsed input · ${dataset.rows.length.toLocaleString()} record${dataset.rows.length===1?'':'s'} · ${headers.length} field${headers.length===1?'':'s'}. Formulas remain source text; none are evaluated.`;
 }else{
  // Source byte/text boundaries are retained before any model summarization.
  let start=0,line=1;
  while(start<input.text.length){let end=Math.min(input.text.length,start+4000);if(end<input.text.length){const newline=input.text.lastIndexOf('\n',end);if(newline>start+2000)end=newline+1;}const text=input.text.slice(start,end),newlines=(text.match(/\n/g)||[]).length;units.push({id:randomUUID(),ordinal:units.length,locator:{kind:'text-range',start,end,lineStart:line,lineEnd:line+newlines},text});line+=newlines;start=end;}
 }
 return{bytes,format,sourceRevision,headers,coverage,units};
}
export function mappedIntakeCandidates(raw:unknown,headers:string[],units:IntakeUnit[]):IntakeCandidate[]{
 const mapping=intakeMappingSchema.parse(raw);
 if(mapping.identifier&&(!headers[mapping.identifier.column]||!compatibleResearchIdentifier(mapping.entityType,mapping.identifier.kind)))throw Error('Choose a compatible identifier field present in this source.');
 if(!headers[mapping.column]||mapping.descriptionColumn!==undefined&&!headers[mapping.descriptionColumn])throw Error('Choose fields present in this source.');
 const grouped=new Map<string,IntakeCandidate>();
 for(const unit of units){const value=unit.values?.[mapping.column];if(value===null||value===undefined||!String(value).trim())continue;const label=String(value).trim();if(label.length>240)throw Error('A mapped identity exceeds 240 characters. Choose an identity field, rather than long document text.');const identifier=mapping.identifier?normalizeResearchIdentifier({kind:mapping.identifier.kind,value:String(unit.values?.[mapping.identifier.column]??'')}):undefined;const groupKey=identifier?JSON.stringify(identifier):label;const existing=grouped.get(groupKey);if(existing){existing.occurrences++;continue;}if(grouped.size===500)throw Error('This mapping proposes more than 500 distinct identities. Narrow the selected field or split the source before review.');grouped.set(groupKey,{identifier,id:randomUUID(),label,entityType:mapping.entityType,column:mapping.column,unitId:unit.id,quote:String(value),description:mapping.descriptionColumn!==undefined?String(unit.values?.[mapping.descriptionColumn]??'').slice(0,1200):undefined,method:'operator-field-mapping',decision:'proposed',occurrences:1});}
 return [...grouped.values()];
}
export function validatedIntakeProposals(raw:unknown,sourceRevision:string,units:IntakeUnit[],dateOptions:DateOptions={}):IntakeCandidate[]{
 const parsed=intakeProposalSchema.parse(raw);if(parsed.sourceRevision!==sourceRevision)throw Error('Codex output belongs to a different source revision.');
 const admitted=new Map(units.map(unit=>[unit.id,unit]));
 return parsed.candidates.map(candidate=>{let eventDateEvidence:IntakeCandidate['eventDateEvidence'];const unit=admitted.get(candidate.unitId);if(!unit)throw Error('Codex cited an unselected source unit.');
  const supported=unit.values?unit.values.some(value=>typeof value==='string'&&value.includes(candidate.quote)):unit.text.includes(candidate.quote);
  if(!supported)throw Error('A proposed quote is not present in its exact retained source unit.');
  if(!candidate.quote.includes(candidate.label))throw Error('A proposed identity must occur verbatim in its supporting quote.');
  if(['claim','event'].includes(candidate.entityType)){if(!candidate.subject||!candidate.quote.includes(candidate.subject))throw Error('A typed claim or event needs a verbatim subject in its quote.');if(candidate.identifier)throw Error('Claims and events cannot resolve to an identity identifier.');if(candidate.entityType==='event'){
   if(candidate.eventDateUnitId){
    const dateUnit=admitted.get(candidate.eventDateUnitId),loc=dateUnit?.locator,quoteLoc=unit.locator;
    if(!dateUnit||!loc||loc.kind!=='office-cell'||quoteLoc.kind!=='office-cell'||loc.part!==quoteLoc.part||loc.sheet!==quoteLoc.sheet||!parseCellAddress(loc.cell)||!parseCellAddress(quoteLoc.cell)||parseCellAddress(loc.cell)!.row!==parseCellAddress(quoteLoc.cell)!.row)throw Error('The selected date cell must belong to the same workbook sheet and row as the quoted event.');
    const isSerial=loc.valueType==='number'&&loc.format?.kind==='date'&&Number.isInteger(Number(dateUnit.text)),written=loc.valueType==='date'?resolveStatedDate(dateUnit.text):null;
    const resolved=isSerial?displayStoredCell(dateUnit.text,loc.valueType,loc.format):written?.iso;
    if(!resolved||!/^\d{4}-\d{2}-\d{2}$/.test(resolved)||resolved!==candidate.eventDate||candidate.eventDateText&&(!occursAsWholeExpression(candidate.quote,candidate.eventDateText)||resolveSourceDate(candidate.eventDateText,dateOptions)?.iso!==resolved))throw Error('The retained typed date cell must resolve exactly to the proposed event day.');
    eventDateEvidence={unitId:dateUnit.id,sheet:loc.sheet,cell:loc.cell,storedValue:dateUnit.text,calendar:isSerial?(loc.format?.date1904?'1904':'1900'):'iso',cachedFormula:loc.cachedFormula};
   }else{const stated=candidate.eventDateText??candidate.eventDate,resolved=stated?resolveSourceDate(stated,dateOptions):null;if(!candidate.eventDate||!stated||resolved?.iso!==candidate.eventDate||!occursAsWholeExpression(candidate.quote,stated))throw Error('An event needs a full calendar date written in its source quote that resolves exactly under the selected date convention. Numeric slash dates require an explicit order; partial and relative dates are not admitted.');}
  }}else if(candidate.subject||candidate.eventDate||candidate.eventDateText||candidate.eventDateUnitId)throw Error('Subject and event date belong to typed claims or events only.');
  if(candidate.entityType==='claim'&&(candidate.eventDate||candidate.eventDateText||candidate.eventDateUnitId))throw Error('A claim does not have an inferred event date.');
  if(candidate.identifier&&(!compatibleResearchIdentifier(candidate.entityType,candidate.identifier.kind)||!candidate.quote.includes(candidate.identifier.value)))throw Error('An identifier must occur verbatim alongside its identity in the same quote.');
  return{id:randomUUID(),...candidate,...(eventDateEvidence?{eventDateEvidence}:{}),...(candidate.entityType==='event'?{dateOptions}:{}),identifier:candidate.identifier?normalizeResearchIdentifier(candidate.identifier):undefined,method:'native-codex',decision:'proposed',occurrences:1};
 });
}
