import type {BuildingHost,BuildingPin} from '../../../shared/buildingView';
import type {BuildingPlan} from '../../../shared/buildingFootprints';

export const unavailable='This file changed or is no longer available for this view. Reopen it in Unified Files.';
export async function currentBuildingFile(pin:BuildingPin,host:BuildingHost,signal:AbortSignal,action:'content'|'check'){
  const start=Date.now();
  const response=await fetch('/api/workspace/originals/'+encodeURIComponent(pin.originalId)+'/building-view',{
    method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({host,action,pin,confirmed:true}),signal,
  });
  if(!response.ok)throw Error(action==='check'?unavailable:'Footprint view unavailable. Check access and the whole-building GeoJSON limits in Files.');
  const {validFor,sha256,plan}=await response.json() as {validFor:number;sha256?:string;plan?:BuildingPlan};
  const until=start+validFor;
  signal.throwIfAborted();
  if(!Number.isSafeInteger(validFor)||validFor>180000||until<=Date.now()||
     (action==='content' && (sha256!==pin.sha256||!plan?.features?.length)))throw Error(unavailable);
  return {plan,until};
}
