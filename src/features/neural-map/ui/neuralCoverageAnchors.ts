/** Narrow, explicit identifiers in titles. Counts and amounts deliberately do
 * not participate: an updated injury toll is still related coverage. Missing
 * or ambiguous anchors never create an identity or veto a known event/link. */
export function coverageIdentityAnchors(title:string) {
  const text=title.normalize('NFKC').toLowerCase().slice(0,2_000);
  const anchors=new Map<string,Set<string>>();
  const add=(kind:string,value:string)=>{const values=anchors.get(kind)||new Set<string>();values.add(value);anchors.set(kind,values);};
  for(const match of text.matchAll(/\bq([1-4])\b/g))add('quarter',match[1]);
  const quarters:Record<string,string>={first:'1',second:'2',third:'3',fourth:'4','1st':'1','2nd':'2','3rd':'3','4th':'4'};
  for(const match of text.matchAll(/\b(first|second|third|fourth|1st|2nd|3rd|4th)\s+quarter\b/g))add('quarter',quarters[match[1]]);
  if(/\b(?:earnings|fiscal|quarter|q[1-4]|fy)\b/.test(text))for(const match of text.matchAll(/\b(?:19|20)\d{2}\b/g))add('reporting-year',match[0]);
  for(const match of text.matchAll(/\bflight\s+(?:number\s+)?([a-z]{0,3}\s?\d{1,5})\b/g))add('flight',match[1].replace(/\s/g,''));
  return anchors;
}

export function conflictingCoverageAnchors(left:ReadonlyMap<string,Set<string>>,right:ReadonlyMap<string,Set<string>>) {
  for(const [kind,values]of left){const other=right.get(kind);if(other?.size&&![...values].some(value=>other.has(value)))return true;}
  return false;
}
