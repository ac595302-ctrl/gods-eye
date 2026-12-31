/** What every exported file says about itself (backlog Part L): the construct, its source records and revisions, the
 * covered time range and how it was made. A timelapse is a derived artifact: never new evidence, never corroboration. */
export const TIMELAPSE_SCHEMA='gods-eye.timelapse/v1';
export const TIMELAPSE_NOTE='Derived rendering of a Node Engine construct. Not evidence; it does not corroborate its sources.';
export type TimelapseMethod='construction-arrival'|'construction-part-order'|'arrangements';
export const TIMELAPSE_METHODS:Record<TimelapseMethod,string>={
 'construction-arrival':'Parts appear in the order they arrived in the model stream. The time from the first part to the last is compressed to the clip, keeping their relative spacing; the wait before the first part is left out.',
 'construction-part-order':'Arrival times were not kept for this construct. Its parts appear in their authored order, evenly spaced.',
 arrangements:'The construct’s arrangements are shown in order, each held for an equal time. The clip’s seconds are not measured time.',
};
export type TimelapseSource={recordId:string;revision:number|null};
export type TimelapseProvenance={
 schema:typeof TIMELAPSE_SCHEMA;derived:true;note:string;
 method:TimelapseMethod;methodDetail:string;
 construct:{id:string;title:string;saved:boolean;recordId?:string;sourceId?:string;revision?:number|null;model?:string;nodes:number};
 sources:TimelapseSource[];
 /** Real time covered, where the content has one. Arrangements are views, not moments, so they have none. */
 timeRange:{start:string;end:string}|null;
 output:{format:'mp4'|'gif';codec:string;width:number;height:number;fps:number;frames:number;seconds:number};
 camera:{position:[number,number,number];target:[number,number,number];fov:number};
 createdAt:string;
};

export function timelapseProvenance(input:Omit<TimelapseProvenance,'schema'|'derived'|'note'|'methodDetail'>):TimelapseProvenance{
 return {schema:TIMELAPSE_SCHEMA,derived:true,note:TIMELAPSE_NOTE,methodDetail:TIMELAPSE_METHODS[input.method],...input};
}

export const timelapseFileName=(title:string,method:TimelapseMethod,format:'mp4'|'gif')=>
 `${title.replace(/[^\w\- ]+/g,'').trim().replace(/\s+/g,'-').slice(0,60)||'construct'}-${method==='arrangements'?'arrangements':'construction'}-timelapse.${format}`;
