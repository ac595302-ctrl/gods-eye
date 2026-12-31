import {projectCapturedMapPoint,type CapturedMapPosition} from './capturedMapViewport';

export type CapturedMapArea={left:number;top:number;width:number;height:number};
export type CapturedMapSelection={area:CapturedMapArea|null;from:number|null;through:number|null};
type SelectablePoint=CapturedMapPosition&{date?:string};

const WORLD_WIDTH=720;
export const capturedRecordTime=(date?:string)=>{const value=date&&/^\d{4}-\d{2}-\d{2}/.test(date)?Date.parse(date):NaN;return Number.isFinite(value)?value:null;};

/** The map repeats sideways, so an area over the date line still contains the points past it. */
export function pointInCapturedArea(point:CapturedMapPosition,area:CapturedMapArea){
 const {x,y}=projectCapturedMapPoint(point);
 if(y<area.top||y>area.top+area.height)return false;
 return [-WORLD_WIDTH,0,WORLD_WIDTH].some(offset=>x+offset>=area.left&&x+offset<=area.left+area.width);
}

/** Area and dates apply together. A record with no date can't be placed in a date range, so it
 * stays visible and is counted rather than silently kept or dropped. */
export function selectCapturedRecords<T extends SelectablePoint>(points:readonly T[],{area,from,through}:CapturedMapSelection){
 const selected=points.filter(point=>{
  if(area&&!pointInCapturedArea(point,area))return false;
  const time=capturedRecordTime(point.date);
  return time===null||((from===null||time>=from)&&(through===null||time<=through));
 });
 const undated=selected.filter(point=>capturedRecordTime(point.date)===null).length;
 return {selected,undated};
}

export function capturedSelectionLabel({count,undated,hasArea,hasDates}:{count:number;undated:number;hasArea:boolean;hasDates:boolean}){
 const scope=hasArea&&hasDates?'in this area and date range':hasArea?'in this area':hasDates?'in this date range':'in this view';
 const records=`${count} ${count===1?'record':'records'} ${scope}`;
 return (hasDates&&undated)?`${records}, ${undated} with no date`:records;
}
