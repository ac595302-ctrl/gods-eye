import type {WorldMemoryPolicyEnvelope,WorldMemorySensitivity} from '../../../types/worldMemory';
export type SourcePolicy=Partial<Omit<WorldMemoryPolicyEnvelope,'version'|'approvedAt'|'approvedBy'>>&{approvedAt?:string};
const RETENTION_DAYS:Record<string,number>={'30_days':30,'1_year':365};
/** The absolute expiry a dated retention implies from the moment the source was approved. */
export function sourcePolicyExpiry(policy:{retention?:string;approvedAt?:string;expiresAt?:string|null}|undefined){
 if(!policy)return null;
 const explicit=policy.expiresAt&&Number.isFinite(Date.parse(policy.expiresAt))?Date.parse(policy.expiresAt):Infinity;
 const days=RETENTION_DAYS[String(policy.retention||'')],approved=Date.parse(String(policy.approvedAt||''));
 const derived=days&&Number.isFinite(approved)?approved+days*86_400_000:Infinity;
 const earliest=Math.min(explicit,derived);
 return Number.isFinite(earliest)?new Date(earliest).toISOString():null;
}
const sensitivity:WorldMemorySensitivity[]=['public','internal','sensitive','restricted'];
const processing=['allowed','local_only','prohibited'] as const;
const exporting=['allowed','restricted','prohibited'] as const;
const retention=['session','30_days','1_year','indefinite'] as const;
/** Policy meet: copying a record never grants more access or a longer lifetime.
 * This is a pure translation boundary, not a grant issuer or a retained store. */
export function intersectSourcePolicies(...policies:Array<SourcePolicy|undefined>):SourcePolicy{
 const result:SourcePolicy={};
 for(const policy of policies){
  if(!policy)continue;
  for(const [key,values,choose] of [['sensitivity',sensitivity,Math.max],['modelProcessing',processing,Math.max],['exportPolicy',exporting,Math.max],['retention',retention,Math.min]] as const){
   const value=policy[key];if(value===undefined)continue;
   const index=(values as readonly string[]).indexOf(value);if(index<0)throw Error('Invalid inherited source policy: '+key);
   const prior=(values as readonly string[]).indexOf(result[key] as string);
   (result as Record<string,unknown>)[key]=values[prior<0?index:choose(index,prior)];
  }
  if(policy.allowedApplications!==undefined){
   if(!Array.isArray(policy.allowedApplications)||policy.allowedApplications.some(app=>typeof app!=='string'||!app.trim()||app.length>120))throw Error('Invalid inherited application grants.');
   const apps=[...new Set(policy.allowedApplications)];result.allowedApplications=result.allowedApplications?result.allowedApplications.filter(app=>apps.includes(app)):apps;
  }
  // The earliest absolute expiry wins; a copy never outlives a dated parent.
  const expiry=sourcePolicyExpiry(policy);
  if(expiry&&(!result.expiresAt||Date.parse(expiry)<Date.parse(result.expiresAt)))result.expiresAt=expiry;
  if(policy.scope!==undefined)result.scope=result.scope||policy.scope;
  if(policy.jurisdiction!==undefined)result.jurisdiction=result.jurisdiction||policy.jurisdiction;
  if(policy.piiClassification!==undefined){
   const rank=['none','unknown','possible','confirmed'];if(!rank.includes(policy.piiClassification))throw Error('Invalid inherited PII classification.');
   if(rank.indexOf(policy.piiClassification)>rank.indexOf(result.piiClassification||'none'))result.piiClassification=policy.piiClassification;
  }
 }
 return result;
}
