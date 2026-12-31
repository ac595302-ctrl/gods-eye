import {stockTraceRequest,type StockTraceRequest} from './deskTrace';
import {sportsGraphSelectionSchema,type SportsGraphSelection} from './sportsGraphSelection';

import {deskTraceLaunchKeys} from './deskTraceWindowKeys';
export {deskTraceLaunchKeys} from './deskTraceWindowKeys';
export type DeskTraceLaunch={kind:'stock';request:StockTraceRequest}|{kind:'sports';request:SportsGraphSelection};
export type DeskTraceDestination=DeskTraceLaunch|{kind:'invalid'}|{kind:'none'};

const has=(value:object,key:string)=>Object.prototype.hasOwnProperty.call(value,key);

/** Presence matters: malformed or conflicting scoped launches cannot turn
 * into a generic map. Keep the body of the selected request only. */
export function readDeskTraceLaunch(raw:unknown):DeskTraceDestination {
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return {kind:'none'};
  const data=raw as Record<string,unknown>,stock=has(data,deskTraceLaunchKeys[0]),sports=has(data,deskTraceLaunchKeys[1]);
  if(!stock&&!sports)return {kind:'none'};
  if((stock&&sports)||['graphTicket','editorTicket','entityId','initialEntityId','initialWorkspaceId','initialObjectIds',
    'nodeConstruct','sessionLaunch','evidenceNavigation','canonicalSelection','query','memoryTab','layerEdit','buildPicture','initialBuildRefinePrompt']
    .some(key=>has(data,key))||data.tacticalLayout==='map')return {kind:'invalid'};
  if(stock){
    const parsed=stockTraceRequest.safeParse(data.stockGraphSelection);
    return parsed.success&&parsed.data.stage==='verify'&&!!parsed.data.proofDigest
      ? {kind:'stock',request:parsed.data}:{kind:'invalid'};
  }
  const parsed=sportsGraphSelectionSchema.safeParse(data.sportsGraphSelection);
  if(!parsed.success)return {kind:'invalid'};
  const request=parsed.data,slots=new Set(request.sections.map(section=>section.slot));
  const match=request.key.startsWith('sports-match:');
  if(slots.size!==request.sections.length||!slots.has('listing')||
    request.sections.some(section=>section.objectId!==request.objectId||section.revision!==request.revision)||
    (match?!slots.has('event')||[...slots].some(slot=>!['listing','event','summary'].includes(slot))
      :slots.size!==2||[...slots].some(slot=>!/^(listing|profile|statistics|schedule(?:-\d{4})?)$/.test(slot))))return {kind:'invalid'};
  return {kind:'sports',request};
}
