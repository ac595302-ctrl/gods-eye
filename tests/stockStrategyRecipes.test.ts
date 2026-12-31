import assert from 'node:assert/strict';
import {DEFAULT_PORTFOLIO,describePortfolio,diagnosePortfolio,portfolioGrid,STRATEGY_RECIPES,walkForwardPortfolio} from '../src/features/stock-desk/shared/strategyRecipes';
import {simulatePortfolio,warmupBars,type PortfolioRules} from '../src/features/stock-desk/shared/portfolioSimulation';
import type {DailyBar} from '../src/features/stock-desk/shared/strategySimulation';

const DAY=86400,START=Date.UTC(2022,0,3)/1000;
const series=(drift:number,wave:number):DailyBar[]=>Array.from({length:700},(_,i)=>{const close=100+i*drift+Math.sin(i/wave)*5;return {time:START+i*DAY,open:close,close,high:close,low:close};});
const data={A:series(.1,9),B:series(.05,13)};
const base={capital:10000,feeBps:5,slippageBps:5,startTime:START+320*DAY};

// Every portfolio recipe runs on real-shaped data and describes itself in words.
assert.equal(new Set(STRATEGY_RECIPES.map(recipe=>recipe.id)).size,STRATEGY_RECIPES.length);
for(const recipe of STRATEGY_RECIPES){
 assert.ok(recipe.idea.length>20&&recipe.weakness.length>10,recipe.id+' explains itself and its weakness');
 if(recipe.engine!=='portfolio')continue;
 const config={...DEFAULT_PORTFOLIO,...recipe.config},rules:PortfolioRules={...config,...base};
 const result=simulatePortfolio(data,rules);
 assert.ok(result.observations>300,recipe.id);
 assert.ok(result.curve.every(point=>point.equity>0),recipe.id);
 assert.ok(describePortfolio(config).length>5,recipe.id);
 assert.ok(warmupBars(rules)<=320,recipe.id+' fits the warm-up used here');
}

// The checks reuse the same bars and rules. Costs can only reduce the result.
const rules:PortfolioRules={...DEFAULT_PORTFOLIO,method:'equal',rebalance:'weekly',...base};
const result=simulatePortfolio(data,rules);
const report=diagnosePortfolio(data,rules,result);
assert.ok(report.costStress.returnPct<result.returnPct,'higher costs lower the return');
assert.equal(report.stressFeeBps,15);
assert.deepEqual(report.perAsset.map(item=>item.symbol),['A','B']);
assert.equal(report.earlier!.endTime<report.splitTime!,true,'the earlier half stops before the split');
assert.equal(report.recent!.startTime,report.splitTime);

// Walk-forward discloses the grid and reports unseen periods.
assert.equal(portfolioGrid({...DEFAULT_PORTFOLIO,method:'trend'}).length,3);
assert.equal(portfolioGrid({...DEFAULT_PORTFOLIO,method:'equal'}).length,1);
const check=walkForwardPortfolio(data,{...DEFAULT_PORTFOLIO,method:'trend',...base});
assert.equal(check.parameterSetsTried,3);
assert.ok(check.folds.length>=1);
for(const fold of check.folds)assert.ok(fold.testStart>fold.trainEnd,'tests come after training');
// The Codex tool accepts target weights, fills safe defaults and refuses unknown settings.
{
 const {strategyResearchRequest,MARKET_STRATEGY_TOOL}=await import('../src/features/stock-desk/server/history/strategyResearch');
 const parsed=strategyResearchRequest.parse({symbols:['SPY','QQQ'],from:'2026-01-05',to:'2026-06-01',rule:'hold',portfolio:{method:'inverse-vol'}});
 assert.deepEqual(parsed.portfolio,{method:'inverse-vol',rebalance:'monthly',lookback:63,topN:2,driftBandPct:0,targetVolPct:0,circuitBreakerPct:0,cooldownBars:21});
 assert.throws(()=>strategyResearchRequest.parse({symbols:['SPY'],from:'2026-01-05',to:'2026-06-01',rule:'hold',portfolio:{method:'inverse-vol',leverage:3}}));
 assert.throws(()=>strategyResearchRequest.parse({symbols:['SPY'],from:'2026-01-05',to:'2026-06-01',rule:'hold',portfolio:{method:'short-everything'}}));
 assert.equal(strategyResearchRequest.parse({symbols:['SPY'],from:'2026-01-05',to:'2026-06-01',rule:'hold'}).portfolio,undefined,'existing calls are unchanged');
 assert.ok((MARKET_STRATEGY_TOOL.inputSchema.properties as any).portfolio);
}
console.log('Strategy recipes run, describe themselves and reuse honest checks.');
