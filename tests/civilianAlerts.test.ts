import assert from 'node:assert/strict';
import { checkedCivilianGeometry, readCivilianAlerts } from '../src/features/world-map/server/live/civilianAlerts';
import type { FeedRead } from '../src/features/world-map/server/proxiedFeedCache';
const now = Date.parse('2027-01-02T02:00:00Z');
const polygon = { type: 'Polygon', coordinates: [[[10, 20], [11, 20], [11, 21], [10, 20]]] };
assert.deepEqual(checkedCivilianGeometry(polygon), polygon);
assert.equal(checkedCivilianGeometry({ type: 'Polygon', coordinates: [[[10, 20], [11, 20], [11, 21], [10, 22]]] }), null);
assert.equal(checkedCivilianGeometry({ type: 'Point', coordinates: [10, 91] }), null);
const nws = (id: string, properties: Record<string, unknown>, geometry: unknown = polygon) => ({ type: 'Feature', id, geometry, properties: { status: 'Actual', messageType: 'Alert', event: 'Flood Warning', sent: '2027-01-02T01:00:00Z', effective: '2027-01-02T01:00:00Z', expires: '2027-01-02T05:00:00Z', ...properties } });
const cap = (id: string, messageType: string, options: { references?: string; status?: string; scope?: string; area?: string } = {}) => `<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2"><identifier>${id}</identifier><sender>fixture</sender><sent>2027-01-02T01:00:00Z</sent><status>${options.status || 'Actual'}</status><msgType>${messageType}</msgType><scope>${options.scope || 'Public'}</scope>${options.references ? `<references>${options.references}</references>` : ''}<info><language>en-US</language><headline>Synthetic emergency ${id}</headline><expires>2027-01-02T05:00:00Z</expires><severity>Severe</severity><area><areaDesc>Fixture region</areaDesc>${options.area || '<polygon>20,10 20,11 21,11 20,10</polygon>'}</area></info></alert>`;
const entries = ['old','new','cancelled','cancel','exercise','private','area-only'].map(id => `<entry><link type="application/cap+xml" href="https://alerthub.civildefence.govt.nz/cap/${id}"/></entry>`).join('');
const docs: Record<string, string> = {
  old: cap('old','Alert'), new: cap('new','Update',{ references: 'fixture,old,2027-01-02T01:00:00Z' }),
  cancelled: cap('cancelled','Alert'), cancel: cap('cancel','Cancel',{ references: 'fixture,cancelled,2027-01-02T01:00:00Z' }),
  exercise: cap('exercise','Alert',{ status: 'Exercise' }), private: cap('private','Alert',{ scope: 'Restricted' }),
  'area-only': cap('area-only','Alert',{ area: '<geocode><valueName>zone</valueName><value>123</value></geocode>' }),
};
const results = await readCivilianAlerts(async (url, request): Promise<FeedRead> => {
  let body: string | object = '', state: 'fresh' | 'stale' = 'fresh', at = now;
  if (url.startsWith('https://api.weather.gov/')) body = { type: 'FeatureCollection', features: [nws('https://api.weather.gov/alerts/a',{}), nws('b',{},null), nws('c',{status:'Test'}), nws('d',{messageType:'Cancel'}), nws('e',{expires:'2027-01-02T01:00:00Z'})] };
  else if (url.startsWith('https://api.weather.gc.ca/')) { body = { type: 'FeatureCollection', features: [{ type: 'Feature',id:'ca-1',geometry:polygon,properties:{status_en:'issued',alert_name_en:'Snowfall',event_end_datetime:'2027-01-02T06:00:00Z'} }, {type:'Feature',id:'ended',geometry:polygon,properties:{status_en:'ended',alert_name_en:'Ended'}}] }; state = 'stale'; at = now - 600_000; }
  else if (url.endsWith('/atom/pwp')) body = `<feed xmlns="http://www.w3.org/2005/Atom">${entries}<entry><link type="application/cap+xml" href="https://untrusted.example/a"/></entry></feed>`;
  else if (url.startsWith('https://alerthub.civildefence.govt.nz/cap/')) body = docs[url.split('/').pop()!];
  else if (url.startsWith('https://alerts.metservice.com/')) body = '<feed xmlns="http://www.w3.org/2005/Atom"></feed>';
  else if (url.startsWith('https://www.gdacs.org/')) body = { type:'FeatureCollection', features: [
    {type:'Feature',geometry:{type:'Point',coordinates:[30,40]},properties:{eventtype:'FL',eventid:10,episodeid:1,iscurrent:'true',alertlevel:'Orange',name:'Fixture flood',fromdate:'2027-01-01T00:00:00',todate:'2027-01-03T00:00:00',datemodified:'2027-01-02T00:00:00',country:'Fixture country'}},
    {type:'Feature',geometry:polygon,properties:{eventtype:'FL',eventid:11,episodeid:1,iscurrent:'false',alertlevel:'Red',name:'Old',fromdate:'2027-01-01T00:00:00',todate:'2027-01-03T00:00:00',datemodified:'2027-01-02T00:00:00'}},
    {type:'Feature',geometry:polygon,properties:{eventtype:'FL',eventid:12,episodeid:1,iscurrent:'true',alertlevel:'Red',name:'Expired',fromdate:'2026-12-01T00:00:00',todate:'2027-01-01T00:00:00',datemodified:'2027-01-01T00:00:00'}}
  ] };
  else if (url.startsWith('https://www.dwd.de/')) return { state:'refused', retryAt:now+60_000,notice:'Fixture unavailable' };
  else throw Error('Unexpected external read '+url);
  return { state, nextReadAt:now+60_000, answer:{status:200,contentType:request.json?'application/json':'application/xml',fetchedAt:at,body:typeof body==='string'?body:JSON.stringify(body)} };
}, new AbortController().signal, now);
const us = results.sources.find(row => row.id === 'us-nws')!;
assert.deepEqual([us.state, us.count, us.unmapped], ['ready',2,1]);
assert.equal(results.sources.find(row => row.id === 'ca-eccc')?.state, 'stale');
const nz = results.sources.find(row => row.id === 'nz-nema')!;
assert.deepEqual([nz.state, nz.partial, nz.count, nz.unmapped], ['ready',true,2,1]);
assert.deepEqual(results.alerts.features.filter(row => row.properties.sourceId === 'nz-nema').map(row => row.properties.title).sort(), ['Synthetic emergency area-only','Synthetic emergency new']);
assert.deepEqual(results.alerts.features.find(row=>row.properties.title==='Synthetic emergency new')?.geometry, {type:'MultiPolygon',coordinates:[polygon.coordinates]});
assert.equal(results.sources.find(row => row.id === 'nz-metservice')?.count, 0);
assert.equal(results.sources.find(row => row.id === 'de-dwd')?.state, 'unavailable');
assert.equal(results.sources.find(row => row.id === 'il-home-front')?.state, 'unavailable');
assert.equal(results.sources.find(row => row.id === 'il-home-front')?.url, 'https://www.oref.org.il/heb/alerts-history');
assert.deepEqual(results.sources.filter(row => row.kind === 'hazard-assessment').map(row=>[row.id,row.count]), [['gdacs',1]]);
const hazard = results.alerts.features.find(row => row.properties.sourceId === 'gdacs')!;
assert.equal(hazard.properties.kind, 'hazard-assessment');
assert.match(hazard.properties.locationBasis!, /representative event point/);
assert.equal(hazard.properties.expiresAt, '2027-01-03T00:00:00.000Z');
console.log('Civilian alerts: provider geometry, source coverage, withdrawal, exercises/private notices, stale and unavailable snapshots passed.');
