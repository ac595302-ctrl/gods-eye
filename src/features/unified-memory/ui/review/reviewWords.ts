import type {ReviewAnswer,ReviewDecision} from '../../../../shared/reviewDecisions';

/** The words of one decision: the question, the answers and what was done. `left` records are unticked. */
export interface ReviewWords{question:string;yes:string;no:string;/** What the answers do, in one short line. */effect:string;/** The answer of the main button; links that can never be added have only one. */main:ReviewAnswer}
const n=(count:number,one:string,many=one+'s')=>`${count.toLocaleString('en-US')} ${count===1?one:many}`;
const THING:Record<ReviewDecision['kind'],[string,string]>={statements:['statement','statements'],companies:['company','companies'],pair:['pair','pairs'],links:['link','links'],'impossible-links':['link','links'],articles:['article','articles'],failed:['article','articles']};
export const things=(decision:Pick<ReviewDecision,'kind'>,count:number)=>n(count,...THING[decision.kind]);
const same=(type:string)=>/person/i.test(type)?'person':/organi[sz]ation|company/i.test(type)?'organisation':/place|location/i.test(type)?'place':'thing';

export function reviewWords(decision:ReviewDecision,left=0):ReviewWords{
 const all=decision.items.length,kept=all-left,one=all===1;
 switch(decision.kind){
  case 'statements':return {question:one?'Does the article say this?':'Does the article say these things?',yes:one?'Yes, keep it':left?`Keep ${kept}, leave out ${left}`:`Yes, keep all ${all}`,no:one?'No, leave it out':'Leave all out',effect:'What you keep counts as checked by you.',main:'yes'};
  case 'companies':return {question:one?'Is this the right company?':'Are these the right companies?',yes:one?'Yes, it is':left?`Yes to ${kept}, no to ${left}`:`Yes, all ${all}`,no:one?'No, it is not':'No, none',effect:'A confirmed name joins the news about that company to its stock.',main:'yes'};
  case 'pair':{const kind=same(decision.sides?.[0].type||'');return {question:`Is this the same ${kind}?`,yes:'Yes, join them',no:'No, keep them apart',effect:'Joined entries become one, with all their links. Undo splits them again.',main:'yes'};}
  case 'links':return {question:one?'Is this link true?':`Are these links of ${decision.about} true?`,yes:one?'Yes, add it':left?`Add ${kept}, drop ${left}`:`Yes, add all ${all}`,no:one?'No, drop it':'Drop them all',effect:'No sentence came with it, so it is added on your word.',main:'yes'};
  case 'impossible-links':return {question:one?'This suggested link cannot be added':`These ${all} suggested links cannot be added`,yes:'',no:one?'Clear it':`Clear all ${all}`,effect:'Clearing only empties this list. Nothing changes in Memory.',main:'no'};
  case 'articles':return {question:one?`Add this article to Memory?`:`Add these ${all} articles to Memory?`,yes:one?'Yes, add it':left?`Add ${kept}, leave out ${left}`:`Yes, add all ${all}`,no:one?'No, leave it out':'Leave all out',effect:'The people and places they name come too.',main:'yes'};
  case 'failed':return {question:one?'This article could not be saved. Try again?':`These ${all} articles could not be saved. Try again?`,yes:left?`Try ${kept} again, leave out ${left}`:'Try again',no:one?'Leave it out':'Leave all out',effect:decision.about||'',main:'yes'};
 }
}

/** "Kept 9 statements from BBC News", for the line with Undo. */
export function doneWords(decision:ReviewDecision,answer:ReviewAnswer,left=0,alike=1):string{
 const all=decision.items.length,kept=all-left,from=alike>1?` from ${n(alike,'article')}`:decision.source?.publisher?` from ${decision.source.publisher}`:decision.kind==='articles'&&decision.about?` from ${decision.about}`:'';
 if(answer==='later')return decision.kind==='pair'?'Put off until tomorrow':`Put off ${things(decision,all)} until tomorrow`;
 if(decision.kind==='pair')return answer==='yes'?`Joined ${decision.sides![0].label}`:`Kept ${decision.sides![0].label} and ${decision.sides![1].label} apart`;
 if(decision.kind==='impossible-links')return `Cleared ${things(decision,all)}`;
 if(answer==='no')return decision.kind==='links'?`Dropped ${things(decision,all)}`:decision.kind==='companies'?`Said no to ${things(decision,all)}`:`Left out ${things(decision,all)}${from}`;
 const verb=decision.kind==='articles'||decision.kind==='links'?'Added':decision.kind==='failed'?'Trying again:':decision.kind==='companies'?'Confirmed':'Kept';
 return `${verb} ${things(decision,kept)}${from}${left?`, left out ${left.toLocaleString('en-US')}`:''}`;
}

/** The two short lines of a decision in the row of next ones. */
export function shortWords(decision:ReviewDecision):{who:string;what:string}{
 switch(decision.kind){
  case 'statements':return {who:decision.source?.publisher||'An article',what:things(decision,decision.items.length)};
  case 'companies':return {who:'Stock symbols',what:things(decision,decision.items.length)};
  case 'pair':return {who:decision.sides![0].label,what:'Same or different?'};
  case 'links':return {who:decision.about||'A record',what:things(decision,decision.items.length)};
  case 'impossible-links':return {who:'Links to clear',what:things(decision,decision.items.length)};
  case 'articles':return {who:decision.about||'Articles',what:things(decision,decision.items.length)};
  case 'failed':return {who:'Could not be saved',what:things(decision,decision.items.length)};
 }
}
export function when(value?:string,now=Date.now()):string{
 const time=value?Date.parse(value):NaN;
 if(!Number.isFinite(time))return '';
 const minutes=Math.max(0,Math.round((now-time)/60_000));
 if(minutes<60)return minutes<2?'just now':`${minutes} minutes ago`;
 if(minutes<1440){const hours=Math.round(minutes/60);return hours===1?'1 hour ago':`${hours} hours ago`;}
 if(minutes<10_080){const days=Math.round(minutes/1440);return days===1?'yesterday':`${days} days ago`;}
 return new Date(time).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});
}
