export const deskTraceLaunchKeys=['stockGraphSelection','sportsGraphSelection'] as const;

const has=(value:object,key:string)=>Object.prototype.hasOwnProperty.call(value,key);

/** Existing singleton merge calls this for a genuine new destination. A
 * focus-only activation preserves the exact request and its own return. */
export function retireDeskTraceDestination(previous:Record<string,unknown>,incoming:Record<string,unknown>|undefined,
  merged:Record<string,unknown>,otherDestinations:readonly string[]) {
  const next=incoming||{};
  const ownsTrace=deskTraceLaunchKeys.some(key=>has(next,key));
  const hadTrace=deskTraceLaunchKeys.some(key=>has(previous,key));
  const other=[...otherDestinations,'graphTicket','editorTicket','sessionLaunch','evidenceNavigation','canonicalSelection','query'].some(key=>has(next,key))||next.tacticalLayout==='map';
  if(ownsTrace||other)for(const key of deskTraceLaunchKeys)if(!has(next,key))delete merged[key];
  if(ownsTrace) {
    // Conflicting launches reach the receiver as invalid. Do not fall
    // through to a valid owner or to a previously open workspace.
    const mixed=other||deskTraceLaunchKeys.every(key=>has(next,key));
    if(mixed) {
      delete merged.stockGraphSelection;
      merged.sportsGraphSelection=null;
    }
    if(!has(next,'returnTo'))delete merged.returnTo;
    for(const key of otherDestinations)delete merged[key];
    for(const key of ['evidenceNavigation','canonicalSelection','initialIncludeNeighbours','initialEntityLabel','initialNodeLimit','enrichmentRevisionIds',
      'inspectEdit','editorTicket','query','sessionLaunch','tacticalLayout'])delete merged[key];
  }else if(hadTrace&&!other)merged.returnTo=previous.returnTo;
}
