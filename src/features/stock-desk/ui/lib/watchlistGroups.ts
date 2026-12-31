export const WATCHLIST_GROUPS_KEY='stock_watchlist_groups_v1';
export type WatchlistGroup={name:string;symbols:string[]};
export function normalizeWatchlistGroups(value:unknown):WatchlistGroup[]{
  if(!Array.isArray(value))return [];
  const seen=new Set<string>();
  return value.slice(0,24).flatMap(item=>{
    if(!item||typeof item.name!=='string'||!Array.isArray(item.symbols))return [];
    const name=item.name.trim().slice(0,40),key=name.toLowerCase();if(!name||seen.has(key))return [];seen.add(key);
    return [{name,symbols:[...new Set<string>(item.symbols.filter((symbol:unknown):symbol is string=>typeof symbol==='string').map((symbol:string)=>symbol.trim().toUpperCase()).filter((symbol:string)=>/^[A-Z0-9.\-^=]{1,24}$/.test(symbol)))].slice(0,80)}];
  });
}
export function readWatchlistGroups():WatchlistGroup[]{try{const raw=localStorage.getItem(WATCHLIST_GROUPS_KEY);return raw?normalizeWatchlistGroups(JSON.parse(raw)):[{name:'Tech',symbols:['AAPL','MSFT','NVDA']},{name:'EVs',symbols:['TSLA']}];}catch{return [];}}
