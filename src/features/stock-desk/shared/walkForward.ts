export type WalkForwardMode='rolling'|'expanding';
export type WalkForwardMeasure={returnPct:number;benchmarkPct:number;maxDrawdownPct:number};
export type WalkForwardFold<P>={
 trainStart:number;trainEnd:number;testStart:number;testEnd:number;
 chosen:P;
 trainReturnPct:number;
 testReturnPct:number;testBenchmarkPct:number;testMaxDrawdownPct:number;
};
export type WalkForwardReport<P>={
 mode:WalkForwardMode;trainBars:number;testBars:number;purgeBars:number;
 parameterSetsTried:number;
 folds:WalkForwardFold<P>[];
 /** Test windows compounded in order. Nothing here was used to choose parameters. */
 outOfSampleReturnPct:number;
 outOfSampleBenchmarkPct:number;
 foldsBeatingBenchmark:number;
 selection:string;
 failures:number;
};
const compound=(values:number[])=>(values.reduce((total,value)=>total*(1+value/100),1)-1)*100;

/**
 * Chooses parameters on each training window, then measures them on the unseen test window after it.
 * `measure` is given a window and must not read bars after its end. A descriptive check of how the
 * rule held up, never a claim about future returns.
 */
export function walkForward<P>({times,trainBars,testBars,purgeBars=0,mode='rolling',grid,measure,maxFolds=24}:{
 times:number[];trainBars:number;testBars:number;purgeBars?:number;mode?:WalkForwardMode;grid:P[];maxFolds?:number;
 measure(parameters:P,startTime:number,endTime:number):WalkForwardMeasure;
}):WalkForwardReport<P>{
 if(!grid.length)throw Error('Choose at least one parameter set.');
 if(![trainBars,testBars].every(n=>Number.isInteger(n)&&n>=5)||!Number.isInteger(purgeBars)||purgeBars<0)throw Error('Training and test windows need at least five bars.');
 if(times.length<trainBars+purgeBars+testBars)throw Error('Not enough history for one training and test window.');
 const folds:WalkForwardFold<P>[]=[];
 let failures=0;
 for(let testAt=trainBars+purgeBars;testAt+testBars<=times.length&&folds.length<maxFolds;testAt+=testBars){
  const trainEndAt=testAt-purgeBars-1,trainStartAt=mode==='rolling'?trainEndAt-trainBars+1:0;
  let best:{parameters:P;returnPct:number}|null=null;
  for(const parameters of grid){
   try{
    const {returnPct}=measure(parameters,times[trainStartAt],times[trainEndAt]);
    if(!best||returnPct>best.returnPct)best={parameters,returnPct};
   }catch{failures+=1;}
  }
  if(!best)continue;
  const testEndAt=testAt+testBars-1;
  try{
   const test=measure(best.parameters,times[testAt],times[testEndAt]);
   folds.push({trainStart:times[trainStartAt],trainEnd:times[trainEndAt],testStart:times[testAt],testEnd:times[testEndAt],chosen:best.parameters,trainReturnPct:best.returnPct,testReturnPct:test.returnPct,testBenchmarkPct:test.benchmarkPct,testMaxDrawdownPct:test.maxDrawdownPct});
  }catch{failures+=1;}
 }
 if(!folds.length)throw Error('No walk-forward window could be measured with this history.');
 return {
  mode,trainBars,testBars,purgeBars,parameterSetsTried:grid.length,folds,
  outOfSampleReturnPct:compound(folds.map(fold=>fold.testReturnPct)),
  outOfSampleBenchmarkPct:compound(folds.map(fold=>fold.testBenchmarkPct)),
  foldsBeatingBenchmark:folds.filter(fold=>fold.testReturnPct>fold.testBenchmarkPct).length,
  selection:'Highest return in the training window',
  failures,
 };
}
