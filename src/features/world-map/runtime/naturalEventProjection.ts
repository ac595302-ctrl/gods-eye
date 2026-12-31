import {centroidFromCoordinates,type NormalizedEonetEvent} from './geographic-data/eonet';
import {eventReports,eventReportIndex,type ReportedPosition} from './mapTimeline';
import {eonetModelCategory} from './categoryModels';

type NaturalEvent = NormalizedEonetEvent & {category:string};
type TrackCoordinate = {lat:number;lng:number;altitude:number};
export type NaturalEventProjection = NaturalEvent & {
  reportedAt?:number;
  magnitude?:ReportedPosition['magnitude'];
  positionApproximate:boolean;
  track:ReportedPosition[];
  trackPaths:TrackCoordinate[][];
};
export const naturalEventColor=(category:unknown)=>eonetModelCategory(category)==='storm'?'#9ecbe8':'#e4b984';

/** Draw the links between consecutive point reports only. The line stops at an area
 * report or the antimeridian rather than inventing a track through an area or
 * a crossing point. No actual motion between observations is known. */
function reportPaths(track:readonly ReportedPosition[]):TrackCoordinate[][]{
  const paths:TrackCoordinate[][]=[];
  let run:TrackCoordinate[]=[];
  const finish=()=>{if(run.length>1)paths.push(run);run=[];};
  for(const report of track){
    if(report.area){finish();continue;}
    if(run.length&&Math.abs(run[run.length-1].lng-report.lng)>180)finish();
    run.push({lat:report.lat,lng:report.lng,altitude:30});
  }
  finish();
  return paths;
}

/** One index per loaded source response. The selected report and its graphics
 * keep their identities across timeline ticks until the report actually changes.
 * No global cache and no second durable copy of the provider observations. */
export function createNaturalEventProjection(rows:readonly NaturalEvent[]){
  const indexed=rows.map(row=>({row,reports:eventReports(row.geometry||[],centroidFromCoordinates),
    selected:Number.NaN,value:null as NaturalEventProjection|null}));
  let previous:NaturalEventProjection[]=[];
  return(mapTime:Date|null):NaturalEventProjection[]=>{
    const until=mapTime?mapTime.getTime():Infinity;
    const next:NaturalEventProjection[]=[];
    for(const entry of indexed){
      const {row,reports}=entry,index=eventReportIndex(reports,until);
      // An undated geometry is shown on the live map only, never assigned a replay time.
      const selected=index>=0?index:!mapTime&&!reports.length?-2:-1;
      if(selected!==entry.selected){
        entry.selected=selected;
        const current=reports[index];
        if(selected===-1)entry.value=null;
        else if(current){
          const track=reports.slice(Math.max(0,index-119),index+1);
          entry.value={...row,lat:current.lat,lng:current.lng,reportedAt:current.at,magnitude:current.magnitude,
            positionApproximate:Boolean(current.area),track,trackPaths:reportPaths(track)};
        }else entry.value={...row,positionApproximate:row.geometryType!=='Point',track:[],trackPaths:[]};
      }
      if(entry.value)next.push(entry.value);
    }
    if(previous.length===next.length&&previous.every((value,index)=>value===next[index]))return previous;
    return previous=next;
  };
}

export function naturalEventMarkerInfo(event:NaturalEventProjection,live:boolean){
  const reported=event.reportedAt==null?'Position time unavailable':`Position reported ${new Date(event.reportedAt).toUTCString()}`;
  const magnitude=event.magnitude?`${event.magnitude.value}${event.magnitude.unit?' '+event.magnitude.unit:''}`:'';
  const storm=eonetModelCategory(event.categoryId||event.category)==='storm';
  return {name:event.title,lat:event.lat,lng:event.lng,url:event.url,
    summary:[event.categoryTitle,reported,magnitude,live&&event.status==='open'?'Open in NASA EONET':'',
      event.positionApproximate?'Approximate location of reported area':'',
      event.trackPaths?.length?'Lines connect reported positions only. Motion between reports is unknown.':'',
      storm?'Reported severe storm. Official watches and warnings have a separate source.':''].filter(Boolean).join(' · '),
    spots:['NASA EONET',storm?'Severe storm':'Natural event']};
}
