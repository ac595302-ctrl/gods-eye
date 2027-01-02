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
  if (url.startsWith('https://api.weather.gov/')) body = { type: 'FeatureCollection', features: [nws('https://api.weather.gov/alerts/a',{}), nws('b',{},null), nws('c',{status:'Test'}), nws('d',{messageType:'Cancel'}), nws('e',{expires:'2027-01-02T01:00:00Z'}),
    nws('expired',{expires:'2027-01-02T02:00:00Z',ends:'2027-01-02T07:00:00Z'}),
    nws('ended',{ends:'2027-01-02T01:30:00Z'}), nws('missing',{expires:null}), nws('malformed',{ends:'yesterday'}),
    nws('no-timezone',{expires:'2027-01-02T04:00:00'}), nws('bad-date',{expires:'2027-02-31T04:00:00Z'})] };
  else if (url.startsWith('https://api.weather.gc.ca/')) {
    const canada = (id:string, props:Record<string,unknown>={}) => ({type:'Feature', id, geometry:polygon,
      properties:{status_en:'issued',alert_name_en:'Snowfall',publication_datetime:'2027-01-02T00:00:00Z',validity_datetime:'2027-01-02T01:00:00Z',
        expiration_datetime:'2027-01-02T04:15:00Z',event_end_datetime:'2027-01-02T06:00:00Z',...props}});
    body = {type:'FeatureCollection', features:[
      canada('ca-1'),canada('ended',{status_en:'ended'}),canada('no-expiry',{expiration_datetime:null}),
      canada('expired',{expiration_datetime:'2027-01-02T01:30:00Z'}),canada('shortened',{event_end_datetime:'2027-01-02T01:55:00Z'}),
    ]};
    state = 'stale'; at = now - 600_000;
  }
  else if (url.endsWith('/atom/pwp')) body = `<feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`;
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
assert.equal(results.sources.find(row => row.id === 'ca-eccc')?.count, 1);
const nz = results.sources.find(row => row.id === 'nz-nema')!;
assert.deepEqual([nz.state, nz.partial, nz.count, nz.unmapped], ['ready',undefined,2,1]);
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
assert.equal(results.alerts.features.find(row => row.properties.sourceId === 'ca-eccc')?.properties.expiresAt, '2027-01-02T04:15:00.000Z');
const splitArea = '<polygon>20,10 20,11 21,11 20,10</polygon></area><area><areaDesc>Second district</areaDesc><geocode><value>123</value></geocode>';
const mixed = {
  split: cap('split','Alert',{area:splitArea}),
  empty: cap('empty','Alert',{area:'<polygon>20,10 20, 21,11 20,10</polygon>'}),
  extra: cap('extra','Alert',{area:'<polygon>20,10 20,11,12 21,11 20,10</polygon>'}),
};
const link = (id:string, date = '') => `<entry><title>${id}</title><link type="application/cap+xml" href="https://alerthub.civildefence.govt.nz/cap/${id}"/>${date ? '<updated>'+date+'</updated>' : ''}</entry>`;
async function readCap(index:string, documents:Record<string,string>) {
  let unexpected = false;
  const result = await readCivilianAlerts(async (url):Promise<FeedRead> => {
    if (url.includes('untrusted.example')) unexpected = true;
    const body = url.endsWith('/atom/pwp') ? '<feed>'+index+'</feed>' : url.startsWith('https://alerthub.civildefence.govt.nz/cap/') ? documents[url.split('/').pop()!] : null;
    if (!body) throw Error('Missing fixture');
    return {state:'fresh',nextReadAt:now+60_000,answer:{status:200,contentType:'application/xml',fetchedAt:now,body}};
  }, new AbortController().signal, now);
  assert.equal(unexpected, false);
  return {status:result.sources.find(s => s.id === 'nz-nema')!.state, rows:result.alerts.features};
}
const geometry = await readCap(Object.keys(mixed).map(id => link(id)).join(''), mixed);
assert.equal(geometry.rows.length,3);
assert(geometry.rows.every(row => row.geometry === null));
assert.match(geometry.rows[0].properties.area,/Second district/);
for (const lost of [link('Cancel'), link('Update'), link('incorrect').replace('alerthub.civildefence.govt.nz','untrusted.example'),link('withdrawn')]) {
  const missed = await readCap(link('old')+lost,{...docs,withdrawn:cap('withdrawn','Cancel')});
  assert.deepEqual(missed,{status:'unavailable',rows:[]});
}
const oldEntries = Array.from({length:25},(_,i) => link('prior'+i,'2027-01-01T20:00:00Z')).join('');
for (const malformed of [docs.cancel.replace('<scope>Public</scope>',''), docs.cancel.replace('Actual','Unknown'),
    docs.cancel.replace('Cancel','Bogus'), docs.cancel.replace('fixture,cancelled,2027-01-02T01:00:00Z','fixture,cancelled,invalid')]) {
  const result = await readCap(link('cancelled')+link('cancel'),{...docs,cancel:malformed});
  assert.deepEqual(result,{status:'unavailable',rows:[]});
}
const limited = await readCap(oldEntries+link('old','2027-01-02T01:00:00Z'),docs);
assert.deepEqual(limited.rows.map(row=>row.properties.title),['Synthetic emergency old']);
console.log('Civilian alerts: provider geometry, source coverage, withdrawal, exercises/private notices, stale and unavailable snapshots passed.');
