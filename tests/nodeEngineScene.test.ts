import assert from 'node:assert/strict';
import {measuredFormation,stackedFormation,validateNodeScene,type NodeScene} from '../src/components/nodeEngine/nodeScene';
import {valuationNodeScene} from '../src/features/stock-desk/shared/valuationNodeScene';
import {defaultAssumptions,simulateValuation,type ValuationFacts} from '../src/features/stock-desk/shared/valuationModel';

// One dot per item: three equal values stack in one column, a fourth sits apart.
const stacked=stackedFormation([1,1,1,9],{bins:4,width:4,height:3});
assert.equal(stacked.length,12);
assert.equal(stacked[0],stacked[3]);assert.equal(stacked[3],stacked[6]);
assert.ok(stacked[9]>stacked[0],'a higher value sits further along');
assert.deepEqual([stacked[1],stacked[4],stacked[7]],[-1.5,-.5,.5],'stacked one above another');

// Position is the measured value, scaled: lowest and highest reach the ends on each axis.
const measured=measuredFormation([[0,10,5],[10,20,5],[5,15,5]],2);
assert.deepEqual([...measured.slice(0,3)],[-1,-1,-1]);
assert.deepEqual([...measured.slice(3,6)],[1,1,-1]);
assert.deepEqual([...measured.slice(6,9)],[0,0,-1]);

// A scene that can't be traced isn't drawn.
const good:NodeScene={version:1,title:'t',space:'abstract',legend:'',source:'s',nodes:[{id:'a',label:'A',tone:0,ref:{kind:'record',id:'r'},details:[]}],formations:[{id:'f',label:'F',description:'',positions:new Float32Array(3),axes:[{label:'x'}]}]};
assert.deepEqual(validateNodeScene(good),[]);
assert.match(validateNodeScene({...good,source:' '})[0],/name its source/);
assert.match(validateNodeScene({...good,nodes:[{...good.nodes[0],ref:{kind:'record',id:''}}]})[0],/stands for/);
assert.match(validateNodeScene({...good,nodes:[good.nodes[0],good.nodes[0]]}).join(),/unique/);
assert.match(validateNodeScene({...good,formations:[{...good.formations[0],positions:new Float32Array(6)}]})[0],/every node/);
assert.match(validateNodeScene({...good,formations:[{...good.formations[0],positions:new Float32Array([NaN,0,0])}]})[0],/isn't a number/);
assert.match(validateNodeScene({...good,formations:[{...good.formations[0],axes:[]}]})[0],/position means/);

// The valuation's nodes are its futures: same count, each with the settings that made it.
const facts:ValuationFacts={symbol:'TEST',instrumentType:'EQUITY',currency:'USD',price:50,shares:100,beta:1,marketCap:5000,totalDebt:0,cash:0,riskFreePct:4,source:'fixture',retrievedAt:'2026-10-31T00:00:00Z',statements:[{fiscalYearEnd:'2024',revenue:1000,freeCashFlow:100,capex:-1},{fiscalYearEnd:'2025',revenue:1100,freeCashFlow:120,capex:-1}]};
const simulation=simulateValuation(facts,defaultAssumptions(facts),{keptPaths:1600})!;
const scene=valuationNodeScene({symbol:'TEST',paths:simulation.paths,price:50,source:'fixture',format:value=>value.toFixed(2)});
assert.deepEqual(validateNodeScene(scene),[]);
assert.equal(scene.nodes.length,simulation.runs,'every future is drawn when all are kept');
assert.equal(scene.nodes[0].details[0][1],simulation.paths[0].perShare.toFixed(2));
assert.ok(simulation.paths.every(path=>Number.isFinite(path.settings.discountPct)));
const values=simulation.paths.map(path=>path.perShare),top=values.indexOf(Math.max(...values)),bottom=values.indexOf(Math.min(...values));
assert.ok(scene.nodes[top].tone>0,'the highest future reads cool');
assert.ok(scene.nodes[bottom].tone<0,'the lowest future reads warm');
assert.match(scene.legend,/of 1600 are worth more than today's price/,'the count against today stays stated');
// Wider stacks place dots side by side before stacking.
const wide=stackedFormation([1,1,1,1],{bins:2,width:4,height:2,across:2});
assert.equal(wide[1],wide[4],'two share a row');assert.ok(wide[7]>wide[1],'the third starts the next row');
console.log('Node scenes are traceable, and the engine only places what a translator gives it.');
