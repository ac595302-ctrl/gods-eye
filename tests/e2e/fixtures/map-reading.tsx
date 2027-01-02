import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './appStyles';
import GlobalModals from '../../../src/components/modals/GlobalModals';
import { OverlayPanels } from '../../../src/features/world-map/ui/components/OverlayPanels';

// Synthetic stories only; the spec answers for their pictures. A cluster of the map is open, as after a press on its marker.
const story = (index: number, photo = true) => ({ id: `place-${index}`, title: `Synthetic report ${index} from the river towns`, summary: `What the synthetic desk wrote about report ${index}.`, source: 'Synthetic Desk', url: `https://news.example/place-${index}`, image: photo ? `https://img.example/place-${index}.svg` : undefined, timestamp: Date.parse('2026-12-24T10:00:00Z') - index * 600_000, recordDate: '2026-12-24T10:00:00Z', lat: 40, lng: -90 + index / 10, locationName: 'North America', region: 'north-america', category: 'world', priority: 'standard', sourceType: 'unified-news' });
const dense = location.search === '?dense';
const members = dense
  ? Array.from({length:122}, (_, i) => ({...story(i + 1, i % 4 !== 3), source: i === 70 ? 'Publisher Delta' : i % 5 === 2 ? 'Other Desk' : 'Synthetic Desk',
      ...(i === 70 ? { summary: 'A distinct synthetic phrase about a bridge contract.' } : {}) }))
  : [story(1), story(2, false), story(3), story(4), story(5)];
if (dense) members.push({ ...members[0], id: 'duplicate-of-first' });
const marker = { name: members[0].title, lat: 40, lng: -90, url: members[0].url, summary: members[0].summary, image: members[0].image, newsGeoPoint: { ...members[0], title: `${members.length} nearby stories · ${members[0].title}`, clusterCount: members.length, clusterMembers: members } };

function Fixture() {
  const [selected, setSelected] = useState<any>(marker);
  return <main style={{ position: 'relative', height: '100vh', background: 'radial-gradient(ellipse at 58% 45%,#1c2b47 0,#091220 38%,#020811 75%)', overflow: 'hidden' }}>
    <OverlayPanels activeLayers={{}} toggleLayer={() => {}} onSearch={() => {}} newsGeoPoints={members as any} searchedLocationInfo={selected} clearSearch={() => setSelected(null)} onWireClick={setSelected} />
    <GlobalModals />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
