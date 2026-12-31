import type {ToolResult} from './investigate';
import type {ShadowExtra} from '../runtime/shadowClock';

export type FindingGraphic =
 | {type:'shadow';date:string;offset:number;heights:number[];peak:number;minute:number}
 | {type:'aircraft';retrievedAt:string}
 | {type:'coordinate'};

/** Bind a position to this finding only, never to the owner, aircraft identity
 * or a supposed event. A shadow study uses the operator's input coordinates. */
export function findingPoint(result:ToolResult){
 const extra=result.extra as {position?:unknown;input?:unknown}|null;
 const place=result.tool==='shadow'?extra?.input:result.tool==='aircraft'?extra?.position:null;
 if(!place||typeof place!=='object')return;
 const {lat,lng}=place as Record<string,unknown>;
 if(typeof lat==='number'&&typeof lng==='number'&&Math.abs(lat)<=90&&Math.abs(lng)<=180)
  return {lat,lng,locationBasis:result.tool==='shadow'?'calculation-input':'reported-position'};
}

export function findingFocus(result:ToolResult){
 const point=findingPoint(result);
 if(!point)return;
 const focus={lat:point.lat,lng:point.lng,title:result.title};
 if(result.tool==='aircraft')return {...focus,graphic:{type:'aircraft',retrievedAt:result.retrievedAt}};
 const {curve,input,noon}=result.extra as ShadowExtra;
 if(!Array.isArray(curve)||curve.length!==289||!noon)return focus;
 return {...focus,graphic:{type:'shadow',date:input.date,offset:input.offsetMinutes,
  heights:curve.filter((_,index)=>index%6===0).map(row=>row?.elevation),peak:noon.elevation,minute:noon.minute}};
}

/** Window arguments may be restored from an older client. No raw tool data,
 * source claims, credentials or executable actions are accepted. */
export function readFindingGraphic(focus:unknown):FindingGraphic|undefined{
 const data=(focus as {graphic?:FindingGraphic}|null)?.graphic;
 if(data?.type==='coordinate')return {type:'coordinate'};
 if(data?.type==='aircraft'&&typeof data.retrievedAt==='string'&&Number.isFinite(Date.parse(data.retrievedAt)))
  return {type:'aircraft',retrievedAt:new Date(data.retrievedAt).toISOString()};
 if(data?.type!=='shadow')return;
 const {date,offset,heights,peak,minute}=data;
 if(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&Number.isInteger(offset)&&Math.abs(offset)<=840&&
  Number.isInteger(minute)&&minute>=0&&minute<=1440&&Number.isFinite(peak)&&Math.abs(peak)<=90&&
  Array.isArray(heights)&&heights.length===49&&heights.every(v=>Number.isFinite(v)&&Math.abs(v)<=90))
  return {type:'shadow',date,offset,heights,peak,minute};
}
