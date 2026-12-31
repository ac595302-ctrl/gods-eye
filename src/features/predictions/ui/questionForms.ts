import type {Outcome} from './client';

/** Numeric and date questions are asked as declared ranges, so every answer is one closed outcome
 * that a source can settle, and the probabilities stay scoreable. At most 8 outcomes. */
export const MAX_OUTCOMES=8;
const id=(index:number,prefix:string)=>`${prefix}_${index+1}`;
const fmt=(value:number)=>Number.isInteger(value)?value.toLocaleString('en-US'):value.toLocaleString('en-US',{maximumFractionDigits:6});

/** Cut points "100, 200, 300" → Below 100 · 100 to under 200 · 200 to under 300 · 300 or more. */
export function numericRangeOutcomes(cuts:number[],unit:string,measure:string,source:string):{outcomes:Outcome[];problem?:string}{
 const sorted=[...new Set(cuts.filter(Number.isFinite))].sort((a,b)=>a-b);
 if(!sorted.length)return {outcomes:[],problem:'Give at least one dividing value.'};
 if(sorted.length+1>MAX_OUTCOMES)return {outcomes:[],problem:`At most ${MAX_OUTCOMES-1} dividing values (${MAX_OUTCOMES} ranges).`};
 const u=unit.trim()?` ${unit.trim()}`:'',what=measure.trim()||'The reported value';
 const outcomes:Outcome[]=[];
 outcomes.push({id:id(0,'range'),label:`Below ${fmt(sorted[0])}${u}`,criterion:`${what} is below ${fmt(sorted[0])}${u}.`,resolvingSourceKind:source});
 for(let index=1;index<sorted.length;index++)outcomes.push({id:id(index,'range'),label:`${fmt(sorted[index-1])} to under ${fmt(sorted[index])}${u}`,criterion:`${what} is at least ${fmt(sorted[index-1])}${u} and below ${fmt(sorted[index])}${u}.`,resolvingSourceKind:source});
 outcomes.push({id:id(sorted.length,'range'),label:`${fmt(sorted[sorted.length-1])}${u} or more`,criterion:`${what} is ${fmt(sorted[sorted.length-1])}${u} or more.`,resolvingSourceKind:source});
 return {outcomes};
}

const day=(value:string)=>new Date(`${value}T00:00:00.000Z`);
const dayLabel=(value:string)=>day(value).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
/** Dividing dates before the settle date → Before d1 · d1 to before d2 · … · dn to the settle date · Not by the settle date. */
export function dateRangeOutcomes(dividers:string[],horizon:string,event:string,source:string):{outcomes:Outcome[];problem?:string}{
 const valid=[...new Set(dividers.filter(value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(day(value).getTime())))].sort();
 if(valid.some(value=>value>=horizon))return {outcomes:[],problem:'Every dividing date must be before the settle date.'};
 if(valid.length+2>MAX_OUTCOMES)return {outcomes:[],problem:`At most ${MAX_OUTCOMES-2} dividing dates.`};
 const what=event.trim()||'It happens';
 const edges=[...valid,horizon];
 const outcomes:Outcome[]=[];
 // With no dividing date the first range runs to the settle date itself, so no day falls between outcomes.
 outcomes.push(valid.length?{id:id(0,'period'),label:`Before ${dayLabel(edges[0])}`,criterion:`${what} before ${dayLabel(edges[0])} (UTC).`,resolvingSourceKind:source}
  :{id:id(0,'period'),label:`By ${dayLabel(horizon)}`,criterion:`${what} on or before ${dayLabel(horizon)} (UTC).`,resolvingSourceKind:source});
 for(let index=1;index<edges.length;index++)outcomes.push({id:id(index,'period'),label:`${dayLabel(edges[index-1])} to ${index===edges.length-1?dayLabel(edges[index]):`before ${dayLabel(edges[index])}`}`,
  criterion:`${what} on or after ${dayLabel(edges[index-1])} and ${index===edges.length-1?`on or before ${dayLabel(edges[index])}`:`before ${dayLabel(edges[index])}`} (UTC).`,resolvingSourceKind:source});
 outcomes.push({id:'not_by_settle_date',label:`Not by ${dayLabel(horizon)}`,criterion:`${event.trim()?`“${what}”`:'It'} has not happened by the end of ${dayLabel(horizon)} (UTC).`,resolvingSourceKind:source});
 return {outcomes};
}
