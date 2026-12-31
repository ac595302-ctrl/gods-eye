import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createTrafficCameraRuntime } from '../src/features/world-map/server/cameras/runtime';
import { readLimitedJson, readLimitedArrayBuffer } from '../src/features/article-reader/server/networkHelpers';
import { pictureCodec } from '../src/platform/media/server/smallPicture';
import { activePublicCameraProviders, MAP_LAYER_DEFAULTS } from '../src/features/world-map/ui/layerRegistry';

assert.equal(MAP_LAYER_DEFAULTS.trafficFinlandCams, false);
assert.equal(MAP_LAYER_DEFAULTS.trafficHongKongCams, false);
assert.equal(MAP_LAYER_DEFAULTS.trafficSingaporeCams, false);
assert.deepEqual(activePublicCameraProviders({ trafficHongKongCams: true, trafficSingaporeCams: true, trafficFinlandCams: true }, true),
  ['finland-digitraffic', 'hk-island', 'hk-kowloon', 'hk-new-territories', 'singapore-lta']);
assert.equal(activePublicCameraProviders({ trafficCaliforniaCams: true }, true).length, 12);

const sharp = pictureCodec();
assert.ok(sharp, 'the packaged raster codec is available for this provider test');
const jpeg = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#527496' } }).jpeg().toBuffer();
const hkHeader = 'key\tregion\tdistrict\tdescription\teasting\tnorthing\tlatitude\tlongitude\turl';
const hkRows = [
  'H123\tHong Kong Island\tCentral\tHarbour road\t800000\t800000\t22.29\t114.18\thttps://tdcctv.data.one.gov.hk/H123.JPG',
  'K234\tKowloon\tKowloon City\tKowloon road\t800000\t800000\t22.31\t114.18\thttps://tdcctv.data.one.gov.hk/K234.JPG',
  'N345\tNew Territories\tSha Tin\tRiver road\t800000\t800000\t22.40\t114.18\thttps://tdcctv.data.one.gov.hk/N345.JPG',
  'BAD\tNew Territories\tSha Tin\tInvalid position\t800000\t800000\t\t114.18\thttps://tdcctv.data.one.gov.hk/BAD.JPG',
];
const singaporeImage = 'https://images.data.gov.sg/api/traffic-images/2026/12/8ab-1.jpg';
let hongKongReads = 0, singaporeReads = 0, finlandReads = 0;
const runtime = createTrafficCameraRuntime({ getEnv: name => name === 'ONTARIO_511_API_KEY' ? 'test-only' : '',
  readLimitedJson, readLimitedArrayBuffer,
  safeExternalFetch: async url => {
    let response: Response;
    if (url.includes('Traffic_Camera_Locations_En.csv')) {
      hongKongReads++;
      response = new Response(Buffer.from('\ufeff\ufeff' + [hkHeader, ...hkRows].join('\r\n'), 'utf16le'));
    } else if (url.includes('/api/weathercam/v1/stations')) {
      finlandReads++;
      response = Response.json(finlandReads === 1 ? { error: 'temporary upstream malformed response' } : {
        features: [
          { geometry: { coordinates: [23.9, 60.0, 0] }, properties: { id: 'C01503', name: 'kt51_Inkoo', collectionStatus: 'GATHERING', presets: [{ id: 'C0150301', inCollection: true }] } },
          { geometry: { coordinates: [23.9, 60.0, 0] }, properties: { id: 'C01504', collectionStatus: 'GATHERING', presets: [{ id: 'C0150401', inCollection: false }] } },
          { geometry: { coordinates: [23.9, null, 0] }, properties: { id: 'C01505', collectionStatus: 'GATHERING', presets: [{ id: 'C0150501', inCollection: true }] } },
        ],
      });
    } else if (url.startsWith('https://api.data.gov.sg/')) {
      singaporeReads++;
      response = Response.json({ items: [{ timestamp: '2026-12-30T20:00:00Z', cameras: [
        { camera_id: '2702', timestamp: '2026-12-30T20:00:01Z', image: singaporeImage, location: { latitude: 1.45, longitude: 103.77 } },
        { camera_id: '2703', timestamp: '2026-12-30T20:00:01Z', image: 'https://unknown.example/image.jpg', location: { latitude: 1.46, longitude: 103.77 } },
      ] }] });
    } else if (url.includes('web.seattle.gov/Travelers')) response = Response.json({ Features: [{
      PointCoordinate: [47.65, -122.33],
      Cameras: [{ Id: 'local', Description: 'Seattle street', ImageUrl: 'local.jpg', Type: 'sdot' }, { Id: 'highway', Description: 'Washington freeway', ImageUrl: 'highway.jpg', Type: 'wsdot' }],
    }] });
    else if (url.includes('FeatureServer')) response = Response.json({ features: [{ attributes: { OBJECTID_1: 1, ID: '1215', LATITUDE: 29.1, LONGITUDE: -82.1, DESCRIPT: 'I-75', IMAGE: 'https://images-dis.divas.cloud/DGI/chan-9422_h.jpg', TIMESTAMP: '07/20/2026 8:09:58 PM' } }] });
    else if (url.includes('cctvStatusD09.json')) response = Response.json({ data: [
      { cctv: { index: '1', location: { latitude: '37.6', longitude: '-119.0', locationName: 'Offline listed camera' }, inService: 'false' } },
      { cctv: { index: '2', location: { latitude: '37.6', longitude: '-119.0', locationName: 'In service' }, inService: 'true', recordTimestamp: { recordDate: '2019-01-01', recordTime: '00:00:00' }, imageData: { static: { currentImageURL: 'https://cwwp2.dot.ca.gov/data/d9/cctv/image/valid.jpg' } } } },
    ] });
    else if (url.includes('511on.ca/api/')) response = Response.json([{ Id: 455, Latitude: 43.99, Longitude: -78.69, Location: 'Highway 407', Views: [{ Url: 'https://511on.ca/map/Cctv/815', Status: 'Enabled' }] }]);
    else if (url === singaporeImage) response = new Response(jpeg, { headers: { 'content-type': 'application/octet-stream' } });
    else if (url.endsWith('/invalid.jpg')) response = new Response('not a JPEG', { headers: { 'content-type': 'image/jpeg' } });
    else if (url.endsWith('/svg.jpg')) response = new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'content-type': 'image/svg+xml' } });
    else response = new Response(jpeg, { headers: { 'content-type': 'image/jpeg', 'last-modified': 'Wed, 30 Dec 2026 20:00:00 GMT' } });
    return { response, finalUrl: url };
  },
});
const app = express();
const guard: express.RequestHandler = (_req, _res, next) => next();
runtime.register(app, { expensiveApiLimiter: guard, requireSensitiveRead: guard });
const server = http.createServer(app);
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + (server.address() as any).port;
const inventory = async (providers: string, limit = 10) => (await fetch(origin + '/api/public-traffic-cameras?providers=' + providers + '&limit=' + limit)).json();
const media = (path: string) => fetch(origin + path);
try {
  const hk = await inventory('hk-island,hk-kowloon,hk-new-territories');
  assert.equal(hongKongReads, 1, 'three regional layers share one official catalogue load');
  assert.equal(hk.cameras.length, 3, 'blank coordinate is rejected');
  assert.ok(hk.cameras.every((camera: any) => camera.licenseUrl.includes('data.gov.hk')));
  const finlandFailure = await inventory('finland-digitraffic');
  assert.equal(finlandFailure.providers[0].status, 'error', 'bad provider packet is a failed read');
  const finland = await inventory('finland-digitraffic');
  assert.equal(finlandReads, 2, 'retry reaches the source after malformed JSON shape');
  assert.equal(finland.cameras.length, 1);
  assert.equal(finland.cameras[0].rawImageUrl, 'https://weathercam.digitraffic.fi/C0150301.jpg');
  const singapore = await inventory('singapore-lta');
  assert.equal(singapore.cameras.length, 1);
  assert.equal(singapore.cameras[0].rawImageUrl, singaporeImage);
  assert.equal(singapore.cameras[0].imageUrl, '/api/public-traffic-camera-media?provider=singapore-lta&cameraId=2702');
  const current = await media(singapore.cameras[0].imageUrl);
  assert.equal(current.status, 200);
  assert.equal(current.headers.get('content-type'), 'image/jpeg', 'LTA octet-stream is verified and served as JPEG');
  assert.equal(current.headers.get('last-modified'), 'Wed, 30 Dec 2026 20:00:01 GMT', 'source timestamp survives media proxy');
  assert.deepEqual(new Uint8Array(await current.arrayBuffer()), new Uint8Array(jpeg));
  assert.equal(singaporeReads, 1, 'pin reopen shares bounded current inventory');
  assert.equal((await media('/api/public-traffic-camera-media?provider=singapore-lta&cameraId=8888')).status, 404);
  const seattle = await inventory('seattle-north');
  assert.equal(seattle.cameras.length, 2);
  assert.equal(seattle.cameras.find((camera: any) => camera.id.endsWith('-highway')).rawImageUrl, 'https://images.wsdot.wa.gov/nw/highway.jpg');
  assert.match(seattle.cameras.find((camera: any) => camera.id.endsWith('-highway')).providerLabel, /WSDOT/);
  const florida = await inventory('fl511');
  assert.equal(florida.cameras[0].lastUpdated, undefined, 'an inventory timestamp cannot be treated as the current image time');
  assert.equal((await media(florida.cameras[0].imageUrl)).status, 200, 'current Florida media host is allowed');
  const california = await inventory('ca-d9', 1);
  assert.equal(california.cameras[0].id, 'ca-d9-2', 'in-service picture precedes offline record when bounded');
  assert.equal(california.cameras[0].lastUpdated, undefined);
  const ontario = await inventory('on511');
  assert.equal(ontario.cameras[0].rawImageUrl, 'https://511on.ca/map/Cctv/815', 'documented 511 view is available as an image candidate');
  for (const url of ['https://cctv.austinmobility.io/image/invalid.jpg', 'https://cctv.austinmobility.io/image/svg.jpg']) {
    assert.equal((await media('/api/public-traffic-camera-media?url=' + encodeURIComponent(url))).status, 415);
  }
  for (const url of ['https://images.wsdot.wa.gov/private.jpg', 'https://tdcctv.data.one.gov.hk/other/path.jpg', 'https://images.data.gov.sg/private.jpg', 'https://511on.ca/admin', 'https://user:pass@tdcctv.data.one.gov.hk/H123.JPG']) {
    assert.equal((await media('/api/public-traffic-camera-media?url=' + encodeURIComponent(url))).status, 400);
  }
} finally {
  runtime.clearCaches();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
console.log('Official international inventory, credential gate, current Singapore pictures, media format and provider retry passed.');
