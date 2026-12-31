import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {queueGeoLayerWorldMemory} from '../runtime/geoLayerMemory';
import {
  activeStormAlerts,mappedStormAlerts,nextStormAlertChange,
  NWS_STORM_ALERT_COVERAGE,NWS_STORM_ALERT_MAX_AGE_MS,NWS_STORM_ALERT_PATH,NWS_STORM_ALERT_REFRESH_MS,
  type StormAlertSnapshot,
} from '../runtime/stormAlerts';
import {fetchLayerJson,MapLayerRequestError} from './layerAdapters';
import type {MapLayerHealth} from './layerRegistry';
import {useMapLayerRequest} from './useMapLayerRequest';

async function load(signal:AbortSignal):Promise<StormAlertSnapshot>{
  let fetchedAt=NaN,freshness:StormAlertSnapshot['freshness']='fresh',notice:string|undefined;
  // Load the CAP geometry parser only for an enabled layer, alongside its first response.
  const [{normalizeStormAlerts},payload]=await Promise.all([
    import('../runtime/normalizeStormAlerts'),
    fetchLayerJson(NWS_STORM_ALERT_PATH,signal,headers=>{
      fetchedAt=Date.parse(headers.get('X-Feed-Fetched-At')||'');
      const cache=headers.get('X-Feed-Cache');
      if(cache==='cached'||cache==='stale')freshness=cache;
      notice=headers.get('X-Feed-Notice')||undefined;
    }),
  ]);
  signal.throwIfAborted();
  if(!Number.isFinite(fetchedAt))throw new MapLayerRequestError('NWS receipt time was not supplied.');
  try{return normalizeStormAlerts(payload,fetchedAt,freshness,notice);}
  catch(error){throw new MapLayerRequestError(error instanceof Error?error.message:'Invalid NWS alert index.');}
}

const count=(snapshot:StormAlertSnapshot)=>activeStormAlerts(snapshot,Date.now()).length;
const receiptOf=(snapshot:StormAlertSnapshot)=>{
  const partial=snapshot.partial||snapshot.freshness==='stale';
  return {updatedAt:snapshot.fetchedAt,...(partial?{state:'partial' as const}:{}),
    message:[`US NWS · fetched ${new Date(snapshot.fetchedAt).toLocaleTimeString()}`,
      snapshot.partial?'Some source rows were invalid or paginated. Coverage incomplete.':'',
      snapshot.freshness==='stale'?'Cached source snapshot. Refresh failed.':'',
      snapshot.notice].filter(Boolean).join(' · ')};
};

const EMPTY_ALERTS:ReturnType<typeof activeStormAlerts>=[];

export function useStormAlerts(enabled:boolean,onHealth:((id:string,health:MapLayerHealth)=>void)|undefined,mapTime:Date|null){
  const lastHealth=useRef<MapLayerHealth|undefined>(undefined);
  const publishHealth=useCallback((id:string,health:MapLayerHealth)=>{lastHealth.current=health;onHealth?.(id,health);},[onHealth]);
  const snapshot=useMapLayerRequest({id:'stormAlerts',enabled,scope:'nws-cap-v1',refreshMs:NWS_STORM_ALERT_REFRESH_MS,retryBaseMs:NWS_STORM_ALERT_REFRESH_MS,
    load,count,onHealth:publishHealth,receiptOf,onData:(value,receipt,origin)=>{
      if(origin==='cache')return;
      // Every admitted source feature, including zone-only notices, retains its
      // original CAP fields, source ID, time, geography and validity in Memory.
      queueGeoLayerWorldMemory('nws-storm-alerts',{title:'US NWS · Storm watches and warnings',datasetId:'world-map-nws-storm-alerts',
        records:value.rows.map(row=>row.feature),idOf:feature=>String(feature.properties?.id||feature.id||''),
        tags:['world-map','weather','storm','watch','warning','geo-layer'],labels:['US National Weather Service','Storm alerts'],entities:[],
        metadata:{provider:'US National Weather Service',endpoint:value.endpoint,layer:'stormAlerts',coverage:NWS_STORM_ALERT_COVERAGE,
          capturedAt:new Date(value.fetchedAt).toISOString(),freshness:value.freshness,partial:value.partial||receipt.state==='partial'}});
    }});
  const [changedAt,setChangedAt]=useState(0);
  const active=useMemo(()=>enabled&&snapshot?activeStormAlerts(snapshot,Date.now()):EMPTY_ALERTS,[enabled,snapshot,changedAt]);
  const mapped=useMemo(()=>active.length?mappedStormAlerts(active):EMPTY_ALERTS,[active]);
  useEffect(()=>{
    if(!enabled||!snapshot)return;
    const now=Date.now(),next=nextStormAlertChange(snapshot,now);
    // An individual published expiry or the feed's age retires the live display.
    // The original evidence remains in Unified Memory. This is one timeout, no polling.
    const update=()=>{
      const at=Date.now(),expired=at-snapshot.fetchedAt>=NWS_STORM_ALERT_MAX_AGE_MS;
      setChangedAt(at);
      const receipt=receiptOf(snapshot),remaining=activeStormAlerts(snapshot,at).length;
      const prior=lastHealth.current;
      const unresolved=prior?.state==='error'||prior?.state==='partial'||prior?.state==='loading'||prior?.state==='credentials';
      publishHealth('stormAlerts',{state:expired?'error':unresolved&&prior?prior.state:receipt.state||(remaining?'ready':'empty'),count:remaining,
        updatedAt:receipt.updatedAt,message:expired?'NWS read expired. Awaiting updated official alert data.':unresolved&&prior?prior.message:receipt.message});
    };
    if(next===null){if(changedAt<snapshot.fetchedAt+NWS_STORM_ALERT_MAX_AGE_MS)update();return;}
    const timer=window.setTimeout(update,Math.max(1,next-now+5));
    return()=>window.clearTimeout(timer);
  },[enabled,snapshot,changedAt,publishHealth,active.length]);
  return {snapshot:enabled?snapshot:null,active,mapped,visible:mapTime?EMPTY_ALERTS:mapped};
}
