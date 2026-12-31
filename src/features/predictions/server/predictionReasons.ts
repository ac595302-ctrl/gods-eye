import {figuresIn,statesFigure} from '../../../shared/figureClaims';
import type {ModelReasons,PredictionReasons} from '../contracts/prediction';

/** The reasons of a forecast, in parts that a person can check (owner, 23 Dec 2026: "check the reasoning"): the chance it
 * started from, what the evidence says for each answer, and what would move it. Every sentence of the argument needs a
 * source, so a starting chance could not be said there without a false citation; here it is said as the model's own.
 * Pure: no model and no store. A point without a source of the pack is left out and counted, never shown as supported, and
 * a figure that the named source does not hold is named. */
export function checkReasons(value:ModelReasons&{argument:string},scope:{outcomeIds:ReadonlySet<string>;textOf(sourceId:string):string|undefined;sentences(text:string):string[]}):PredictionReasons{
 const cited=(text:string)=>[...new Set([...text.matchAll(/\[([^\]]{1,220})\]/g)].map(match=>match[1].trim()))],known=(id:string)=>scope.textOf(id)!==undefined;
 const points=(value.points||[]).filter(point=>{const ids=cited(point.text);return scope.outcomeIds.has(point.toward)&&ids.length>0&&ids.every(known);});
 const missing=new Map<string,{figure:string;sourceIds:string[]}>();let checked=0;
 for(const sentence of [...scope.sentences(value.argument),...points.flatMap(point=>scope.sentences(point.text))]){
  const ids=cited(sentence).filter(known);if(!ids.length)continue;
  for(const figure of figuresIn(sentence.replace(/\s*\[[^\]]{1,220}\]/g,''))){checked++;
   if(!ids.some(id=>statesFigure(figure,scope.textOf(id)!)))missing.set(`${figure} ${ids.join()}`,{figure,sourceIds:ids});}
 }
 return {...(value.startingRate?{startingRate:value.startingRate}:{}),points,...((value.points?.length||0)>points.length?{leftOut:value.points!.length-points.length}:{}),...(value.wouldChange?{wouldChange:value.wouldChange.replace(/\s*\[[^\]]{1,220}\]/g,'')}:{}),figures:{checked,missing:[...missing.values()].slice(0,12)}};
}
