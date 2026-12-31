import assert from 'node:assert/strict';
import {instrumentKey,instrumentLabel,measureWindow,priceComparability,timingBars,timingRows,timingWindows} from '../src/features/stock-desk/shared/catalystTiming';

const H=3600,t0=1_000_000*H,at=(hours:number)=>t0+hours*H;
const target={times:[0,1,2,3,4,5].map(at),closes:[100,102,104,103,110,121],barSeconds:H};
const near=(actual:number|null|undefined,expected:number)=>assert.ok(actual!=null&&Math.abs(actual-expected)<1e-9,`${actual} vs ${expected}`);

// Published 2.5 h in: only bars 0 and 1 had closed, so the base is 102, then 104 next and 121 last.
const windows=timingWindows(at(2.5));
assert.deepEqual(windows.map(item=>item.id),['first-close','to-latest'],'no entered event means no event window');
near(measureWindow(target,windows[0])?.pct,(104/102-1)*100);
near(measureWindow(target,windows[1])?.pct,(121/102-1)*100);
assert.equal(measureWindow(target,windows[0])?.fromTime,at(2),'measured from the time that bar closed');

// Nothing after publication can change the starting price.
const later={...target,closes:[100,102,999,999,999,999]};
assert.equal(measureWindow(later,windows[0])?.fromClose,102,'no look-ahead');

// A bar closing exactly at the time counts as closed.
assert.equal(measureWindow(target,timingWindows(at(1))[0])?.fromClose,100);

// The event's position decides which window appears. Bar 0 closes at +1 h, bar 1 at +2 h.
const earlier=timingWindows(at(2.5),at(1));
assert.equal(earlier[0].id,'event-to-publication');
near(measureWindow(target,earlier[0])?.pct,2,);
const ahead=timingWindows(at(1),at(4));
assert.equal(ahead[0].id,'publication-to-event');
near(measureWindow(target,ahead[0])?.pct,(103/100-1)*100);
assert.equal(timingWindows(at(1),at(1)).length,2,'an event at the publication time adds no window');

// Missing history stays missing.
assert.equal(measureWindow(target,timingWindows(at(0.5))[0]),null,'no bar had closed yet');
assert.equal(measureWindow(target,timingWindows(at(99))[0]),null,'no close after the report');
assert.equal(measureWindow(target,{id:'event-to-publication',label:'',from:at(2),to:at(2.2)}),null,'no close between the two times');

// Currency and listing decide whether two instruments can be compared.
const us={symbol:'SHEL',exchange:'NYSE',currency:'USD'},london={symbol:'SHEL',exchange:'LSE',currency:'GBP'},spy={symbol:'SPY',exchange:'NYSEARCA',currency:'USD'};
assert.notEqual(instrumentKey(us),instrumentKey(london),'one ticker on two exchanges is two instruments');
assert.equal(instrumentKey({symbol:' shel ',exchange:'nyse'}),instrumentKey(us));
assert.equal(instrumentLabel({symbol:'SHEL'}),'SHEL · exchange unknown');
assert.deepEqual(priceComparability(us,spy),{comparable:true});
const mixed=priceComparability(us,london);
assert.equal(mixed.comparable,false);
assert.match(mixed.comparable?'':mixed.reason,/USD.*GBP.*No conversion/);
assert.equal(priceComparability(us,us).comparable,false,'same instrument');
assert.equal(priceComparability(us,{...london,currency:'USD'}).comparable,true,'same ticker elsewhere in one currency');
assert.equal(priceComparability({symbol:'A'},spy).comparable,false,'an unknown currency is never assumed');
assert.equal(priceComparability(us,{symbol:'B'}).comparable,false);
const partial=priceComparability(us,{symbol:'B',currency:'USD'});
assert.match(partial.comparable?partial.note??'':'',/exchange is unknown/);

// The difference is in percentage points, only over the same time.
const benchmark={times:target.times,closes:[50,50,51,52,52,51],barSeconds:H};
const rows=timingRows({target,benchmark,windows,comparable:true});
near(rows[0].benchmark?.pct,2);
near(rows[0].relativePoints,(104/102-1)*100-2);
assert.equal(timingRows({target,benchmark,windows,comparable:false})[0].benchmark,null,'not comparable, not measured');
assert.equal(timingRows({target,benchmark,windows,comparable:false})[0].relativePoints,null);
assert.equal(timingRows({target,benchmark:null,windows,comparable:true})[0].relativePoints,null);
const elsewhere={...benchmark,times:benchmark.times.map(time=>time-30*H)};
const shifted=timingRows({target,benchmark:elsewhere,windows,comparable:true})[1];
assert.equal(shifted.calendarsDiffer,false,'a window that starts after the benchmark ends has no measure');
const offset=timingRows({target,benchmark:{...benchmark,times:[-5,-4,-3,-2,-1,5].map(at)},windows,comparable:true})[1];
assert.equal(offset.calendarsDiffer,true,'the benchmark\'s last close before the report is hours older');
assert.equal(offset.relativePoints,null);

// Bars are cleaned and ordered before use.
assert.deepEqual(timingBars({t:[3,1,2],c:[30,10,NaN]},H),{times:[1,3],closes:[10,30],barSeconds:H});
assert.deepEqual(timingBars({},H).times,[]);
console.log('Report timing never looks ahead, and only compares prices in one currency.');
