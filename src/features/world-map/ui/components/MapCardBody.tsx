import {FindingGraphicView} from './FindingGraphicView';
import { publicMapArticle } from '../normalizeMapArticle';
import { Suspense } from 'react';
import { lazy } from '../../../../platform/lazyView';
import { Bookmark, Check, ExternalLink, Newspaper, Pin, Radar, RefreshCw, Target, Workflow } from 'lucide-react';
import { USE_IN_WORKFLOW, sendToWorkflow } from '../../../automation/runtime/flowEntry';
import { cn } from '../../../../lib/utils';
import type { NewsMapLayer } from '../../../../store/useNewsMapLayerStore';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { situationStart, type SituationStart } from '../../contracts/situationStart';
import { isOpenSkyObservation } from '../../contracts/aircraftObservation';
import { isSituationStory } from '../situation';
import { cameraCardFromSelection } from '../cameraCard';
import type { CameraLayerSwitch } from './CameraCard';
const WorldMapNewsDetail = lazy(() => import('./WorldMapNewsDetail'));
const CityModels = lazy(() => import('./CityModels'));
const CameraCard = lazy(() => import('./CameraCard'));
const UniversalHandoffMenu = lazy(() => import('../../../unified-memory/ui/UniversalHandoffMenu'));
const SatelliteDetails = lazy(() => import('./SatelliteDetails'));
const AircraftDetails = lazy(() => import('./AircraftDetails'));
const WorldPlaceAt = lazy(() => import('./WorldPlaceAt'));
const WorldPlaceCard = lazy(() => import('./WorldPlaceCard'));
const InfrastructureCard = lazy(() => import('./InfrastructureCard'));

/** Camera range (metres) that shows a place whole, by level. */
const PLACE_RANGE: Record<string, number> = { country: 4_500_000, region: 1_300_000, district: 140_000 };


function formatSignedCoordinate(value: unknown, positiveLabel: string, negativeLabel: string) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Not recorded';
  return `${Math.abs(value).toFixed(4)}° ${value < 0 ? negativeLabel : positiveLabel}`;
}

/** A place or event's own picture. Cameras have their own card (CameraCard.tsx). */
function DetailLocationMedia({ info }: { info: any }) {
  return info?.image ? <img src={info.image} alt={info.name} loading="lazy" decoding="async" fetchPriority="low" className="h-full w-full object-cover"/> : null;
}

/** What any card on the map can do. The map's own card and every pinned card share it. */
export type MapCardTools = {
  onStartSituation?(draft: SituationStart): void;
  cameraLayers: CameraLayerSwitch[]; toggleLayer(id: string): void; mapTime: Date | null;
  newsMapLayers: NewsMapLayer[]; onDeleteNewsLayer?(id: string): void; onPinNewsToLocation?(info: any): void; onFlyToLocation?(info: any): void;
  openNewsInSecureReader(info: any): void; readerLaunchState: { key: string; title: string } | null; readerKey(info: any): string;
};

/** One card's content and actions. */
export default function MapCardBody({ info, tools, pinned, onPin, onSelect, cluster = null, storiesShown = false, onStories }: {
  info: any; tools: MapCardTools; pinned: boolean; onPin?(): void; onSelect(info: any): void;
  cluster?: { id: string; place: string; members: NewsGeoPoint[] } | null; storiesShown?: boolean; onStories?(): void;
}) {
  const { cameraLayers, toggleLayer, mapTime, newsMapLayers, onDeleteNewsLayer, onPinNewsToLocation, onFlyToLocation, openNewsInSecureReader, readerLaunchState } = tools;
  const camera = cameraCardFromSelection(info), key = tools.readerKey(info);
  const restrictedAircraft = isOpenSkyObservation(info);
  const story: NewsGeoPoint | undefined = info.newsGeoPoint;
  const draft = story && isSituationStory(story) ? situationStart('story', {
    lat: story.lat, lng: story.lng, label: story.locationName,
  }, { ...story, id: story.canonicalArticleId || story.id })
    : !story && !camera && (info.placeAt || info.searchedPlace || info.placeObjectId)
      ? situationStart(info.placeAt || info.searchedPlace ? 'search' : 'place', {
        lat: info.lat, lng: info.lng, label: info.name, range: info.range || PLACE_RANGE[info.placeLevel],
      }) : null;
  const isReaderLaunchBlocked = Boolean(readerLaunchState), isDetailReaderOpening = Boolean(readerLaunchState && key && readerLaunchState.key === key);
  // Saved or not is read from the saved layers themselves, so the button always says what is true.
  const savedLayer = camera ? undefined : newsMapLayers.find(layer => Math.abs((layer.lat ?? 999) - info.lat) < 1e-6 && Math.abs((layer.lng ?? 999) - info.lng) < 1e-6 && layer.query === (info.newsGeoPoint?.title || info.name || 'Pinned News'));
  return <>
    <div className="map-detail-body min-h-0 flex-1 overflow-y-auto custom-scrollbar p-3">
      {camera ? <Suspense fallback={null}><CameraCard info={info} camera={camera} layers={cameraLayers} onToggleLayer={toggleLayer} onSelect={onSelect} mapTime={mapTime} pinned={pinned}/></Suspense>
      : info.cityModels?.projects && Array.isArray(info.cityModels.projects) ? <Suspense fallback={null}><CityModels key={info.cityModels.id} city={info.cityModels}/></Suspense>
      : info.newsGeoPoint ? <Suspense fallback={null}><WorldMapNewsDetail point={info.newsGeoPoint} nearby={cluster} nearbyOpen={storiesShown} onNearby={onStories}/></Suspense> : info.placeObjectId ? <Suspense fallback={null}><WorldPlaceCard key={info.placeObjectId} objectId={info.placeObjectId}
        onOpenPlace={(objectId,label)=>onFlyToLocation?.({...info,name:label,placeObjectId:objectId,placeFly:true,placeAt:false,searchedPlace:false})}
        onReady={view=>{
          // One navigation: when a selected place's record arrives, the camera moves to its point at a range for
          // its level (a country, state or county is shown whole; a town keeps the close view).
          if(!view||!info.placeFly)return;
          const range=PLACE_RANGE[view.level||view.subtype];
          onFlyToLocation?.({...info,placeFly:false,...(view.point?{lat:view.point.lat,lng:view.point.lng}:{}),...(range?{range}:{})});
        }}/></Suspense> : info.infrastructure ? <Suspense fallback={null}><InfrastructureCard key={info.infrastructure.kind + ':' + info.infrastructure.id} kind={info.infrastructure.kind} id={info.infrastructure.id} onFly={place => onFlyToLocation?.(place)}/></Suspense> : info.satellite ? <Suspense fallback={null}><SatelliteDetails satellite={info.satellite}/></Suspense> : info.aircraft ? <Suspense fallback={null}><AircraftDetails aircraft={info.aircraft}/></Suspense> : <>
      {info.image&&<div className="map-detail-media-frame aspect-video rounded mb-3 overflow-hidden relative border border-(--ge-hair)"><DetailLocationMedia info={info} /></div>}

      <div className="space-y-3">
        <div>
          <div className="mb-0.5 text-[11.5px] text-(--ge-ink-3)">Coordinates</div>
          <div className="text-[13px] tabular-nums text-(--ge-ink)">{formatSignedCoordinate(info.lat, 'N', 'S')}, {formatSignedCoordinate(info.lng, 'E', 'W')}</div>
        </div>

        {info.toolGraphic&&<FindingGraphicView data={info.toolGraphic}/>}
        {info.summary && <p className="text-[13px] leading-relaxed text-(--ge-ink-2)">{info.summary}</p>}

        {/* A world dataset point (airport, power plant, conflict event): the place it lies in, from Unified Memory. */}
        {(info.worldDatasetPoint || info.placeAt) && Number.isFinite(info.lat) && Number.isFinite(info.lng) && (
          <Suspense fallback={null}><WorldPlaceAt lat={info.lat} lng={info.lng}/></Suspense>
        )}

        {(info.spots || []).length > 0 && <div className="flex flex-wrap gap-1">
          {(info.spots as string[]).map((spot, i) => <span key={i} className="map-detail-topic rounded-full border border-(--ge-hair) px-2 py-0.5 text-[11.5px] text-(--ge-ink-2)">{spot}</span>)}
        </div>}
      </div>
      </>}
    </div>

    <div className="map-detail-actions relative z-20 shrink-0 border-t border-(--ge-hair) py-2 pl-3 pr-7">
      <div className="map-detail-action-grid grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onFlyToLocation?.(info)}
          className="flex items-center justify-center gap-2 rounded border border-(--ge-hair) [background:var(--ge-inset)] py-1.5 text-[11px] text-(--ge-accent) transition-colors hover:[background:var(--ge-inset)]"
          title="Fly camera to this location"
        >
          <Target className="h-3.5 w-3.5" />
          {info.newsGeoPoint || camera ? 'Fly to' : 'Fly to location'}
        </button>
        {draft && tools.onStartSituation && <button type="button" className="map-detail-pin map-start-watch"
          onClick={() => tools.onStartSituation?.(draft)}>
          <Radar size={14} aria-hidden="true"/>Watch as a situation
        </button>}
        {/* Pinning keeps this card open where it is while the map opens others (owner, 30 Nov 2026). */}
        {onPin && (pinned || !restrictedAircraft) && <button type="button" aria-pressed={pinned} className="map-detail-pin" onClick={onPin}
          title={pinned ? 'Unpin: close this card and stop recording the camera' : camera ? 'Keep this camera open here and record its pictures' : 'Keep this card open here while the map opens others'}>
          {pinned ? <><Check className="w-3.5 h-3.5" />Pinned</> : <><Pin className="w-3.5 h-3.5" />{camera ? 'Pin camera' : 'Pin card'}</>}
        </button>}
        {onPinNewsToLocation && !restrictedAircraft && !camera && !info.satellite && (savedLayer || publicMapArticle(info.newsGeoPoint)) && (
          <button type="button" aria-pressed={Boolean(savedLayer)} className="map-detail-pin" title={savedLayer ? 'Remove this from Saved news searches' : 'Keep this point on the map, under Saved news searches'}
            onClick={() => savedLayer ? onDeleteNewsLayer?.(savedLayer.id) : onPinNewsToLocation(info)}>
            {savedLayer ? <><Check className="w-3.5 h-3.5" />On the map</> : <><Bookmark className="w-3.5 h-3.5" />Save to map</>}
          </button>
        )}
        {restrictedAircraft && <p className="map-aircraft-source sm:col-span-2">Saving OpenSky observations requires separate data permission.</p>}
        {info.placeObjectId && typeof info.name === 'string' && info.name.trim() && <button type="button" className="map-detail-pin" title={`Opens a draft that starts with news about ${info.name}`}
          onClick={() => void sendToWorkflow({ from: 'place', label: info.name.trim() })}><Workflow className="w-3.5 h-3.5" />{USE_IN_WORKFLOW}</button>}
        {camera?.sourceUrl && /^https:\/\//.test(camera.sourceUrl) && <a href={camera.sourceUrl} target="_blank" rel="noopener noreferrer" className="map-detail-pin">Source<ExternalLink className="w-3.5 h-3.5" /></a>}
        {info.url && !camera && (
          <button
            type="button"
            disabled={isReaderLaunchBlocked}
            onClick={() => openNewsInSecureReader(info)}
            title={
              isDetailReaderOpening
                ? 'Opening Secure Article Reader...'
                : isReaderLaunchBlocked
                  ? `Reader is opening "${readerLaunchState?.title}". Wait a moment.`
                  : 'Open Secure Article Reader'
            }
            className={cn(
              "flex items-center justify-center gap-2 rounded border border-(--ge-hair) [background:var(--ge-inset)] py-1.5 text-[12px] transition-colors hover:[background:var(--ge-inset)] sm:col-span-2",
              isReaderLaunchBlocked && "cursor-wait border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-ink-3) hover:bg-white/[0.06]",
              isDetailReaderOpening && "border-(--ge-ink-3)"
            )}
          >
            {info.newsGeoPoint ? (isDetailReaderOpening ? 'Opening…' : 'Reader') : isDetailReaderOpening ? 'Opening Reader…' : 'Open in Reader'}
            {isDetailReaderOpening ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Newspaper className="h-3.5 w-3.5" />
            )}
          </button>
        )}
        {/* A Unified Memory point hands on through the same Open in / Send to menu as every other feature. */}
        {typeof info.objectId === 'string' && info.objectId && !info.newsGeoPoint && !info.satellite && (
          <Suspense fallback={null}><UniversalHandoffMenu
            origin="world-map"
            records={[{ id: info.objectId, displayLabel: String(info.name || 'Unified Memory record'), ...(typeof info.kind === 'string' ? { kind: info.kind } : {}), ...(typeof info.subtype === 'string' ? { subtype: info.subtype } : {}), ...(typeof info.url === 'string' ? { metadata: { sourceUrl: info.url } } : {}) }]}
            className="map-detail-handoff"
          /></Suspense>
        )}
        {isReaderLaunchBlocked && (
          <div role="status" className="px-2 py-1 text-center text-[12px] text-(--ge-ink-2) sm:col-span-2">
            The Reader is opening.
          </div>
        )}
        {!camera && !info.url && info.wikiUrl && (
          <a href={info.wikiUrl} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 rounded border border-(--ge-hair) [background:var(--ge-inset)] py-1.5 text-[12px] transition-colors hover:[background:var(--ge-inset)] sm:col-span-2">
            {info.austinPublicSafetyAlert ? 'Open Austin Police updates' : 'Read more'}
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
              <polyline points="15 3 21 3 21 9"></polyline>
              <line x1="10" y1="14" x2="21" y2="3"></line>
            </svg>
          </a>
        )}
      </div>
    </div>
  </>;
}
