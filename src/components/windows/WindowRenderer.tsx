import {readDeskTraceLaunch,deskTraceLaunchKeys} from '../../shared/deskTraceLaunch';
import {parseNodeConstructLaunch} from '../../shared/nodeConstructLocator';
import {parseNeuralTabLaunch} from '../../shared/neuralTabLaunch';
import {parseBuildPicture} from '../../shared/lensLaunch';
import {parseLayerEditLaunch} from '../../shared/mapLayerEditLaunch';
import {sessionLaunchProps} from '../../platform/navigation/sessionLaunch';
import {useAppStore} from '../../store/useAppStore';
import {externalAppsPlace} from '../../features/external-apps/runtime/hub';
import {readInvestigationMarketContext} from '../../shared/investigationContext';
import React, { Suspense } from 'react';
import { lazy } from '../../platform/lazyView';
import WindowAppErrorBoundary from '../errors/WindowAppErrorBoundary';
import { getRouteModuleLoader } from '../../platform/navigation/routePreloader';
import { getSharedRouteComponent } from '../../platform/sharedRouteComponent';
import { GlobalFeedTransferSlot } from '../../platform/GlobalFeedTransfer';
import { WindowWorkHost } from '../../platform/sessions/runningWork';
import { loadReaderModule } from '../../features/article-reader/runtime/readerModule';
import ReaderOpeningShell from '../../features/article-reader/ui/ReaderOpeningShell';
// The Article Reader in its own OS window; in the app its window is drawn by GlobalModals.
const ReaderWindow = lazy(loadReaderModule, 0);
const CheckedDesk=lazy(()=>import('../../features/neural-map/ui/NeuralScopedTrace'));
const CheckedMap=lazy(()=>import('../../features/neural-map/ui/WorldMapArrival'));
const EvidenceNavigation=lazy(()=>import('../../features/investigations/ui/EvidenceNavigation'));

function WindowRenderer({ windowId, type, data }: { windowId: string; type: string; data?: any }) {
  const [attempt, setAttempt] = React.useState(0);
  const deskTrace=React.useMemo(()=>type==='neural-map'?readDeskTraceLaunch(data):{kind:'none' as const},[type,data]);
  const leaveTrace=()=>{
    const store=useAppStore.getState(),current=store.windows.find(item=>item.id===windowId);
    if(!current||JSON.stringify(readDeskTraceLaunch(current.data))!==JSON.stringify(deskTrace))return;
    const next={...(current.data||{})};
    for(const key of deskTraceLaunchKeys)delete next[key];
    store.updateWindow(windowId,{title:'Neural Map',data:deskTrace.kind==='invalid'?{}:next});
  };
  // Resolve only the requested feature; do not seed unresolved lazy types for
  // every sidebar entry before intent preloading has a chance to finish.
  const routeId = type === 'timeline' ? 'global-feed' : type;
  const Module = React.useMemo(() => {
    const load = getRouteModuleLoader(routeId);
    return load ? getSharedRouteComponent(load, attempt > 0) : null;
  }, [routeId, attempt]);
  // Explicit host bindings remain auditable independently of the loader registry.
  const props = (() => {
    if(deskTrace.kind!=='none')return {};
    if(type==='world-map'&&data?.graphTicket!==undefined)return {graphTicket:data.graphTicket};
    if(type==='world-map'&&typeof data?.buildingTicket==='string')return {buildingTicket:data.buildingTicket};
    const sessionProps = sessionLaunchProps(type, data);
    if (Object.keys(sessionProps).length) return {...sessionProps, onSessionOpened: () => {
      const store = useAppStore.getState(), current = store.windows.find(item => item.id === windowId);
      if (!current?.data?.sessionLaunch || JSON.stringify(current.data.sessionLaunch) !== JSON.stringify(data?.sessionLaunch)) return;
      const {sessionLaunch: _opened, ...rest} = current.data;
      store.updateWindow(windowId, {data: rest});
    }};
    switch (type) {
      case 'neural-map': return { editorTicket:data?.editorTicket,...(typeof data?.inspectEdit==='string'&&data.inspectEdit.length<=40?{inspectEdit:data.inspectEdit}:{}),nodeConstruct:parseNodeConstructLaunch(data?.nodeConstruct) || undefined, ...(parseNeuralTabLaunch(data?.memoryTab)?{memoryTab:parseNeuralTabLaunch(data?.memoryTab)!}:{}), ...(parseLayerEditLaunch(data?.layerEdit)?{layerEdit:parseLayerEditLaunch(data?.layerEdit)!}:{}), ...(typeof data?.initialBuildRefinePrompt==='string'&&data.initialBuildRefinePrompt.length>0&&data.initialBuildRefinePrompt.length<=1200?{initialBuildRefinePrompt:data.initialBuildRefinePrompt}:{}), ...(parseBuildPicture(data?.buildPicture)?{buildPicture:parseBuildPicture(data?.buildPicture)!}:{}), ...(Array.isArray(data?.enrichmentRevisionIds)&&data.enrichmentRevisionIds.length<=60&&data.enrichmentRevisionIds.every((id:unknown)=>typeof id==='string'&&id.length>0&&id.length<=180)?{enrichmentRevisionIds:[...data.enrichmentRevisionIds]}:{}),...(Array.isArray(data?.initialObjectIds)&&data.initialObjectIds.length>0&&data.initialObjectIds.length<=60&&data.initialObjectIds.every((id:unknown)=>typeof id==='string'&&id.length>0&&id.length<=180)?{initialObjectIds:[...new Set(data.initialObjectIds)] as string[],initialEntityLabel:typeof data.initialEntityLabel==='string'?data.initialEntityLabel.slice(0,500):undefined,initialIncludeNeighbours:data.initialIncludeNeighbours===true}:{}), ...(Number.isFinite(data?.initialNodeLimit)?{initialNodeLimit:Math.max(1,Math.min(1200,Math.floor(data.initialNodeLimit)))}:{}), ...(typeof data?.initialEntityId==='string'&&data.initialEntityId.length<=180?{initialEntityId:data.initialEntityId,initialEntityLabel:typeof data.initialEntityLabel==='string'?data.initialEntityLabel.slice(0,500):undefined,initialIncludeNeighbours:data.initialIncludeNeighbours===true}:{}), tacticalLayout: data?.tacticalLayout === 'map' ? 'map' : 'full', ...(typeof data?.entityId === 'string' && data.entityId.length <= 256 ? { initialEntityId: data.entityId, initialEntityLabel: typeof data?.query === 'string' ? data.query.slice(0, 200) : undefined } : {}) };
      case 'world-map': return { initialFocus: data?.focus, initialMemoryLayer: data?.memoryLayer, initialMemorySelection: data?.memoryLayerSelection ?? data?.returnTo?.canonicalSelection, initialTable: data?.table, initialScene: data?.scene,
        initialSituation: data?.situationStart, situationRequest: data?.situationFeed ? (data.situationRequest ?? true) : undefined };
      case 'dossier': case 'report-studio': return {launchData:data,windowId};
      case 'intel-search': case 'notepad': case 'files': return { launchData: data };
      case 'database': return { launchData:data,windowId };
      case 'predictions': case 'alerts': return { launchData: data };
      case 'flash-wire': return { windowId, modalView: true, place: externalAppsPlace(data), agentDraft: typeof data?.agentDraft?.text === 'string' && Number.isFinite(data.agentDraft.sequence) ? { text: data.agentDraft.text.slice(0, 16_000), sequence: data.agentDraft.sequence } : undefined };
      case 'timeline': return { initialView: 'timeline',selectedEvidence:data?.evidenceNavigation?.context };
      case 'analytics':return {analyticsOutput:data?.analyticsOutput,analyticsWorkflow:data?.analyticsWorkflow,artifactContext:data?.artifactContext,sourceId:data?.sourceId,unitId:data?.unitId,quote:data?.quote,expectedSourceRevision:data?.expectedSourceRevision,datasetId:data?.datasetId,datasetOpen:data?.datasetOpen,datasetTab:data?.datasetTab,datasetTemplate:data?.datasetTemplate};
      case 'alco':return {marketContext:readInvestigationMarketContext(data?.investigationContext)};
      case 'dashboard': case 'global-feed': case 'sports': case 'tools': case 'recycle-bin':
      case 'lens': case 'biometric': return { launchData: data };
      case 'add-entity': return { launchData:data,windowId };
      case 'echo': case 'terminal': return {};
      default: return {};
    }
  })();
  const content=<WindowAppErrorBoundary appId={type} windowId={windowId} onRetry={() => setAttempt(value => value + 1)}>
    {type === 'reader' ? <Suspense fallback={<ReaderOpeningShell windowId={windowId} />}><ReaderWindow windowId={windowId} /></Suspense>
      : type === 'global-feed' ? <GlobalFeedTransferSlot kind="window" windowId={windowId} data={data} />
      : <Suspense fallback={<div className="h-full w-full" aria-hidden="true" />}>
        {deskTrace.kind!=='none'?<CheckedDesk destination={deskTrace} windowId={windowId}
          returnWindowId={typeof data?.returnTo?.windowId==='string'&&data.returnTo.windowId.length<=100?data.returnTo.windowId:undefined}
          onLeave={leaveTrace}/>:type==='neural-map'&&data?.graphTicket!==undefined?<CheckedMap key={String(data.graphTicket)} ticket={data.graphTicket}/>:Module ? <Module {...props} /> : <div className="p-6 text-(--ge-ink-3)">This feature did not open. Close the window and open it again.</div>}
      </Suspense>}
  </WindowAppErrorBoundary>;
  return <WindowWorkHost type={type} windowId={windowId}>{deskTrace.kind==='none'&&data?.evidenceNavigation?<><Suspense fallback={null}><EvidenceNavigation raw={data.evidenceNavigation} windowId={windowId}/></Suspense><div className="min-h-0 min-w-0 flex-1 relative flex flex-col">{content}</div></>:content}</WindowWorkHost>;
}
export default React.memo(WindowRenderer);
