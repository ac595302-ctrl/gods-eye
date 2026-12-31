import assert from 'node:assert/strict';
import {clockOffset,nearestClock,placeClocks,utcName} from '../src/features/tactical-tools/runtime/placeClock';
// Expected zones and offsets are the published ones for each city and date.
const at=(lat:number,lng:number,date:string)=>{const clock=nearestClock(lat,lng);return [clock.zone,clockOffset(clock.zone,date)];};
assert.deepEqual(at(48.8583,2.2945,'2026-06-21'),['Europe/Paris',120]);assert.deepEqual(at(48.8583,2.2945,'2026-12-21'),['Europe/Paris',60]);
assert.deepEqual(at(-33.8568,151.2153,'2026-12-21'),['Australia/Sydney',660]);assert.deepEqual(at(40.7484,-73.9857,'2026-07-04'),['America/New_York',-240]);
// Cities far from the one their clock is named after.
for(const [name,lat,lng,minutes] of [['Delhi',28.6139,77.209,330],['Mumbai',19.076,72.8777,330],['Beijing',39.9042,116.4074,480],['Chengdu',30.5728,104.0668,480],['Saint Petersburg',59.9311,30.3609,180],['Kazan',55.7963,49.1088,180],['Lviv',49.8397,24.0297,120],['Brest',48.3904,-4.4861,60],['Vigo',42.2406,-8.7207,60],['Porto',41.1579,-8.6291,0],['Chiang Mai',18.7883,98.9853,420],['Dallas',32.7767,-96.797,-360],['El Paso',31.7619,-106.485,-420],['Rio de Janeiro',-22.9068,-43.1729,-180],['Tromsø',69.6492,18.9553,60],['Ankara',39.9334,32.8597,180],['Islamabad',33.6844,73.0479,300],['Seattle',47.6062,-122.3321,-480],['Cape Town',-33.9249,18.4241,120],['Kyiv',50.4501,30.5234,120],['London',51.5074,-0.1278,0],['Kathmandu',27.7172,85.324,345]] as const)assert.equal(at(lat,lng,'2026-01-10')[1],minutes,name);
assert.deepEqual(at(35.6586,139.7454,'2026-01-10'),['Asia/Tokyo',540]);
assert.ok(placeClocks().length>400&&placeClocks().every(item=>Math.abs(item.lat)<=90&&Math.abs(item.lng)<=180));
assert.ok(placeClocks().filter(item=>clockOffset(item.zone,'2026-06-21')===null).length<5,'the browser knows nearly every zone');
assert.equal(clockOffset('Nowhere/None','2026-06-21'),null);assert.equal(clockOffset('Europe/Paris','soon'),null);
assert.deepEqual([utcName(120),utcName(-210),utcName(0),utcName(330)],['UTC+2','UTC−3:30','UTC+0','UTC+5:30']);
console.log('place clocks ok');
