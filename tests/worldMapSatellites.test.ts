import assert from 'node:assert/strict';
import {normalizeOrbitalElements,SATELLITE_GROUPS} from '../src/features/world-map/server/providers';
import {orbitDescription,orbitTrack,sampleSatellites,satellitePosition,satellitesFromElements} from '../src/features/world-map/runtime/orbits';
import {ORBIT_LAYER_IDS,MAP_LAYERS} from '../src/features/world-map/ui/layerRegistry';

// Satellites in orbit: element sets are validated and bounded; SGP4 places each satellite at any time;
// samples are stable and honest about counts; orbit tracks never wrap across the antimeridian.
// Reference: ISS (ZARYA) element set of 9 Nov 2026 04:58 UTC (CelesTrak); the live tracker
// wheretheiss.at reported 50.49°N 34.43°E, 423.0 km for 2026-11-09T19:15:04Z.
const iss={OBJECT_NAME:'ISS (ZARYA)',OBJECT_ID:'1998-067A',EPOCH:'2026-11-09T04:58:46.240896',MEAN_MOTION:15.49270212,ECCENTRICITY:0.00072974,INCLINATION:51.6321,RA_OF_ASC_NODE:302.4538,ARG_OF_PERICENTER:5.2479,MEAN_ANOMALY:354.8585,EPHEMERIS_TYPE:0,CLASSIFICATION_TYPE:'U',NORAD_CAT_ID:25544,ELEMENT_SET_NO:999,REV_AT_EPOCH:59423,BSTAR:0.0001553356,MEAN_MOTION_DOT:8.201e-05,MEAN_MOTION_DDOT:0};
const rows=normalizeOrbitalElements([iss,{...iss,NORAD_CAT_ID:'x'},{...iss,ECCENTRICITY:1.2},{...iss,EPOCH:'not a date'},null,'text',{...iss,NORAD_CAT_ID:1,extra:'dropped'}]);
assert.equal(rows.length,2,'malformed element sets are dropped, not guessed');
assert.equal('extra' in rows[1],false);
assert.throws(()=>normalizeOrbitalElements({}),/invalid element list/);
const [station]=satellitesFromElements([rows[0]]);
const at=new Date(1794251704*1000);
const position=satellitePosition(station,at)!;
assert.ok(Math.abs(position.lat-50.4857)<0.5&&Math.abs(position.lng-34.4269)<0.5,`ISS within 0.5° of the live tracker (${position.lat.toFixed(3)}, ${position.lng.toFixed(3)})`);
assert.ok(Math.abs(position.altitudeKm-422.97)<5);
assert.ok(position.speedKmS>7.5&&position.speedKmS<7.8);
assert.ok(position.epochAgeHours>14&&position.epochAgeHours<14.5);
assert.match(orbitDescription(station,position),/computed in the app \(SGP4\) from CelesTrak elements 14 hours old/);
// The map timeline can move the satellite: 46 minutes later it is about half an orbit away.
const later=satellitePosition(station,new Date(at.getTime()+46*60_000))!;
assert.ok(Math.abs(later.lat-position.lat)>30||Math.abs(later.lng-position.lng)>60);
// A full orbit track is split at the antimeridian.
const track=orbitTrack(station,at);
assert.ok(track.length>=1&&track.flat().length>=110);
for(const segment of track)for(let index=1;index<segment.length;index++)assert.ok(Math.abs(segment[index].lng-segment[index-1].lng)<180);
// Samples are even and stable by catalogue number, and report shown/total.
const many=Array.from({length:1000},(_,index)=>({noradId:1000-index}));
const sample=sampleSatellites(many,100);
assert.equal(sample.shown.length,100);assert.equal(sample.total,1000);assert.equal(sample.sampled,true);
assert.deepEqual(sample.shown.slice(0,3).map(item=>item.noradId),[1,11,21]);
assert.equal(sampleSatellites(many.slice(0,5),100).sampled,false);
// Every orbit layer is registered and maps to a served group.
for(const id of ORBIT_LAYER_IDS)assert.ok(MAP_LAYERS.some(layer=>layer.id===id&&layer.provider==='CelesTrak elements'),id);
assert.deepEqual(Object.keys(SATELLITE_GROUPS).sort(),['gps','starlink','stations','weather']);
console.log('Satellites: validated elements, SGP4 positions within 0.5° of the live ISS tracker, timeline movement, split tracks, honest samples');
