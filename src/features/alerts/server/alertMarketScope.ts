import type { Alert } from '../shared/alertTypes';
import { alertLane, PERSONAL_MAX, PERSONAL_MIN, type AlertSignal } from '../shared/alertRanking';

/** Matching a list is local to Alerts. A saved article, a model prompt and
 * an API key do not inherit permission to read that list. */
export const marketReason = (signal:Pick<AlertSignal,'id'>) => signal.id==='you-hold'||signal.id==='you-watch';
export const refersToPortfolio = (text:string) => /\byou (?:own|hold|are invested in)\b|\byour (?:holdings?|positions?|portfolio|watch\s?list)\b/i.test(text);
export function withoutMarketReasons(alert:Alert, current?:ReadonlySet<string>):Alert {
 const personal=alert.personal;
 const hasList=personal?.signals.some(marketReason);
 const signals=hasList?personal!.signals.filter(signal=>!marketReason(signal)||current?.has(signal.text)):personal?.signals;
 const removed=hasList&&signals?.length!==personal!.signals.length;
 const opinion=alert.judgement;
 const privateOpinion=opinion&&(refersToPortfolio(opinion.reason+' '+opinion.matters) ||
    (removed && !opinion.excludesPersonalLists));
 if(!removed&&!privateOpinion)return alert;
 const result={...alert};
 if(privateOpinion)delete result.judgement;
 if(removed){
  if(signals?.length)result.personal={...personal!,signals,points:Math.min(PERSONAL_MAX,Math.max(PERSONAL_MIN,signals.reduce((sum,s)=>sum+s.points,0)))};
  else delete result.personal;
 }
 const base=alert.ruleTier||alert.tier;
 result.tier=alertLane(base,result).tier;
 if(result.tier===base)delete result.ruleTier;
 else result.ruleTier=base;
 return result;
}
