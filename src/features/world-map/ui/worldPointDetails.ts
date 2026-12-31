import type {WorldDatasetPoint,WorldPointAnswer,WorldPointLayerId} from './worldDatasetLayers';

const AIRPORT_KIND:Record<string,string>={large_airport:'Large airport',medium_airport:'Medium airport',small_airport:'Small airfield',heliport:'Heliport',seaplane_base:'Seaplane base',balloonport:'Balloon port'};
const PRECISION:Record<string,string>={'1':'exact place','2':'within about 25 km','3':'a second-level division','4':'a first-level division','5':'a line or area','6':'the country only','7':'international waters or airspace'};
const fmt=(value:number|null)=>value===null?'not stated':value.toLocaleString(undefined,{maximumFractionDigits:1});

/** What a world dataset point's details say: plain facts from the publisher's row and its source line. */
export function worldPointDetails(layer:WorldPointLayerId,row:WorldDatasetPoint,answer:Pick<WorldPointAnswer,'attribution'|'licence'|'revision'>){
 const source=`${answer.attribution}; revision ${answer.revision}.`;
 if(layer==='airports'){
  const kind=AIRPORT_KIND[row.kind]||row.kind;
  return {summary:[kind,row.detail.codes,row.detail.municipality,row.detail.scheduled].filter(Boolean).join(' · ')+`. Position as OurAirports lists it. ${source}`,
   spots:[kind,...(row.detail.codes?row.detail.codes.split(' · '):[]),...(row.region?[row.region]:[])]};
 }
 if(layer==='power-plants'){
  return {summary:`${row.kind} plant · ${fmt(row.size)} MW${row.year?` · commissioned ${row.year}`:''}${row.detail.owner?` · ${row.detail.owner}`:''}${row.detail.otherFuels?` · also ${row.detail.otherFuels}`:''}. `
   +`Listed in 2021; it may have changed since. ${source}`,spots:[row.kind,`${fmt(row.size)} MW`,...(row.country?[row.country]:[])]};
 }
 const dates=row.detail.dateEnd&&row.detail.dateEnd!==row.detail.date?`${row.detail.date} to ${row.detail.dateEnd}`:row.detail.date;
 const range=row.detail.deathsLow||row.detail.deathsHigh?` (low ${row.detail.deathsLow||'?'}, high ${row.detail.deathsHigh||'?'})`:'';
 return {summary:`${row.kind[0].toUpperCase()+row.kind.slice(1)} violence · ${dates} · deaths ${fmt(row.size)} best estimate${range}${row.detail.where?` · ${row.detail.where}`:''}. `
  +`Position given to ${PRECISION[row.detail.precision]||'an unstated precision'}. ${source}`,spots:[`${row.kind} violence`,...(row.year?[String(row.year)]:[]),...(row.country?[row.country]:[])]};
}
