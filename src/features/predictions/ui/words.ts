import {MEMORY_RECORD_TYPES,memoryRecordType} from '../../../shared/memoryRecordPresentation';
import type {Outcome,Subject} from './client';

/** The words that every Predictions view shares. */
export const dateLabel=(value?:string)=>value?new Date(value).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):'—';
export const dateTimeLabel=(value?:string)=>value?new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'—';
/** A settle day (UTC) in words; its year only when it is not this one. */
export const dayLabel=(day:string,now=new Date())=>new Date(`${day.slice(0,10)}T12:00:00Z`).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC',...(day.slice(0,4)===String(now.getFullYear())?{}:{year:'numeric'})});
/** Calendar days from today to a settle day; the day itself is 0. */
export const daysUntil=(day:string,now=new Date())=>Math.round((Date.parse(`${day.slice(0,10)}T00:00:00Z`)-Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()))/86_400_000);
export const inDays=(day:string)=>{const days=daysUntil(day);return days<0?'the day has passed':days===0?'today':days===1?'tomorrow':days<60?`in ${days} days`:`in ${Math.round(days/30.4)} months`;};
/** A small chance is not zero and a large one is not certain. */
export const percent=(value?:number|null)=>typeof value!=='number'?'':value>0&&value<.01?'<1%':value<1&&value>.99?'>99%':`${Math.round(value*100)}%`;
export const bandLabel={high:'High',medium:'Medium',low:'Low'} as Record<string,string>;
/** One vocabulary with Library and maps: Person, Organization, Place, Event (kind alone cannot tell people from topics). */
export const subjectTypeLabel=(subject:Pick<Subject,'kind'|'subtype'>)=>{const type=memoryRecordType({kind:subject.kind,subtype:subject.subtype});return type==='other'?subject.subtype.replace(/_/g,' '):MEMORY_RECORD_TYPES[type].label;};
/** What a recommendation asks for, in plain words. */
export const actionLabel:Record<string,string>={watch_subject:'Keep watching',verify_claim:'Check a claim',review_source:'Read a source again',research_question:'Research a question',gather_evidence:'Find more evidence'};
/** Machine words as a person writes them: only the first letter is a capital. */
export const sentence=(text:string)=>text.charAt(0).toUpperCase()+text.slice(1);
export const slug=(text:string,index:number)=>(text.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,32)||`outcome_${index+1}`);

/** "None of these" closes a list of names, so that exactly one answer is true on the settle day. */
export const NONE='None of these';
export const yesNo=():Outcome[]=>[{id:'yes',label:'Yes',criterion:'',resolvingSourceKind:'official statement or news'},{id:'no',label:'No',criterion:'',resolvingSourceKind:'later news report'}];
export const namedAnswers=(names=['','']):Outcome[]=>[...names.map((label,index)=>({id:label?slug(label,index):`outcome_${index+1}`,label,criterion:'',resolvingSourceKind:'official statement or news'})),{id:'none_of_these',label:NONE,criterion:'',resolvingSourceKind:'later news report'}];
/** What settles an answer when nothing else is written: shown in its place, used as it is, and open to change. */
export const usualCriterion=(item:Outcome,outcomes:Outcome[])=>{
 const label=item.label.trim();
 if(outcomes.length===2&&item.id==='yes')return 'A published report or an official statement shows it happened, as the question says, after this forecast was made and on or before the settle date.';
 if(outcomes.length===2&&item.id==='no')return 'The settle date (UTC) ends and no published report or official statement shows it happened after this forecast was made.';
 if(label.toLowerCase()===NONE.toLowerCase())return 'The settle date (UTC) ends and no published report or official statement confirms one of the other answers.';
 return label?`A published report or an official statement confirms “${label}” as the answer to the question, on or before the settle date.`:'';
};

export type ForecastSample={frame?:string;probabilities?:Record<string,number>;/** What it said before its faults were corrected. */before?:Record<string,number>};
/** The forecasts as the saved average counts them. One of them is corrected after its faults were looked for, and the average
 * takes the corrected numbers. To show the earlier ones gave "the average of 72% to 76%" beside a saved 78% (26 Dec 2026). */
export function countedForecasts(prediction:any):ForecastSample[]{
 const samples=(prediction?.ensemble?.samples||[]) as ForecastSample[],corrected=prediction?.revision?.probabilities as Record<string,number>|undefined;
 return samples.map((sample,index)=>{
  const ids=Object.keys(sample.probabilities||{});
  if(index!==prediction.ensemble.lead||!corrected||!ids.length||ids.some(id=>!(corrected[id]>=0&&corrected[id]<=1)))return sample;
  const total=ids.reduce((sum,id)=>sum+corrected[id],0);if(Math.abs(total-1)>.05)return sample;
  const probabilities=Object.fromEntries(ids.map(id=>[id,corrected[id]/total]));
  return ids.some(id=>Math.abs(probabilities[id]-sample.probabilities![id])>=.005)?{...sample,probabilities,before:sample.probabilities}:sample;
 });
}
