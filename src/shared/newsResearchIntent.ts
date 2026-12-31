/** Layout/expansion never authorizes a second report or broader subject. */
export function requestsInvestigationReport(question: string) {
  if (/\b(?:don't|do not|no|without)\b.{0,24}\b(?:report|investigation|briefing)\b/i.test(question)) return false;
  return /\b(?:create|build|prepare|write|generate|produce|show|give|make|want|like)\b.{0,55}\b(?:investigation report|investigative report|interactive investigation|detailed briefing|full report)\b/i.test(question)
    || /^\s*(?:an?\s+)?(?:investigation report|full report)\s*[?.!]?\s*$/i.test(question);
}
export function isFocusedNewsFollowup(question: string, selectedCount: number) {
  return selectedCount > 0 && /^(?:(?:any|what(?:'s| is| has)?|the|latest|please|give me|can you|could you|on this|this|story|article|news)\s*)*(?:update[s]?|changed|new|happened|developments|summary|summarize|explain)(?:\s+(?:on|about|for|in|this|that|the|story|article|please|it|since|then|now))*[?!.\s]*$/i.test(question.trim());
}

const focusNoise=new Set('the and for with from that this what when where why how are was were has have had will would could should into after before news world global breaking latest update updates story article report says said voters decide whether take step toward about'.split(' '));
function subjectTerms(text:string){const terms:string[]=text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];return terms.filter(term=>term.length>2&&!focusNoise.has(term));}
/** A short follow-up may narrow/broaden its event, but cannot become another topic. */
export function hasFocusedNewsAnchor(query:string,sources:Array<{title:string;summary?:string}>){
  const anchors=new Set(subjectTerms(sources.map(source=>source.title+' '+(source.summary||'')).join(' ')));
  return subjectTerms(query).some(term=>anchors.has(term));
}

/** "Draw me how …", "Can you plot the …", "Show it as a graph": said as a wish, so "could this draw the US into a war" is not one. */
const DRAW=/(?:^|[.?!;:]\s+|\b(?:please|can you|could you|would you)\s+)(?:draw|sketch|plot|graph|chart|visuali[sz]e|illustrate|diagram)\s+\S|\b(?:draw|sketch|plot|visuali[sz]e|illustrate)\s+(?:me|us|how)\b|\bas an?\s+(?:chart|graph|map|diagram|timeline|drawing|picture)\b/i;
/** Explicit visual requests retain their renderer without authorizing an extra report. */
export function requestsNewsVisual(question:string){
 if (/\b(?:don't|do not|no|without)\b.{0,24}\b(?:report|timeline|chart|map|diagram|visual)\b/i.test(question)) return false;
 return requestsInvestigationReport(question) || /\b(?:make|build|create|show|draw|plot|reconstruct)\b.{0,65}\b(?:timeline|chart|graph|map|diagram|drawing|picture|infographic|visual|visuali[sz]ation|interactive briefing)\b/i.test(question)
  || DRAW.test(question) && !/\bdraw\s+(?:an?|the|any|some)?\s*(?:conclusions?|lessons?|lines?|parallels?|comparisons?|distinctions?|attention)\b/i.test(question);
}
