import {z} from 'zod';

/** Intel Search prediction layer, restored from the retired JEPA node in a form the host can check:
 * before collecting deeper, the model commits to what it expects to find (and not find, and what would
 * prove it wrong); at the end it reconciles each expectation with the evidence, proposes the next
 * discriminating searches and names leading indicators to watch. The block is the model's own
 * accounting, rendered and labelled as such; it is never evidence, and nothing in it runs by itself. */
export const INTEL_EXPECTATION_CONTRACT=`EXPECTATIONS (prediction layer): For an investigative, explanatory, contested or forward-looking question, after your first reconnaissance and before deeper collection, commit privately to 2-4 testable expectations: what deeper collection should find (expect), what it should NOT find if your working model is right (absent), and one observation that would prove the working model wrong (falsifier). Let them steer which searches you run next. Do not rationalize: when an expectation fails, say so in the answer and update the model. At the end of the answer, include one fenced godseye-expectations JSON object: {"version":1,"expectations":[{"text","kind":"expect"|"absent"|"falsifier","result":"confirmed"|"contradicted"|"not_found"|"untested","citationIds":[C-number IDs],"citationUrls":[inspected URLs]}],"next":[{"question","why"}],"watch":[{"indicator","subject","by":"YYYY-MM-DD"}]}. Write each expectation as it was committed before the evidence, not rewritten afterwards. result is your reconciliation: confirmed or contradicted require cited evidence; not_found means you looked and did not find it; untested means you did not get to it. next lists up to 4 follow-up searches that would best distinguish the leading explanation from its rival, each with why. watch lists up to 3 future observable signals (leading indicators) with the person/organization/place they concern and, if the question implies one, a date to check by; they are suggestions the operator may turn into a tracked prediction. Skip the whole block for simple lookups, greetings or questions where expectations add nothing. Never invent citations; the block does not replace cited prose.`;

const text=(max:number)=>z.string().trim().min(1).max(max);
export const intelExpectationsSchema=z.object({
 version:z.literal(1),
 expectations:z.array(z.object({text:text(400),kind:z.enum(['expect','absent','falsifier']),result:z.enum(['confirmed','contradicted','not_found','untested']),
  citationIds:z.array(z.string().max(16)).max(8).optional(),citationUrls:z.array(z.string().max(2000)).max(8).optional()}).strip()).min(1).max(6),
 next:z.array(z.object({question:text(300),why:z.string().trim().max(300).optional()}).strip()).max(4).optional(),
 watch:z.array(z.object({indicator:text(300),subject:z.string().trim().max(160).optional(),by:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()}).strip()).max(3).optional(),
}).strip();
export type IntelExpectations=z.infer<typeof intelExpectationsSchema>;
export type CheckedExpectation=IntelExpectations['expectations'][number]&{unsupported:boolean;unknownCitations:string[]};

/** Parse a fenced block and check its claims against the turn's real receipts. A confirmed or
 * contradicted result without a known citation is marked unsupported (shown, not hidden). */
export function checkIntelExpectations(code:string,citations:ReadonlyArray<{id:string;url?:string}>):{value:Omit<IntelExpectations,"expectations">&{expectations:CheckedExpectation[]}}|{error:string}{
 let raw:unknown;
 try{raw=JSON.parse(code);}catch{return {error:'The expectations block is not valid JSON; the answer above is unchanged.'};}
 const parsed=intelExpectationsSchema.safeParse(raw);
 if(!parsed.success)return {error:'The expectations block does not follow the expected shape; the answer above is unchanged.'};
 const ids=new Set(citations.map(item=>item.id)),urls=new Set(citations.flatMap(item=>item.url?[item.url]:[]));
 return {value:{...parsed.data,expectations:parsed.data.expectations.map(item=>{
  const unknownCitations=[...(item.citationIds||[]).filter(id=>!ids.has(id)),...(item.citationUrls||[]).filter(url=>!urls.has(url))];
  const known=(item.citationIds||[]).filter(id=>ids.has(id)).length+(item.citationUrls||[]).filter(url=>urls.has(url)).length;
  return {...item,unknownCitations,unsupported:(item.result==='confirmed'||item.result==='contradicted')&&!known};
 })}};
}

/** A watch item becomes a Predictions draft: a question and the subject name to search. Opening it makes no model call. */
export function watchPredictionDraft(item:NonNullable<IntelExpectations['watch']>[number]){
 const by=item.by?` by ${item.by}`:'';
 return {draftQuestion:`Will this happen${by}: ${item.indicator.replace(/[.?!\s]+$/,'')}?`.slice(0,400),...(item.subject?{subjectQuery:item.subject}:{}),...(item.by?{draftHorizon:item.by}:{})};
}
