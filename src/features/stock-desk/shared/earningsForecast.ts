/** The EPS basis belongs to the estimate. A listing's currency is insufficient. */
export type ForecastRow = {
  symbol:string; source?:string; date?:string; isoDate?:string; estimated?:boolean; endIsoDate?:string;
  epsEst?:string; epsForecast?:number; epsCurrency?:string; fiscalQuarterEnding?:string; epsBasis?:string;
  isFallback?:boolean; forecastConflict?:boolean;
};
export const amount=(value?:string)=>{
 const text=String(value??'').trim().slice(0,65),loss=text.startsWith('(')&&text.endsWith(')');
 const clean=loss?text.slice(1,-1).trim():text;
 if(!clean||text.length>64||!/^(-?\$?|\$-)(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(clean)||(loss&&clean.includes('-')))return null;
 const number=Number(clean.replace(/[$,]/g,''));
 return Number.isFinite(number)?(loss?-number:number):null;
};
export const dollars=(value:number)=>{
 const text=String(Math.abs(value));
 const cents=text.includes('e')?text:text.includes('.')?text.padEnd(text.indexOf('.')+3,'0'):text+'.00';
 return (value<0?'-':'')+'$'+cents;
};

function figure(row:ForecastRow){
  if(row.isFallback||row.forecastConflict)return null;
  if(row.source==='Nasdaq earnings calendar')return amount(row.epsEst);
  return typeof row.epsForecast==='number'&&Number.isFinite(row.epsForecast)?row.epsForecast:null;
}

export function usdForecast(row:ForecastRow) {
  if(row.source!=='Nasdaq earnings calendar'&&row.source!=='Yahoo Finance'&&row.source!=='Yahoo Finance company calendar')return null;
  if(row.epsCurrency!==undefined ? row.epsCurrency!=='USD' :
      !(row.source==='Nasdaq earnings calendar'&&typeof row.epsEst==='string'&&row.epsEst.includes('$'))) return null;
  return figure(row);
}

export function forecastDisplay(row:ForecastRow){
  if(row.forecastConflict)return 'Conflicting estimates';
  const value=figure(row);
  if(value===null)return 'Not supplied';
  if(usdForecast(row)!==null)return dollars(value);
  return String(value)+' '+(row.epsCurrency&&/^[A-Z]{3}$/.test(row.epsCurrency)?row.epsCurrency:'· currency unavailable');
}

/** One date per listing. Keep coherent duplicates. A different exact value,
 * currency, accounting basis or quarter blocks the proposed threshold even
 * if the conflicting row would otherwise be dropped by a page limit. */
export function mergeEarnings<T extends ForecastRow>(rows:T[]):T[] {
  const bySession=new Map<string,{entry:T;values:Set<number>;units:Set<string>;quarters:Set<string>;bases:Set<string>;conflict:boolean}>();
  for(const row of rows){
    if(!row||row.isFallback||typeof row.symbol!=='string'||!row.symbol.trim())continue;
    const key=row.symbol.trim().toUpperCase()+'|'+(row.isoDate||row.date);
    let group=bySession.get(key);
    if(!group){
      group={entry:row,values:new Set(),units:new Set(),quarters:new Set(),bases:new Set(),conflict:false};
      bySession.set(key,group);
    }
    const score=(r:T)=>((r.estimated||r.endIsoDate)?0:4)+(usdForecast(r)!==null?2:0)+(r.source==='Nasdaq earnings calendar'?1:0);
    if(score(row)>score(group.entry))group.entry=row;
    if(row.forecastConflict)group.conflict=true;
    const value=figure(row);
    if(value===null||row.estimated||row.endIsoDate)continue;
    group.values.add(value);
    const unit=row.epsCurrency||(usdForecast(row)!==null?'USD':null);
    if(unit)group.units.add(unit);
    if(row.fiscalQuarterEnding&&row.fiscalQuarterEnding!=='TBD')group.quarters.add(String(row.fiscalQuarterEnding).trim().toUpperCase());
    if(row.epsBasis)group.bases.add(String(row.epsBasis).trim().toUpperCase());
  }
  return Array.from(bySession.values(),g=>
    g.conflict||g.values.size>1||g.units.size>1||g.quarters.size>1||g.bases.size>1
      ? {...g.entry,forecastConflict:true,epsEst:undefined,epsForecast:undefined}
      :g.entry);
}
