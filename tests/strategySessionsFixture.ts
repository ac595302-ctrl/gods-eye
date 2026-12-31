import {isTradingDay} from '../src/features/stock-desk/shared/marketCalendar';

// Synthetic packets only. Match the owner response shape without a provider.
export function strategyFixture(url:URL,skip=''){
  const symbol=url.searchParams.get('symbol')!, from=Number(url.searchParams.get('from')),to=Number(url.searchParams.get('to'));
  const t:number[]=[],o:number[]=[],h:number[]=[],l:number[]=[],c:number[]=[],v:number[]=[];
  const seed=[...symbol].reduce((sum,letter)=>sum+letter.charCodeAt(0),0)%7;
  for(let time=from+15*3600;time<to;time+=86400){
    const day=new Date(time*1000).toISOString().slice(0,10);
    if(day===skip||!isTradingDay(day))continue;
    const close=100+seed*5+time/86400000*(seed+1)+Math.sin(time/86400/(9+seed))*6;
    t.push(time);o.push(close-.4);c.push(close);h.push(close+1);l.push(close-1.4);v.push(1000);
  }
  return {s:'ok',t,o,h,l,c,v,symbol,providerSymbol:symbol,providerInterval:'1d',resolution:'D',currency:'USD',
    instrumentType:['SPY','QQQ'].includes(symbol)?'ETF':'EQUITY',exchangeTimezone:'America/New_York',
    requestedFrom:from,requestedTo:to,retrievedAt:new Date().toISOString(),
    source:'Yahoo Finance daily price history',adjustment:'Provider close · adjustment unconfirmed'};
}
