import assert from 'node:assert/strict';
import { markPortfolio, usableMark, executionPrice } from '../src/features/stock-desk/ui/lib/portfolioMarks';
import { nextPortfolioBatch } from '../src/features/stock-desk/ui/lib/portfolioCycle';
import { fillPending, paperBook, paperActivity, type PaperAccount, type PaperTrade } from '../src/features/stock-desk/shared/paperLedger';
import type { Quote } from '../src/features/stock-desk/ui/lib/api';

const now = Date.parse('2026-12-28T15:20:00Z');
const live = (symbol:string):Quote => ({symbol,currency:'USD', c:105,pc:100,d:5,dp:5, session:'regular',source:'Synthetic trade',
  marketTimestamp:now-2500,receivedAt:now-1000,sourceQuality:'live',stale:false});
const positions = [{symbol:'AMD',quantity:3},{symbol:'NVDA',quantity:2}];
const marks = markPortfolio(positions,{AMD:live('AMD')},undefined,now);
assert.equal(marks.total,null);
assert.equal(marks.dayChange,null);
assert.equal(marks.marked,315);
assert.deepEqual(marks.unpriced,['NVDA']);
assert.deepEqual(marks.rows.map(row=>row.weight),[null,null]);
for(const problem of [{symbol:'NVDA'},{symbol:undefined},{currency:'EUR'},{currency:undefined},{c:0},{sourceQuality:'stale'},
  {marketTimestamp:now+100},{receivedAt:now+1},{marketTimestamp:Math.floor(now/1000)}]) {
  assert.equal(usableMark('AMD',{...live('AMD'),...problem} as Quote,now),false,JSON.stringify(problem));
}
assert.equal(executionPrice('AMD',live('AMD'),now+31_000),undefined);
assert.equal(executionPrice('AMD',live('AMD'),now)?.marketTimestamp,now-2500);
const noBaseline=markPortfolio(positions,{AMD:live('AMD'),NVDA:{...live('NVDA'),d:undefined,pc:undefined}},undefined,now);
assert.equal(noBaseline.total,525);
assert.equal(noBaseline.dayChange,null);
const dollars=markPortfolio(positions,{AMD:live('AMD'),NVDA:live('NVDA')},undefined,now);
assert.equal(dollars.dayChange,25);
assert.equal(dollars.rows[0].weight,.6);
const filled=(id:string,side:'buy'|'sell',price:number,at:number):PaperTrade=>({
  id,placedAt:at,symbol:'AMD',side,quantity:2,fee:1,status:'filled',fill:{price,at,source:'Synthetic'},
});
const roundTrip:PaperAccount={startingCash:1000,createdAt:now-1e6,trades:[
  filled('a','buy',101,now-80_000),filled('b','sell',106,now-30_000),
]};
const closed = paperActivity(roundTrip,now);
assert.equal(markPortfolio([],{AMD:live('AMD')},closed,now).dayChange,10);
assert.equal(paperBook(roundTrip).realized,8);
assert.deepEqual(paperActivity(roundTrip,now+86_400_000).needed,[]);
assert.equal(markPortfolio([],{},closed,now).dayChange,null);
const coin = {...live('BTC-USD'),session:'continuous' as const};
const mixed = markPortfolio([...positions,{symbol:'BTC-USD',quantity:1}],
  {AMD:live('AMD'),NVDA:live('NVDA'),'BTC-USD':coin},undefined,now);
assert.equal(mixed.dayChange,null); assert.equal(mixed.mixed,true);

const symbol = (v:number) => String.fromCharCode(65+Math.floor(v/676),65+Math.floor(v/26)%26,65+v%26);
const visible=Array.from({length:400},(_,i)=>symbol(i));
const waiting=Array.from({length:2000},(_,i)=>symbol(400+i));
const checked=new Map<string,number>();
for(let i=0;i<250;i++){
  const t = now+i*15_000;
  const group=nextPortfolioBatch(visible,waiting,checked,t);
  assert.equal(group.length,32);
  for (const s of group) {
    assert.ok(!checked.has(s) || t-checked.get(s)!>=60_000);
    checked.set(s,t);
  }
}
assert.equal(checked.size,2400);
const ledger: PaperAccount={startingCash:10_000,createdAt:now-10000,trades:Array.from({length:2000},(_,i)=>({
  id:String(i),symbol:'AMD',side:'buy',quantity:1,fee:0,placedAt:now-i-3500,status:'pending'
}))};
const start=performance.now();
const next=fillPending(ledger,{AMD:executionPrice('AMD',live('AMD'),now)},now);
const elapsed=performance.now()-start;
assert.equal(next.trades.filter(t=>t.status==='filled').length,95);
assert.equal(next.trades[0].status,'cancelled');
assert.equal(next.trades.at(-1)!.status,'filled');
assert.equal(paperBook(next).cash,25);
assert.ok(ledger.trades.every(t=>t.status==='pending'));
console.log('Quote qualification, flat exits, fees, session rollover, bounded fair rotation, 2,000 fills checked in',elapsed.toFixed(1),'ms');
