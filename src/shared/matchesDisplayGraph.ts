import {graphHandoffRequestSchema,graphHandoffVerification,type GraphHandoffRequest,type ResolvedGraphHandoff} from './graphHandoff';
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export const until=(g:ResolvedGraphHandoff)=>g.expiresAt===null?Infinity:Date.parse(g.expiresAt);
const digest=(v:string)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);

export function matchesDisplay(request:GraphHandoffRequest,g:ResolvedGraphHandoff){
  if(!g||g.stage!==request.stage||g.purpose!=='display'||g.version!==2||
    g.consumer!==request.consumer||g.origin!==request.origin||g.destination!==request.destination||g.scope!==request.scope||
    !digest(g.proofDigest)||!g.policyFingerprint||!(until(g)>Date.now())||
    !Array.isArray(g.items)||!Array.isArray(g.relations)||g.items.length!==request.records.length||
    g.relations.length!==request.relations.length||!Number.isSafeInteger(g.graphRevision))return false;
  const label=(s:string)=>typeof s==='string'&&!!s.trim()&&s.length<=2048;
  if(!Number.isFinite(Date.parse(g.resolvedAt))||g.items.some(r=>!r||!label(r.title)||!label(r.kind)||
    !label(r.reviewStatus)||!label(r.epistemicClass)||
    (r.location!==null&&(!r.location||r.location.basis!=='recorded'||!Number.isFinite(r.location.lat)||
      !Number.isFinite(r.location.lng)||Math.abs(r.location.lat)>90||Math.abs(r.location.lng)>180)))||
    g.relations.some(e=>!e||!label(e.label)||!label(e.epistemicStatus)||!label(e.validationStatus)||
      !['operator','source'].includes(e.basis)))return false;
  try{
    const exact=graphHandoffVerification(g);
    const checked=graphHandoffRequestSchema.parse(request);
    if(request.stage==='verify')return equal(exact,checked);
    return [...checked.records,...checked.relations].every((r,i)=>{
      const item=i<checked.records.length?exact.records[i]:exact.relations[i-checked.records.length];
      return Object.keys(r).every(k=>equal(Reflect.get(r,k),Reflect.get(item,k)));
    });
  }catch{return false;}
}
