import assert from 'node:assert/strict';
import {worldConditionsResearchPoints} from '../src/shared/worldConditionsResearch';
import {mapPointSchema} from '../src/shared/mapResearch';
const points=worldConditionsResearchPoints({location:{lat:0,lng:0},mode:'reanalysis',model:'ERA5',runAt:null,attribution:'Open-Meteo',fetchedAt:'2026-10-04T00:00:00Z',frames:[{validAt:'2026-01-01T01:00:00Z',temperatureC:null,precipitationMm:0,windKmh:1,windDirection:20,pressureHpa:1000,code:null}]},[{location:{lat:0,lng:0},fetchedAt:'2026-10-04T00:00:00Z',attribution:'TomTom',coverage:'Nearest road only',remaining:99,features:[{id:'one',title:'Road',kind:'flow',currentSpeedKmh:0,freeFlowSpeedKmh:50,path:[{lat:0,lng:0},{lat:1,lng:1}]}]}]);
assert.equal(points.length,2);points.forEach(point=>mapPointSchema.parse(point));
assert.equal(points[0].date,'2026-01-01T01:00:00Z');assert.match(points[0].summary!,/not a station observation/);assert.match(points[0].summary!,/unknown°C/);assert.match(points[1].summary!,/Speed 0/);assert.match(points[1].summary!,/not its full footprint/);assert.equal(points[1].confidence,undefined,'road speed confidence is not geographic certainty');
assert.deepEqual(worldConditionsResearchPoints(null,[]),[]);
console.log('Public conditions context preserves time, unknown metrics and geometry scope without private grant data.');
