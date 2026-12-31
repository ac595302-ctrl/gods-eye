import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { NoticeLayer } from '../../contracts/restrictions';
import type { MapLayerHealth } from '../layerRegistry';
import type { Focus } from './ActivityCommon';
import { useActivity } from './useActivity';
import { projectNotices, type NoticeScope } from './noticeMap';

type Health = (id:string,health:MapLayerHealth)=>void;

function useReading(id: NoticeLayer, enabled: boolean, live: boolean, watch: NoticeScope | undefined, update: Health) {
  const { page, refresh } = useActivity(id, enabled && live);
  const record = enabled && live ? page.observation : null;
  const [clock,tick] = useState(0);
  const view = useMemo(() => projectNotices(record,watch,Date.now()), [record,watch,clock]);
  useEffect(() => {
    if (!Number.isFinite(view.nextChange)) return;
    const timer=setTimeout(()=>tick(n=>n+1),Math.min(2147000000,Math.max(0,view.nextChange-Date.now())+5));
    return ()=>clearTimeout(timer);
  },[view.nextChange,clock]);
  useEffect(() => {
    if (!enabled) { update(id,{state:'idle'}); return; }
    if (!live) { update(id,{state:'idle',message:'Current notices paused'}); return; }
    if (!record) {
      update(id, page.pending ? {state:'loading'} : {state:'error', message:page.error || 'Source coverage unavailable'});
      return;
    }
    const count = view.local.length;
    update(id,{state:'partial',count,updatedAt:Date.parse(record.readAt),
      message:view.fresh ? count+' notices · '+view.mapped.size+' mapped · partial coverage' : 'Saved reading · outlines paused'});
  },[enabled,live,id,page.pending,page.error,record,view,update]);
  return useMemo(()=>({ id,enabled,record,refresh,view,pending:page.pending,error:page.error }),
    [id,enabled,record,refresh,view,page.pending,page.error]);
}

export function useNoticeLayers(active: Record<string,boolean>, live: boolean, watch: NoticeScope | undefined, update: Health) {
  const airRestrictions = useReading('airRestrictions',!!active.airRestrictions,live,watch,update);
  const seaRestrictions = useReading('seaRestrictions',!!active.seaRestrictions,live,watch,update);
  const lines = useMemo(()=>[...airRestrictions.view.lines,...seaRestrictions.view.lines],
    [airRestrictions.view,seaRestrictions.view]);
  return useMemo(()=>({airRestrictions,seaRestrictions,lines,scoped:!!watch,live}),
    [airRestrictions,seaRestrictions,lines,watch,live]);
}

export const NoticeContext = createContext<(ReturnType<typeof useNoticeLayers> & {
  toggle(id:string):void; locate(camera: Focus):void;
}) | null>(null);
export const useNotices = () => useContext(NoticeContext);
