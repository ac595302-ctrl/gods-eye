import {createHash} from 'node:crypto';
import {deskDisplayAudience,filingFactsSchema,filingPinSchema,type FilingFact} from '../../../../shared/deskDocument';
import type {FinancialTable} from '../../../../features/stock-desk/server/market/financials';
import type {WorldMemorySource} from '../../../../types/worldMemory';

export const deskDigest=(body:unknown)=>createHash('sha256').update(JSON.stringify(body)).digest('hex');

/** Direct facts only. No calculated Q4, FCF, quarterly YTD flows with
 * unknown start or values reconstructed from display text. */
export function filedFacts(cik:string,newest:string,tables:Record<'annual'|'quarterly',FinancialTable>){
  const facts:FilingFact[]=[];
  for(const view of ['annual','quarterly'] as const){
    const table=tables[view];
    for(const line of table.lines){
      if(line.derived || view==='quarterly'&&line.statement==='cash')continue;
      table.periods.forEach((period,index)=>{
        const cell=line.cells[index];
        if(!cell||cell.derived||period.basis==='q4-derived'||(line.statement!=='balance'&&!period.start))return;
        facts.push({view,metric:line.id,label:line.label,statement:line.statement,unit:line.unit,
          ...(line.statement!=='balance'?{start:period.start}:{}),end:period.end,value:cell.value,
          accession:cell.accession,form:cell.form,filed:cell.filed,
          ...(cell.beforeSplit?{beforeSplit:cell.beforeSplit}:{}),...(cell.revised?{revised:cell.revised}:{})});
      });
    }
  }
  const parsed=filingFactsSchema.safeParse({profile:'sec-filed-facts-v1',cik,newest,facts});
  if(!parsed.success||Buffer.byteLength(JSON.stringify(parsed.data))>96*1024)return;
  if(new Set(facts.map(f=>JSON.stringify([f.view,f.metric,f.end]))).size!==facts.length)return;
  return {deskFacts:parsed.data,deskFactsHash:deskDigest(parsed.data)};
}

export function filedPin(source:WorldMemorySource|undefined|null,object:{id:string;revision:number}|undefined,
  facts:ReturnType<typeof filedFacts>){
  if(!object||!source||!facts||source.metadata.deskFactsHash!==facts.deskFactsHash)return;
  const policy=source.metadata.policyEnvelope as {allowedApplications?:string[]};
  if(!Array.isArray(policy?.allowedApplications)||!policy.allowedApplications.includes(deskDisplayAudience))return;
  const d=source.metadata.worldMemoryDelivery as Record<string,unknown>;
  const pin=filingPinSchema.safeParse({objectId:object.id,revision:object.revision,sourceId:source.id,
    generation:d?.generation,contentRevision:source.contentHash,policyRevision:d?.policyRevision,factsHash:facts.deskFactsHash});
  return pin.success?pin.data:undefined;
}
