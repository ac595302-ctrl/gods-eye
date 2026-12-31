type Probability={source?:string;home?:number;away?:number;detail?:string};
/** Inference, provider samples and recorded outcomes are not interchangeable. */
export function sportsProbabilityPresentation(model:Probability){
  const labels:Record<string,string>={'record-model':'Record-derived estimate','market-odds':'Odds-derived estimate','score-final':'Recorded final outcome','live-win-probability':'Provider win-probability sample','espn-predictor':'Provider projection'};
  const available=!!labels[model.source||'']&&Number.isFinite(model.home)&&Number.isFinite(model.away)&&model.home!>=0&&model.home!<=100&&model.away!>=0&&model.away!<=100;
  return {available,label:available?labels[model.source!]: 'No win probability available',estimated:model.source==='record-model'||model.source==='market-odds',
    note:model.source==='record-model'?'Estimate from team records and an assumed home-field adjustment—not an observed probability or provider forecast.':model.source==='market-odds'?'Derived from reported odds; not a guarantee or a betting recommendation.':model.source==='score-final'?'Recorded outcome, not a pre-game forecast.':model.detail||'No qualified probability source was supplied.'};
}
export function sportsStartingStatus(value:unknown){return value===true?'Provider-reported starter':value===false?'Provider-reported non-starter':'Starting status not supplied';}
