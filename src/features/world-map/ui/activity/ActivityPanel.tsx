import { useCallback, useState } from 'react';
import { ChevronDown, RefreshCw, X } from 'lucide-react';
import { isNoticeLayer } from '../../contracts/restrictions';
import NoticeDetail from './NoticeDetail';
import { useNotices } from './useNoticeLayers';
import { useActivity, type Topic } from './useActivity';
import { Notes, type Actions } from './ActivityCommon';
import { RegionCoverage } from './RegionCoverage';
import { ObservedTraffic } from './ObservedTraffic';
import { EuropeanPorts, OilRoutes, SingaporePort } from './MaritimeActivity';
import './activityPanel.css';

const tabs = [
  ['coverage','Regions','Regional coverage'],
  ['baltic','Ships','Vessels in Finnish coastal coverage'],
  ['air','Air','Military aircraft reports'],
  ['europe','Ports','Reported vessel arrivals'],
  ['passages','Oil routes','Historical oil transit estimates'],
  ['airRestrictions','Airspace','Flight restrictions and advisories'],
  ['seaRestrictions','Sea notices','Maritime restrictions, blockades and warnings'],
] as const;
type Props = Actions & { onClose():void; replay:boolean; compact: boolean };
export default function ActivityPanel({onClose, replay, compact, onGo, ...rest}:Props) {
  const [folded, fold]=useState(false);
  const actions = {...rest, onGo:useCallback<Actions['onGo']>((camera) => {
    onGo(camera);
    if (compact) fold(true);
  }, [compact,onGo])};
  const [topic, set] = useState<Topic>('coverage');
  const map = useNotices();
  const restricted = isNoticeLayer(topic);
  const selection = restricted ? map?.[topic] : undefined;
  const { page, refresh } = useActivity(topic,!restricted);
  const record = page.observation, data = record?.snapshot;
  const selected = topic === 'singapore' ? 'europe' : topic;
  const retry = topic === 'coverage' ? 'Recheck coverage in Unified Memory' : topic === 'passages' ? 'Check the saved EIA edition' : 'Refresh from source';
  return <section className="world-map-glass map-activity-panel" aria-label="World activity"
    onKeyDown={event=>{ if (event.key==='Escape') {event.stopPropagation();onClose();} }}>
    {compact && folded && <button type="button" className="ma-return" onClick={()=>fold(false)}>Back to {tabs.find(tab=>tab[0]===selected)?.[1]} <ChevronDown size={16}/></button>}
    <div className="ma-scroll" hidden={compact && folded}>
      <header className="map-panel-heading">
        <div className="map-panel-title"><h3>World activity</h3></div>
        <div className="map-panel-header-actions">
          {!restricted && <button aria-label={retry} title={retry} disabled={page.pending} onClick={refresh}><RefreshCw size={15}/></button>}
          <button aria-label="Close world activity" title="Close" onClick={onClose}><X size={16}/></button>
        </div>
      </header>
      <nav className="ge-tabs ma-tabs" aria-label="Activity sources">
        {tabs.map(([key, name, title]) => <button className="ge-tab" key={key} aria-pressed={selected===key}
          title={title} onClick={() => {
            if (selected!==key) set(key);
            if (isNoticeLayer(key) && map?.live && !map[key].enabled) map.toggle(key);
          }}>{name}</button>)}
      </nav>
      {restricted && selection ? <NoticeDetail key={topic} id={topic} controls/> : <>
      {selected==='europe' && <div className="ma-ports" role="group" aria-label="Port reporting area">
        <button aria-pressed={topic==='europe'} onClick={()=>set('europe')}>Europe</button>
        <button aria-pressed={topic==='singapore'} onClick={()=>set('singapore')}>Singapore</button>
      </div>}
      {page.pending && <div className="ma-info" role="status">{record?'Checking the source…':'Checking Unified Memory…'}</div>}
      {page.error && <div className="ma-info" role="status">{page.error} <button onClick={refresh}>Try again</button></div>}
      {record?.note && !page.error && <div className="ma-info">{record.note}</div>}
      {page.coverage && <RegionCoverage actions={actions} coverage={page.coverage}/>}
      {record && data && <>
        {(data.kind === 'air' || data.kind === 'baltic') && <ObservedTraffic key={record.objectId} record={record} replay={replay} actions={actions}/>}
        {data.kind === 'europe' && <EuropeanPorts data={data.data} actions={actions}/>}
        {data.kind === 'singapore' && <SingaporePort data={data.data} actions={actions}/>}
        {data.kind === 'passages' && <OilRoutes routes={data.data} actions={actions}/>}
        <Notes record={record}/>
      </>}
      {!page.pending && !page.error && !page.coverage && !record &&
        <div className="ma-empty">No saved sample is available. <button onClick={refresh}>{retry}</button></div>}
      </>}
    </div>
  </section>;
}
