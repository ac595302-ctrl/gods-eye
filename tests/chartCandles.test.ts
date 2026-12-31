import assert from 'node:assert/strict';
import { test } from 'node:test';
import {measurementIssue, normalizedCandles} from '../src/features/stock-desk/ui/lib/chartCandles';
import {chartWindow, chartPercent, priceLabels, type ChartState} from '../src/features/stock-desk/ui/lib/chartState';
import {indicatorReadings, planIndicators, type IndicatorReading} from '../src/features/stock-desk/ui/lib/chartIndicatorLayer';
import {chartSnapshot, withoutAnnotations} from '../src/features/stock-desk/ui/lib/chartSnapshot';
import {DEFAULT_SETUP} from '../src/features/stock-desk/ui/lib/chartSetup';
import {priceEvidence} from '../src/features/stock-desk/shared/priceComparison';

test('chart accepts only real finite OHLC, removes invalid bars and orders unique times',()=>{
  const rows=normalizedCandles({s:'ok',t:[3,1,2,2,4],o:[2,2,2,3,2],h:[4,4,4,4,1],l:[1,1,1,1,3],c:[3,3,3,3,2],v:[10,20,NaN,40,1]});
  assert.deepEqual(rows.map(row=>row.time),[1,2,3]);assert.equal(rows[1].open,3);assert.equal(rows[1].volume,40);
  assert.deepEqual(normalizedCandles({s:'no_data',t:[],o:[],h:[],l:[],c:[],v:[]}),[]);
  assert.deepEqual(normalizedCandles({s:'fallback',t:[1760000000],o:[100],h:[110],l:[90],c:[105],v:[1000]}),[],'legacy synthetic prices are not real observations despite valid OHLC');
});

test('chart windows use the named calendar range and distinguish short YTD from intraday',()=>{
 const seconds=(date:string)=>Date.parse(date)/1000;
 const now=Date.parse('2024-03-31T12:03:42Z');
 assert.equal(chartWindow('1M',undefined,now)?.from,seconds('2024-02-29T00:00Z'));
 assert.equal(chartWindow('1Y',undefined,Date.parse('2024-02-29T12:03:42Z'))?.from,seconds('2023-02-28T00:00Z'));
 assert.deepEqual(chartWindow('YTD',undefined,Date.parse('2026-01-02T12:00Z')),
   {from:seconds('2026-01-01'),to:seconds('2026-01-02T12:00Z'),resolution:'D'});
 assert.equal(chartWindow('6M',{start:'2026-01-01',end:'2026-01-02'})?.resolution,'5');
 assert.equal(chartWindow('6M',{start:'bad',end:'2026-01-02'}),null);
 assert.equal(chartWindow('6M',{start:'2026-01-01',end:'2026-01-01'}),null);
});

test('daily presets include the entire first date and manual windows never borrow a bar outside the pin',()=>{
 const now=Date.parse('2026-12-29T23:59:40Z');
 assert.deepEqual(chartWindow('6M',undefined,now),{
  from:Date.parse('2026-06-29T00:00Z')/1000,to:Date.parse('2026-12-29T23:59Z')/1000,resolution:'D',
 });
 assert.equal(chartWindow('1D',undefined,now)?.from,Date.parse('2026-12-28T23:59Z')/1000);
 const start='2026-04-30T08:31:45.978-04:00',end='2026-05-02T08:31:46.001-04:00';
 assert.deepEqual(chartWindow('5Y',{start,end}),{
  from:Date.parse('2026-04-30T12:31:46Z')/1000,to:Date.parse('2026-05-02T12:31:46Z')/1000,resolution:'5',
 });
 assert.equal(chartWindow('1D',{start,end:'2026-05-02T12:31:47Z'})?.resolution,'D');
 assert.equal(chartWindow('1Y',{start:end,end:start}),null);
});

const bar=(close:number,time=1,volume:number|null=10)=>({open:close,high:close,low:close,close,time,volume});
const evidence=priceEvidence('TEST',{source:'Synthetic',exchangeTimezone:'America/New_York',currency:'USD'},
 {received:2,invalid:0,duplicates:0,conflicts:0});

test('the scale follows observed OHLC, including sub-cent prices above one and small scientific values',()=>{
 const sub=priceLabels([{...bar(14),low:1.0001,open:1.0002}]);
 assert.equal(sub.formatter(1.0001),'1.0001');
 assert.equal(sub.formatter(1.0002),'1.0002');
 assert.equal(sub.minMove,.0001);
 const tiny=priceLabels([bar(1e-10),bar(1.0001e-10)]);
 assert.equal(tiny.base,1e14);
 assert.deepEqual([1e-10,1.0001e-10].map(tiny.formatter),['1e-10','1.0001e-10']);
 assert.equal(tiny.minMove,1e-14);
 assert.deepEqual(priceLabels([bar(100),bar(101)]).tickmarksFormatter([102,101,100]),['102.00','','100.00']);
 assert.equal(chartPercent(.00001234),'+0.0000123%');
 assert.equal(chartPercent(-.005),'-0.005%');
 assert.throws(()=>priceLabels([bar(1e-17)]),/supported scale/);
 assert.throws(()=>priceLabels([bar(Infinity)]),/unavailable/);
});

test('known omissions and overlapping dates withhold calculations, including missing New York sessions',()=>{
 const rows=(...days:number[])=>days.map(d=>bar(5,Date.UTC(2026,11,d,14,30)/1000));
 assert.equal(measurementIssue(rows(23,24,28),evidence,true,'ETF'),undefined,'no Christmas session');
 assert.match(measurementIssue(rows(22,24,28),evidence,true,'EQUITY')!,/Missing/);
 assert.match(measurementIssue(rows(22,22),evidence,true)!,/Repeated/);
 assert.equal(measurementIssue(rows(22,22),evidence,false),undefined);
 assert.match(measurementIssue(rows(22),{...evidence,conflicts:1},true)!,/Incomplete/);
 assert.match(measurementIssue(rows(22),{...evidence,rejected:1},false)!,/Incomplete/);
});

test('latest indicator and snapshot agree on unavailable, overflowing, incomplete or stale inputs',()=>{
 const options={...DEFAULT_SETUP,simple:[2],rsi:false};
 const paint=(colour:string)=>colour;
 const plan=planIndicators([bar(1e308),bar(1e308,2)],[],options,true,paint);
 assert.deepEqual(plan[0].lines,[]);
 assert.equal(indicatorReadings(plan)[0].value,null);
 const vwap={...options,simple:[],vwap:true};
 const readings=(input:ReturnType<typeof bar>[])=>indicatorReadings(planIndicators(input,[],vwap,false,paint,()=> 'same-day'));
 assert.equal(readings([bar(10),bar(20,2,null),bar(30,3)])[0].value,null);
 assert.equal(readings([bar(10),bar(20,2,0),bar(30,3)])[0].value,20);
 const bars=[bar(1.000000123),bar(1.000000124,2)];
 const state={rows:bars,evidence,daily:true,source:'Synthetic',from:1,to:2} as ChartState;
 const reading:IndicatorReading={id:'avg',name:'Average',colour:'blue',unit:'price',value:1.0000001235};
 const snapshot=(history:ChartState,item:IndicatorReading)=>chartSnapshot('TEST','pinned',history,[item],[],[],{peerKey:'',priorBars:0});
 const qualified=snapshot(state,reading);
 assert.equal(qualified.range,'pinned');
 assert.deepEqual(qualified.indicators,[{name:'Average',latest:1.0000001235}]);
 assert.equal(qualified.last.close,1.000000124);
 assert.equal(snapshot({...state,rows:[bars[0]]},reading).changePercent,null);
 for(const item of [{...reading,value:Infinity},{...reading,value:NaN},{...reading,note:'Signal missing'}]){
  assert.ok('missing' in snapshot(state,item).indicators[0]);
 }
 const partial=snapshot({...state,evidence:{...evidence,rejected:1}},reading);
 assert.ok('missing' in partial.indicators[0]);
 assert.equal(partial.changePercent,null);
 assert.equal('sourceRead' in withoutAnnotations(qualified),false);
 assert.equal('operatorDrawings' in withoutAnnotations(qualified),false);
});
