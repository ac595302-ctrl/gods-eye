import { z } from 'zod';

export const sportsReviewRole = z.enum(['score','fact','metric','box','play','fixture','athlete','leader','identity']);
const text=(max:number)=>z.string().max(max);
const instant=text(48).refine(value=>Number.isFinite(Date.parse(value)));
export const sportsReviewRowSchema=z.object({
  label:text(240).min(1),value:text(400).min(1),role:sportsReviewRole.optional(),
  context:text(300).optional(),instant:text(48).optional(),result:text(24).optional(),
}).strict();
export type SportsReviewRow=z.infer<typeof sportsReviewRowSchema>;

export const sportsReviewPanelSchema=z.object({
  slot:z.string().regex(/^(listing|event|summary|profile|roster|statistics|schedule(?:-\d{4})?|scoreboard|identity)$/),
  sourceId:text(256).min(1),checkedAt:instant,rows:z.array(sportsReviewRowSchema).max(320),
  omitted:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),coverage:text(600).optional(),
}).strict();
export type SportsReviewPanel=z.infer<typeof sportsReviewPanelSchema>;

const citationKey=z.string().max(200).regex(/^sports:[A-Z0-9]{2,8}:(?:match|team|scoreboard):(?:\d{1,18}|board):(?:current|\d{4}-\d{2}-\d{2}):[a-f0-9]{64}(?::home:identity|:away:identity)?$/);
export const sportsReceiptDisplaySchema=z.object({
  sportsCitation:citationKey.optional(),
  objectId:z.string().regex(/^wmobj_(?:[a-f0-9]{24}|research_[a-f0-9]{32})$/),
  revision:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  observations:z.array(z.object({name:text(500).min(1),sourceId:text(256).min(1),section:text(60),
    checkedAt:instant,description:text(4000),panels:z.array(sportsReviewPanelSchema).min(1).max(5)}).strict()).min(1).max(5),
}).strict();
export type SportsReceiptDisplay=z.infer<typeof sportsReceiptDisplaySchema>;

export function sportsSectionTitle(slot:string):string {
  if(slot.startsWith('schedule-'))return slot.slice(9)+' schedule';
  switch(slot){
    case 'listing':return 'Provider listing';
    case 'event':return 'Game result & status';
    case 'summary':return 'Game summary';
    case 'profile':return 'Profile';
    case 'statistics':return 'Reported statistics';
    case 'roster':return 'Listed roster';
    case 'schedule':return 'Selected season schedule';
    case 'scoreboard':return 'Scoreboard snapshot';
    case 'identity':return 'Provider identity';
    default:return 'Retained observation';
  }
}
export function sportsResultCounts(rows:readonly SportsReviewRow[]){
  const counts={W:0,L:0,D:0,unclassified:0};
  for(const row of rows){
    const result=row.result?.toUpperCase();
    if(result==='W'||result==='L'||result==='D')counts[result]++;
    else counts.unclassified++;
  }
  return counts;
}

const id=z.string().regex(/^wmobj_[a-f0-9]{24}$/);
const revision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const version=z.string().min(1).max(128);
const section=z.object({objectId:id,revision,slot:z.string().regex(/^(listing|event|summary|profile|roster|statistics|schedule(?:-\d{4})?)$/),
  sourceId:z.string().startsWith('sports-desk:v2:').max(220),generation:revision,contentRevision:version,policyRevision:version,
  checkedAt:z.string().max(40).refine(value=>Number.isFinite(Date.parse(value))),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const sportsReceiptRequestSchema=z.union([
  z.object({state:z.literal('saved'),objectId:id,revision,sections:z.array(section).min(1).max(5)}).strict(),
  z.object({sportsCitation:citationKey}).strict(),
]);
export type ReceiptRequest=z.infer<typeof sportsReceiptRequestSchema>;
export async function checkReceiptView(request:ReceiptRequest,raw:unknown,expectedId?:string):Promise<SportsReceiptDisplay|null>{
  const parsed=sportsReceiptDisplaySchema.safeParse(raw);
  if(!parsed.success)return null;
  const result=parsed.data;
  if(expectedId&&expectedId!==result.objectId)return null;
  if('state' in request){
    if(result.sportsCitation||new Set(request.sections.map(pin=>pin.slot)).size!==request.sections.length||
      request.sections.some(pin=>pin.objectId!==request.objectId||pin.revision!==request.revision)||
      result.objectId!==request.objectId||result.revision!==request.revision||
      result.observations.length!==request.sections.length||
      new Set(result.observations.map(item=>item.section)).size!==request.sections.length||
      !request.sections.every(pin=>result.observations.some(item=>item.section===pin.slot&&item.sourceId===pin.sourceId&&
        item.checkedAt===pin.checkedAt&&item.panels.length===1&&item.panels[0].slot===pin.slot)))return null;
  }else{
    const item=result.observations[0];
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['sports-ask-v2',request.sportsCitation])));
    const identity=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    if(result.sportsCitation!==request.sportsCitation||result.observations.length!==1||
       result.objectId!=='wmobj_research_'+identity.slice(0,32)||
       !/^wm_research_[a-f0-9]{24}_[a-f0-9]{24}$/.test(item.sourceId)||
       !item.sourceId.startsWith('wm_research_'+identity.slice(0,24)+'_')||
       item.section!==(request.sportsCitation.endsWith(':identity')?'Team identity':'Provider snapshot'))return null;
  }
  if(result.observations.some(item=>item.panels.some(panel=>panel.sourceId!==item.sourceId||panel.checkedAt!==item.checkedAt)||
    new Set(item.panels.map(panel=>panel.slot)).size!==item.panels.length))return null;
  return result;
}
