import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import MapCardBody, { type MapCardTools } from '../src/features/world-map/ui/components/MapCardBody';
import { isOpenSkyObservation } from '../src/features/world-map/contracts/aircraftObservation';
import { mapCitationDetail } from '../src/features/world-map/runtime/mapCitationDetail';

const tools: MapCardTools = {
  cameraLayers: [], toggleLayer() {}, mapTime: null, newsMapLayers: [], onFlyToLocation() {}, onPinNewsToLocation() {},
  openNewsInSecureReader() {}, readerLaunchState: null, readerKey: () => '',
};
const point = { id: 'aviation:abc123', layerId: 'aviation', source: 'OpenSky', title: 'Test aircraft', lat: 30, lng: -97 };
const citation = mapCitationDetail(point.id, [point], []);
assert.ok(citation);
assert.equal(isOpenSkyObservation(citation), true, 'the citation retains the source identity even without the typed aircraft card');
const typed = { name: 'Test aircraft', lat: 30, lng: -97, aircraft: { sample: { provider: 'OpenSky' } } };
for (const selection of [citation, typed, { ...typed, aircraft: {}, source: 'OpenSky' }]) {
  assert.equal(isOpenSkyObservation(selection), true);
  const markup = renderToStaticMarkup(<MapCardBody info={selection} tools={tools} pinned={false} onPin={() => {}} onSelect={() => {}} />);
  assert.match(markup, /Fly to location/);
  assert.match(markup, /Saving OpenSky observations requires separate data permission/);
  assert.doesNotMatch(markup, /Save to map|Pin card/);
}
const regional = { ...point, name: point.title, source: 'ADSB.lol (regional)' };
assert.equal(isOpenSkyObservation(regional), false);
const regionalMarkup = renderToStaticMarkup(<MapCardBody info={regional} tools={tools} pinned={false} onPin={() => {}} onSelect={() => {}} />);
assert.match(regionalMarkup, /Fly to location/);
assert.match(regionalMarkup, /Save to map/);
assert.match(regionalMarkup, /Pin card/);
assert.equal(isOpenSkyObservation({ source: 'OpenSky', layerId: 'news' }), false, 'publisher name alone does not restrict unrelated reporting');
console.log('OpenSky live selection and citation are view-only; regional controls remain available.');
