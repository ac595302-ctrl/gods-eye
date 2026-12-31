import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './appStyles';
import AskMapPane from '../../../src/features/world-map/ui/AskMapPane';
import AskMapOverlay from '../../../src/features/world-map/ui/components/AskMapOverlay';
import type { MapResearchPoint } from '../../../src/shared/mapResearch';

/** Ask Map with a synthetic captured map: many road cameras first, then reports, as World Map gives them. The globe is a
 * plain disc with a camera at rest: the real one needs a map key. SYNTHETIC records. */
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 12, 12) - minutes * 60_000).toISOString();
const PLACES = [['Kyiv', 50.45, 30.52, 'Reuters'], ['Gaza', 31.5, 34.47, 'Al Jazeera'], ['Washington, DC', 38.9, -77.04, 'NPR'], ['Lagos', 6.52, 3.38, 'Harbor Daily'], ['Europe', 50, 10, 'Harbor Daily']] as const;
const cameras: MapResearchPoint[] = Array.from({ length: 240 }, (_, index) => ({ id: `camera-${index}`, title: `Loop 1 at Exit ${index + 1}`, lat: 30.2 + index / 400, lng: -97.7, layerId: 'cctvCameras', source: 'State road cameras' }));
const reports: MapResearchPoint[] = Array.from({ length: 60 }, (_, index) => { const [place, lat, lng, source] = PLACES[index % 10 < 4 ? 0 : index % 10 < 7 ? 1 : index % 10 < 8 ? 2 : index % 10 < 9 ? 3 : 4];
  return { id: `report-${index}`, title: `Synthetic report ${index + 1}: what changed in ${place}`, summary: 'A synthetic sentence about the event. '.repeat(30), lat, lng, layerId: 'newsWorld', source, place, url: `https://publisher${index}.example/world/${index}`, image: `https://images.example/${'q'.repeat(1500)}${index}.jpg`, date: at(index * 4) }; });
const points = [...cameras, ...reports, { id: 'quake-1', title: 'M 5.1, 40 km south of a synthetic coast', lat: 35.2, lng: 25.1, layerId: 'earthquakes', source: 'USGS', date: at(200) }];
const stories = reports.map(point => ({ id: point.id, title: point.title, source: point.source!, place: point.place!, lat: point.lat, lng: point.lng, at: Date.parse(point.date!), articleIds: [], url: point.url, layerIds: ['newsWorld'] }));

function Fixture() {
  const [action, setAction] = useState('');
  const map = useMemo(() => Object.assign(document.createElement('div'), { center: { lat: 28, lng: 12, altitude: 0 }, range: 16_000_000, tilt: 0, heading: 0, fov: 35 }), []);
  return <div style={{ position: 'relative', height: '100dvh', overflow: 'hidden', background: 'radial-gradient(circle at 50% 46%,#1d4a72 0%,#123450 34%,#071a2c 35%,#02070d 70%)' }}>
    <div className="world-globe-host" style={{ position: 'absolute', inset: 0 }}><AskMapOverlay map={map as any} cards={[]} labels={[]}/></div>
    <output data-testid="map-action" hidden>{action}</output>
    <AskMapPane getSnapshot={() => ({ camera: { lat: 28, lng: 12, range: 16_000_000 }, notices: ['Synthetic snapshot'], points,
        layers: [{ id: 'cctvCameras', name: 'Road cameras', enabled: true, loaded: 240 }, { id: 'newsWorld', name: 'World News', enabled: true, loaded: 60 }, { id: 'earthquakes', name: 'Earthquakes', enabled: true, loaded: 1 }] })}
      getStories={() => stories} onAction={change => { setAction(JSON.stringify(change)); return () => setAction(''); }} onCitation={citation => setAction('source:' + citation.id)} onRecord={id => setAction('record:' + id)} onTurn={() => {}}/>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
