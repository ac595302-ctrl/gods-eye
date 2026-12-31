import {intelInvestigationSchema,type IntelAnnotation,type IntelInvestigation} from './intelInvestigation';
import {investigationContextKey,type InvestigationContext} from './investigationContext';

export type SourceFollowUp=
 |{type:'pin'}
 |{type:'passage';quote:string}
 |{type:'verify';task:string}
 |{type:'competing-claim';claim:string;rationale:string;alternative?:string};

export const PASSAGE_MAX_CHARS=1500;

/** A source stays pinned once, while any number of tasks and claims can refer to it. */
export function addSourceFollowUp(investigation:IntelInvestigation,context:InvestigationContext,followUp:SourceFollowUp,newId:()=>string=()=>crypto.randomUUID()):{investigation:IntelInvestigation;duplicate:boolean}{
 let annotation:IntelAnnotation;
 if(followUp.type==='pin'){
  const key=investigationContextKey(context);
  if(investigation.annotations.some(item=>item.kind==='note'&&item.context&&investigationContextKey(item.context)===key))return {investigation,duplicate:true};
  annotation={id:newId(),kind:'note',text:context.title,evidence:[],context};
 }else if(followUp.type==='passage'){
  // The operator's exact selection, kept as a note on its source. Repeats of one passage stay single.
  const quote=followUp.quote.trim().slice(0,PASSAGE_MAX_CHARS),key=investigationContextKey(context);
  if(investigation.annotations.some(item=>item.kind==='note'&&item.text===quote&&item.context&&investigationContextKey(item.context)===key))return {investigation,duplicate:true};
  annotation={id:newId(),kind:'note',text:quote,evidence:[],context};
 }else if(followUp.type==='verify'){
  // An open question pinned to its source: the operator's task, never a verification result.
  annotation={id:newId(),kind:'question',questionState:'open',text:followUp.task.trim(),evidence:[],context};
 }else{
  const alternative=followUp.alternative?.trim();
  annotation={id:newId(),kind:'claim',text:followUp.claim.trim(),evidence:[],context,assessment:{support:'challenges',independence:'unknown',rationale:followUp.rationale.trim(),...(alternative?{alternative}:{})}};
 }
 return {investigation:intelInvestigationSchema.parse({...investigation,annotations:[...investigation.annotations,annotation]}),duplicate:false};
}

export type TimelineRow={
 when:string|null;basis:string|null;type:string;status:string;text:string;
 source:string;sourceKind:string;location:string;version:string;lastCheck:string;rationale:string;alternative:string;
};
const location=(context:InvestigationContext)=>{
 switch(context.kind){
  case 'article':return context.url;
  case 'memory':return 'memory:'+context.objectId;
  case 'analytics':return 'analytics:'+context.sourceId+(context.unitId?'#'+context.unitId:'');
  case 'market':return 'market:'+context.symbol;
  default:return 'artifact:'+context.artifactId;
 }
};
const version=(context:InvestigationContext)=>{
 switch(context.kind){
  case 'memory':return context.textRevision||'';
  case 'analytics':return context.evidenceRevision||context.sourceRevision;
  case 'artifact':return context.artifactRevision;
  default:return '';
 }
};

/** Each entry with the source, version and check it was recorded against. A missing date stays missing
 * and sorts last. Nothing here confirms a claim: the rows report what the operator recorded. */
export function investigationTimeline(investigation:IntelInvestigation):TimelineRow[]{
 const rows=investigation.annotations.map(item=>{
  const range=item.context?.timeRange;
  return {
   when:range?.start??null,basis:range?.basis??null,
   type:item.kind==='question'?'Task or question':item.kind==='claim'?'Claim':item.kind==='decision'?'Decision':'Source or note',
   status:item.kind==='question'?(item.questionState==='resolved'?'Resolved':'Open'):item.assessment?({supports:'Supports',challenges:'Challenges',unresolved:'Unresolved'} as const)[item.assessment.support]:'',
   text:item.text,source:item.context?.title??'',sourceKind:item.context?.kind??'',location:item.context?location(item.context):'',version:item.context?version(item.context):'',
   lastCheck:item.contextCheck?`${item.contextCheck.state} at ${item.contextCheck.checkedAt}`:'',
   rationale:item.assessment?.rationale??'',alternative:item.assessment?.alternative??'',
  };
 });
 return rows.map((row,index)=>({row,index})).sort((a,b)=>{
  if(a.row.when&&b.row.when)return Date.parse(a.row.when)-Date.parse(b.row.when)||a.index-b.index;
  if(a.row.when)return -1;
  if(b.row.when)return 1;
  return a.index-b.index;
 }).map(({row})=>row);
}

const CSV_COLUMNS:Array<[keyof TimelineRow,string]>=[['when','When'],['basis','Date basis'],['type','Type'],['status','Status'],['text','Text'],['source','Source'],['sourceKind','Source kind'],['location','Location'],['version','Version'],['lastCheck','Last check'],['rationale','Rationale'],['alternative','Alternative']];
const csvCell=(value:string|null)=>{
 const text=value??'';
 // A spreadsheet would run a cell starting with these as a formula. Source text is untrusted.
 const safe=/^[=+\-@\t\r]/.test(text)?"'"+text:text;
 return /[",\n\r]/.test(safe)?`"${safe.replace(/"/g,'""')}"`:safe;
};
export function timelineCsv(rows:TimelineRow[]){
 return [CSV_COLUMNS.map(([,label])=>label).join(','),...rows.map(row=>CSV_COLUMNS.map(([key])=>csvCell(row[key])).join(','))].join('\r\n')+'\r\n';
}
export function timelineJson(rows:TimelineRow[],meta:{conversationId:string;title:string;revision:number;exportedAt:string}){
 return JSON.stringify({version:1,kind:'god-s-eye.evidence-timeline',...meta,note:'Records what the operator kept and when each source was last checked. It does not verify any claim.',rows},null,2);
}
