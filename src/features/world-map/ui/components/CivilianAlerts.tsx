import { Fragment, useEffect, useMemo, useState, type ComponentType } from 'react';
import { Marker3D } from '@vis.gl/react-google-maps';
import { CIVILIAN_ALERT_PATH, CIVILIAN_ALERT_REFRESH_MS, type CivilianAlertSnapshot } from '../../contracts/civilianAlerts';
import { ALERT_OUTLINE, ALERT_POINT, HAZARD_MODEL, allAlerts, civilianAlertDisplay, sourceFresh } from '../../runtime/civilianAlertDisplay';
import { queueGeoLayerWorldMemory } from '../../runtime/geoLayerMemory';
import { fetchLayerJson, MapLayerRequestError } from '../layerAdapters';
import { publishLayerInsights } from '../layerInsightStore';
import type { MapLayerHealth } from '../layerRegistry';
import { useMapLayerRequest } from '../useMapLayerRequest';
import MapLayerGlyph from './MapLayerGlyph';

type Props = {
  replay: boolean;
  onHealth?(id: string, value: MapLayerHealth): void;
  onPick(value: Record<string, unknown>): void;
  Line: ComponentType<{ coordinates: {lat: number; lng: number; altitude: number}[]; color: string; strokeWidth: number; strokeOpacity?: number }>;
};
async function load(signal: AbortSignal): Promise<CivilianAlertSnapshot> {
  const value = await fetchLayerJson(CIVILIAN_ALERT_PATH, signal);
  if (!Number.isFinite(Date.parse(value?.retrievedAt)) || !Array.isArray(value.sources) || !Array.isArray(value.alerts?.features)) {
    throw new MapLayerRequestError('The warning service returned an incomplete snapshot.');
  }
  return value;
}

export default function CivilianAlerts({ replay, onHealth, onPick, Line }: Props) {
  const [scope, setScope] = useState(allAlerts);
  const [change, setChange] = useState(0);
  const [failed, setFailed] = useState(false);
  const snapshot = useMapLayerRequest({
    id: 'civilianAlerts', enabled: !replay, scope: 'civilian-v2', load, timeoutMs: 16_000,
    refreshMs: CIVILIAN_ALERT_REFRESH_MS, retryBaseMs: CIVILIAN_ALERT_REFRESH_MS,
    count: value => value.alerts.features.length,
    receiptOf: value => ({ updatedAt: Date.parse(value.retrievedAt) }),
    onHealth(id, health) {
      if (health.state === 'error' || health.state === 'credentials') {
        setFailed(true);
        onHealth?.(id, { state: health.state, count: 0, message: 'Could not refresh. Alert markers are hidden.' });
        return;
      }
      onHealth?.(id, health);
    },
    onData(value, _, origin) {
      if (origin !== 'request') return;
      setFailed(false);
      const now = Date.now();
      for (const source of value.sources) {
        if (!sourceFresh(source, now)) continue;
        const records = value.alerts.features.filter(row => row.properties.sourceId === source.id);
        if (!records.length) continue;
        queueGeoLayerWorldMemory('civilian-alerts-' + source.id, {
          title: source.name + (source.kind === 'hazard-assessment' ? ' · Modelled hazard impacts' : ' · Civilian bulletins'), datasetId: 'world-map-civilian-alerts-' + source.id, records,
          idOf: row => row.id, tags: ['world-map', source.kind === 'hazard-assessment' ? 'hazard-assessment' : 'civilian-alerts'], labels: [source.name],
          metadata: { layer: 'civilianAlerts', provider: source.name, endpoint: source.url, coverage: source.coverage, capturedAt: source.retrievedAt },
        });
      }
    },
  });
  const scene = useMemo(() => snapshot && !replay ? civilianAlertDisplay(snapshot, Date.now(), failed, scope) : null, [snapshot, replay, change, failed, scope]);
  // Resume against the current clock even when the browser delayed an expiry timer.
  useEffect(() => {
    const resume = () => { if (!document.hidden) setChange(Date.now()); };
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, []);
  useEffect(() => () => publishLayerInsights({ civilianAlerts: null }), []);
  useEffect(() => {
    publishLayerInsights({ civilianAlerts: scene ? { kind: 'built', insight: { ...scene.insight, alerts: { ...scene.filters, change: setScope } } } : null });
    if (replay) onHealth?.('civilianAlerts', {state: 'idle', message: 'Return to live time to read civilian bulletins.'});
    if (!scene || !snapshot) return;
    if (!failed) onHealth?.('civilianAlerts', {
      state: !scene.ready ? 'unavailable' : scene.ready < snapshot.sources.length || snapshot.sources.some(source => source.partial) ? 'partial' : scene.count ? 'ready' : 'empty',
      count: scene.count, updatedAt: Date.parse(snapshot.retrievedAt),
      message: (scope.query || scope.country || scope.feed ? 'Filtered · ' : '') + scene.ready + ' of ' + snapshot.sources.length + ' sources checked · ' + scene.drawings.length + ' mapped · ' + (scene.count - scene.drawings.length) + ' listed only',
    });
    if (!Number.isFinite(scene.next)) return;
    const timer = window.setTimeout(() => setChange(Date.now()), Math.max(1, scene.next - Date.now() + 5));
    return () => window.clearTimeout(timer);
  }, [scene, snapshot, replay, failed, onHealth, scope]);
  return <>{scene?.drawings.map(row => <Fragment key={row.id}>
    {row.paths.map((path, i) => <Line key={i} coordinates={path} color={row.model ? HAZARD_MODEL : ALERT_OUTLINE} strokeWidth={3} strokeOpacity={1}/>)}
    <Marker3D position={row.anchor} altitudeMode="RELATIVE_TO_GROUND" label={row.label} onClick={() => onPick(row.info)}>
      <MapLayerGlyph kind={row.model ? 'records' : 'event'} color={row.model ? HAZARD_MODEL : row.paths.length ? ALERT_OUTLINE : ALERT_POINT} label={row.label}/>
    </Marker3D>
  </Fragment>)}</>;
}
