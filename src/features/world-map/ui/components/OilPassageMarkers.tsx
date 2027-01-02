import { memo, useEffect, useMemo } from 'react';
import { Marker3D } from '@vis.gl/react-google-maps';
import type { MapActivityReceipt } from '../../contracts/worldActivity';
import type { LayerInsight } from '../../runtime/layerInsights';
import { useActivity } from '../activity/useActivity';
import { publishLayerInsights } from '../layerInsightStore';
import type { MapLayerHealth } from '../layerRegistry';
import { LayerMiniature } from './layerMiniatures';
import MapLayerGlyph from './MapLayerGlyph';

const amber = '#ffcd79';
const id = 'oilPassages';
const period = 'Jan–Jun 2025';
export function passageProjection(record?: MapActivityReceipt | null) {
  if (record?.snapshot.kind !== 'passages') return;
  const rows = [...record.snapshot.data].sort((a,b)=>b.flows[5]-a.flows[5]);
  const items = rows.map(route=>{
    const detail = route.flows[5].toFixed(1) + ' million barrels/day · ' + period;
    const info = {
      name:route.name, lat:route.lat, lng:route.lng, sourceUrl:record.source, objectId:record.objectId,
      summary:[detail, route.note, record.credit, record.method].filter(Boolean).join(' · '),
    };
    return {id:route.name,title:route.name,detail,info};
  });
  const insight: LayerInsight = {
    figures:[{label:'Oil routes',value:String(rows.length)},{label:'Period',value:period}],
    bars:{title:'Historical oil transit',unit:'million barrels/day',rows:rows.map(row=>({label:row.name,value:row.flows[5],tone:amber}))},
    items,itemsTitle:'Explore the passages',note:record.coverage+' '+record.credit,
  };
  return {rows,items,insight};
}

// Activity and the overlay use the same versioned record. A revoked or expired
// receipt removes its markers and detail rows together. No ship positions inferred.
export const OilPassageMarkers = memo(function OilPassageMarkers({detail,onHealth,onSelect}:{
  detail:boolean;onHealth?:(key:string, health:MapLayerHealth)=>void;onSelect:(info: Record<string, unknown>)=>void;
}) {
  const {page} = useActivity('passages');
  const data = useMemo(()=>passageProjection(page.observation),[page.observation]);
  useEffect(()=>{
    onHealth?.(id, data ? {state:'ready',count:data.rows.length,message:'Historical · '+period} :
      page.pending ? {state:'loading'} : {state:'error',message:page.error||'Oil route edition unavailable.'});
  },[data,page.pending,page.error,onHealth]);
  useEffect(()=>{
    if (!data) return;
    publishLayerInsights({[id]:{kind:'built',insight:data.insight}});
    return ()=>publishLayerInsights({[id]:null});
  },[data]);
  return <>{data?.items.map(({title,info,detail:reading},i)=>{
    const label = title+' · '+reading;
    return <Marker3D key={title} position={{lat:info.lat,lng:info.lng,altitude:5}} label={label} onClick={()=>onSelect(info)}>
      {detail ? <svg width="124" height="51" viewBox="0 0 124 51" role="img" aria-label={label} data-map-symbol="oil">
        <title>{label}</title>
        <path d="M12 1H112Q123 1 123 12V31Q123 42 112 42H68L62 50L56 42H12Q1 42 1 31V12Q1 1 12 1" fill="#071627" fillOpacity=".96" stroke="#b29461"/>
        <g transform="translate(5 6) scale(.48)"><LayerMiniature kind="oil" color={amber}/></g>
        <g fontFamily="system-ui,sans-serif" fontWeight="600">
          <text x="40" y="19" fontSize="14" fill={amber}>{data.rows[i].flows[5].toFixed(1)}<tspan fontSize="10" fill="#edf5fc"> M b/d</tspan></text>
          <text x="40" y="33" fontSize="10" fill="#c2d6e8">{period}</text>
        </g>
      </svg> : <MapLayerGlyph kind="oil" color={amber} label={label}/>}
    </Marker3D>;
  })}</>;
});
