/** Exact identifier namespaces for reviewed source contributions. Names are never keys. */
export type ResearchIdentifier = {kind:'domain'|'email'|'ticker';value:string};
export function normalizeResearchIdentifier(input:ResearchIdentifier):ResearchIdentifier {
 const raw=String(input.value||'').trim();
 if(input.kind==='domain'){
  if(!/^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(raw))throw Error('Use an exact domain, such as example.com, without a URL or path.');
  return{kind:'domain',value:raw.toLowerCase()};
 }
 if(input.kind==='email'){
  if(raw.length>254||!/^[-.!#$%&'*+/=?^_`{|}~a-z0-9]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(raw))throw Error('Use a complete source email address.');
  const at=raw.lastIndexOf('@');return{kind:'email',value:raw.slice(0,at)+'@'+raw.slice(at+1).toLowerCase()};
 }
 if(input.kind==='ticker'&&/^[A-Z0-9]{2,12}:[A-Z0-9][A-Z0-9.-]{0,19}$/i.test(raw))return{kind:'ticker',value:raw.toUpperCase()};
 throw Error('A ticker needs its exchange, such as NASDAQ:MSFT.');
}
export function compatibleResearchIdentifier(type:string,kind:ResearchIdentifier['kind']){return kind==='email'?type==='person':type==='organization';}
export type ResearchIdentityMatch={objectId:string;label:string;entityType:string;revision:number;sourceCount:number;identifier:ResearchIdentifier};
export type ReviewedIdentityMatch={clientRef:string;objectId:string;expectedRevision:number;entityType:string;identifier:ResearchIdentifier;localReference:string};
