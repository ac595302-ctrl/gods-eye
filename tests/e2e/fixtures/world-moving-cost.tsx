import { createRoot } from 'react-dom/client';
import { createAircraftScene } from '../../../src/features/world-map/ui/components/aircraftModelRenderer';
import { createCategoryModelScene, mapOverlay } from '../../../src/features/world-map/ui/components/categoryModelRenderer';
import { createSatelliteScene, type MapCamera } from '../../../src/features/world-map/ui/components/orbitalModelRenderer';
import AskMapOverlay from '../../../src/features/world-map/ui/components/AskMapOverlay';
import './appStyles';
import '../../../src/features/world-map/ui/mapThemes.css';

/** What World Map's own layers cost while the globe moves: 1,000 aircraft, 640 satellites, 272 population columns and an
 * answer's 12 cards at MADE-UP places, over a stand-in for the map element (no imagery, no key). As with the real element,
 * each read of its camera builds new objects. `window.moveGlobe(step)` moves the camera and tells the layers. */
const camera = { lat: 30, lng: -97, range: 9_000_000, heading: 0, tilt: 30 };
const root = document.getElementById('root')!, stage = document.createElement('div'); stage.className = 'world-globe-frame'; stage.style.cssText = 'position:fixed;inset:0'; root.append(stage);
const map = document.createElement('div') as unknown as MapCamera; let reads = 0;
Object.defineProperties(map, { center: { get: () => { reads += 1; return { lat: camera.lat, lng: camera.lng, altitude: 0 }; } }, cameraPosition: { get: () => { reads += 1; return null; } },
  range: { get: () => { reads += 1; return camera.range; } }, heading: { get: () => { reads += 1; return camera.heading; } }, tilt: { get: () => { reads += 1; return camera.tilt; } }, fov: { get: () => { reads += 1; return 35; } } });
stage.append(map);
const overlay = mapOverlay(map, stage), signal = new AbortController().signal, status = () => stage.appendChild(document.createElement('span'));
const parts = new URLSearchParams(location.search).get('parts') || 'models,cards';
if (parts.includes('models')) {
  createAircraftScene(overlay, status(), signal).update(Array.from({ length: 1000 }, (_, at) => ({ id: 'flight-' + at, lat: Math.cos(at) * 70, lng: at * 53 % 360 - 180, altitude: 9000 + at, heading: at * 7 % 360, military: at % 9 === 0 })));
  void createSatelliteScene(overlay, status(), signal).then((scene) => scene.update(Array.from({ length: 640 }, (_, at) => ({ id: 'satellite-' + at, name: 'Synthetic ' + at, noradId: at, layerId: 'satellitesStarlink', lat: Math.sin(at) * 53, lng: at * 37 % 360 - 180, altitudeKm: 540 + at % 60, headingDeg: at * 11 % 360 }) as never)));
  createCategoryModelScene(overlay, status(), signal).update(Array.from({ length: 272 }, (_, at) => ({ id: 'column-' + at, category: 'population_column', lat: 27.6 + Math.floor(at / 17) * .4, lng: -100 + at % 17 * .4, heightMetres: 20_000 + at * 700, footprintMetres: 16_000, shade: at / 272 }) as never));
}
if (parts.includes('cards')) { const host = document.createElement('div'); host.style.cssText = 'position:absolute;inset:0'; stage.append(host);
  createRoot(host).render(<AskMapOverlay map={map} labels={[]} cards={Array.from({ length: 12 }, (_, at) => ({ id: 'card-' + at, lat: 22 + at % 4 * 6, lng: -112 + Math.floor(at / 4) * 14, title: 'Made-up report ' + (at + 1) + ' about a harbour', meta: 'Synthetic source · 2 h', source: 'Synthetic', onSelect() {} }))}/>); }
(window as any).moveGlobe = (step: number) => { camera.lng = -97 + step * .04; camera.heading = step * .05; for (const name of ['gmp-centerchange', 'gmp-headingchange']) map.dispatchEvent(new Event(name)); };
(window as any).cameraReads = () => { const value = reads; reads = 0; return value; };
document.title = 'ready';
