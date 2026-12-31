import type {PredictionModel} from '../contracts/prediction';

/** A fixed, deterministic test model for browser tests on a private temporary profile. It
 * reads the evidence labels and outcomes from the prompt and answers in the contract's shape.
 * It never reaches a network; predictionRoutes enables it only for temporary data folders. */
export function createFixturePredictionModel():PredictionModel{
 const evidence=(prompt:string)=>[...new Set([...prompt.matchAll(/^\[(P\d+|wm_[^\]]+)\]/gm)].map(match=>match[1]))];
 const outcome=(prompt:string)=>prompt.match(/^- ([a-z0-9_-]+): /m)?.[1]||'yes';
 const subject=(prompt:string)=>prompt.match(/^Subject ID: (\S+)/m)?.[1]||'';
 const argument=(ids:string[])=>`The latest evidence points to this outcome [${ids[0]}].${ids[1]?` A second source agrees [${ids[1]}].`:''}`;
 return {id:'fixture:predictions',locality:'cloud',async call(step,prompt,signal){
  signal.throwIfAborted();
  await new Promise(resolve=>setTimeout(resolve,150));
  const ids=evidence(prompt);
  const outcomes=[...prompt.matchAll(/^- ([a-z0-9_-]+): /gm)].map(match=>match[1]);
  const probabilities=Object.fromEntries(outcomes.map((id,index)=>[id,index===0?0.7:Math.round(0.3/(outcomes.length-1)*1000)/1000]));
  if(step==='outlook')return JSON.stringify({outlook:[{development:'An official decision is announced',likelihood:'possible',by:'2026-12-15',why:'The reporting names a decision date [A1].',citations:['A1'],watch:'An official statement with the decision'}],caveat:'Two articles; no official documents.'});
  if(step==='facts')return JSON.stringify({headline:'',facts:[{text:'Two publishers report the same event.',citations:['A1','A2']}],differences:[]});
  if(step==='control')return JSON.stringify({probabilities:Object.fromEntries(outcomes.map(id=>[id,Math.round(1000/outcomes.length)/1000]))});
  if(step==='predict')return JSON.stringify({outcome:outcome(prompt),argument:argument(ids),citations:ids.slice(0,2),probabilities});
  if(step==='critic')return JSON.stringify({objections:[{kind:'other',text:'Say that the date can still move.'}]});
  if(step==='revise')return JSON.stringify({outcome:outcome(prompt),argument:`${argument(ids)} The date can still move [${ids[0]}].`,citations:ids.slice(0,2),probabilities,response:'Added that the date can move.'});
  return JSON.stringify({recommendations:subject(prompt)?[{action:'verify_claim',targetId:subject(prompt),rationale:'Confirm the scheduled date with an official statement.',citations:[ids[0]],expectedEffect:'A confirmed date before the horizon.',risk:'Low.',reversibility:'reversible',tripwires:['The date is moved.']}]:[],explanation:'One check before the horizon.'});
 }};
}
