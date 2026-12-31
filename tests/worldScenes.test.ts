import assert from 'node:assert/strict';
import { captureWorldScene, validWorldScene, inspectWorldScenes, readWorldScenes, writeWorldScenes, mutateWorldScenes, commitWorldScenes, worldSceneRestoreState, restoreWorldSceneLayers, compareWorldScenes, WORLD_SCENE_KEY } from '../src/features/world-map/ui/worldScenes';
const values = new Map<string, string>();
const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) };
const scene = captureWorldScene('Test view', { camera: { lat: 0, lng: 0, range: 18000 }, layers: { newsWorld: true, weatherTimeline: false, gmailEvidence: true, unknownPrivateLayer: true }, cameras: [{ id: 'camera', name: 'Public camera', lat: 1, lng: 2, provider: 'Public DOT', image: 'https://photos.example.test/camera.jpg', video: 'https://photos.example.test/camera.mp4?accessToken=private', sourceUrl: 'https://photos.example.test/source' }] });
assert.equal(scene.layers.gmailEvidence, undefined);
assert.equal(scene.layers.unknownPrivateLayer, undefined);
assert.equal(scene.cameras[0].video, undefined, 'credential-bearing URLs are never persisted');
writeWorldScenes(storage, [scene]);
assert.deepEqual(readWorldScenes(storage), [scene]);
const restored = restoreWorldSceneLayers(scene, { gmailEvidence: false, newsWorld: false, weatherTimeline: true });
assert.equal(restored.gmailEvidence, false);
assert.equal(restored.newsWorld, true);
assert.equal(restored.weatherTimeline, false);
assert.equal(restoreWorldSceneLayers(scene, { gmailEvidence: true }).gmailEvidence, true, 'restoring public views does not change private grant visibility');
const attributed = captureWorldScene('International cameras', { camera: null, layers: { trafficSingaporeCams: true }, cameras: [
  { id: 'singapore-lta-2702', providerId: 'singapore-lta', name: 'LTA 2702', lat: 1.45, lng: 103.77, provider: 'LTA', image: '/api/public-traffic-camera-media?provider=singapore-lta&cameraId=2702', status: 'published', observedAt: '2026-12-30T20:00:01Z', sourceUrl: 'https://data.gov.sg/datasets/example', licenseUrl: 'https://developers.data.gov.sg/open-data-licence' },
  { id: 'hk-island-H123', name: 'Hong Kong camera', lat: 22.29, lng: 114.18, provider: 'Hong Kong Government · Transport Department', image: 'https://tdcctv.data.one.gov.hk/H123.JPG', licenseUrl: 'https://data.gov.hk/en/terms-and-conditions' },
  { id: 'finland-digitraffic-C0150301', name: 'Finland camera', lat: 60, lng: 23.9, provider: 'Fintraffic', image: 'https://weathercam.digitraffic.fi/C0150301.jpg', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' },
  { id: 'txdot:IH35', name: 'Texas camera', lat: 30, lng: -97, provider: 'TxDOT', status: 'Device Online', txdot: { icdId: 'IH35 @ 6th', districtCode: 'AUS' } },
  { id: 'ca-d4-1', name: 'Caltrans camera', lat: 37, lng: -122, provider: 'Caltrans', image: 'https://cwwp2.dot.ca.gov/image/current.jpg', history: [{ url: 'https://cwwp2.dot.ca.gov/image/previous.jpg', minutesAgo: 60 }, { url: 'https://arbitrary.example.test/photo.jpg', minutesAgo: 120 }] },
] });
const received = validWorldScene(JSON.parse(JSON.stringify(attributed)))!;
assert.deepEqual(received, attributed, 'canonical saved view retains its additional camera fields exactly');
const restoredCameras = worldSceneRestoreState(received, {}).cameras;
assert.equal(restoredCameras[0].providerId, 'singapore-lta');
assert.equal(restoredCameras[0].image, attributed.cameras[0].image);
assert.deepEqual(restoredCameras[0], attributed.cameras[0]);
assert.equal(restoredCameras[1].providerId, 'hk-island');
assert.equal(restoredCameras[1].licenseUrl, 'https://data.gov.hk/en/terms-and-conditions');
assert.equal(restoredCameras[2].licenseUrl, 'https://creativecommons.org/licenses/by/4.0/');
assert.deepEqual(restoredCameras[3].txdot, { icdId: 'IH35 @ 6th', districtCode: 'AUS' });
assert.equal(restoredCameras[4].history!.length, 1, 'retains only supported earlier picture references');
assert.ok(restoredCameras[4].history![0].url.startsWith('/api/public-traffic-camera-media?url='));
const legacyScene = { ...attributed, cameras: [{ id: 'ca-d4-old', name: 'Legacy Caltrans', lat: 37, lng: -122,
  provider: 'Caltrans', image: 'https://cwwp2.dot.ca.gov/image/current.jpg' }] };
assert.deepEqual(validWorldScene(legacyScene), legacyScene, 'legacy stored record retains exact revision bytes');
assert.equal(worldSceneRestoreState(legacyScene, {}).cameras[0].providerId, 'ca-d4');
assert.ok(worldSceneRestoreState(legacyScene, {}).cameras[0].image?.startsWith('/api/public-traffic-camera-media?url='));
const oldExternal = { ...legacyScene, cameras: [{ ...legacyScene.cameras[0], image: 'https://arbitrary.example.test/photo.jpg' }] };
assert.ok(validWorldScene(oldExternal), 'older public view remains readable');
assert.equal(worldSceneRestoreState(oldExternal, {}).cameras[0].image, undefined, 'unsupported external photo does not reopen');
const other = captureWorldScene('Other view', { camera: { lat: 2, lng: 3, range:18000 }, layers: { newsWorld: false }, cameras: [] });
const comparison = compareWorldScenes(scene, other);
assert.ok(comparison.layers.includes('newsWorld'));
assert.equal(comparison.cameraChanged, true);
assert.equal(comparison.cameraCardsChanged, true);
const original = values.get(WORLD_SCENE_KEY);
assert.throws(() => writeWorldScenes(storage, [scene, scene]), /distinct IDs/);
assert.throws(() => writeWorldScenes(storage, [{ ...scene, cameras: [{ ...scene.cameras[0], image: 'https://photos.example.test/a?apiKey=fixture' }] }]), /Invalid camera/);
assert.equal(values.get(WORLD_SCENE_KEY), original, 'invalid local writes cannot replace readable views');
for(const unsafe of ['https://photos.example.test/a.png#access_token=fixture','https://photos.example.test/a.png?user=fixture&pass=fixture','https://fixture:private@photos.example.test/a.png','https://photos.example.test/a.png?redirect=https%3A%2F%2Fphotos.example.test%2Fa%23access_token%3Dfixture']) {
 const captured=captureWorldScene('Safe',{camera:null,layers:{},cameras:[{...scene.cameras[0],image:unsafe}]});assert.equal(captured.cameras[0].image,undefined);
}
assert.deepEqual(worldSceneRestoreState(other,{newsWorld:true}).conditionLocation,{lat:2,lng:3},'conditions use restored location immediately before camera flight');
mutateWorldScenes(storage,current=>[other,...current]);
const newest=captureWorldScene('Third',{camera:null,layers:{},cameras:[]});
mutateWorldScenes(storage,current=>[newest,...current]);
assert.deepEqual(readWorldScenes(storage).map(item=>item.id),[newest.id,other.id,scene.id],'stale writers merge fresh durable list');
mutateWorldScenes(storage,current=>current.filter(item=>item.id!==other.id));assert.equal(readWorldScenes(storage).length,2);
values.set(WORLD_SCENE_KEY,original!);
const wide={...other,camera:{lat:2,lng:3,range:20000000}};assert.equal(worldSceneRestoreState(wide,{}).conditionLocation,null,'wide views do not request city providers');
const leaf='https://photos.example.test/a?access_token=fixture',middle='https://photos.example.test/b?url='+encodeURIComponent(leaf),outer='https://photos.example.test/c?url='+encodeURIComponent(middle);
assert.equal(captureWorldScene('nested',{camera:null,layers:{},cameras:[{...scene.cameras[0],image:outer}]}).cameras[0].image,undefined);
let queue=Promise.resolve();const locks={request:(_name:string,fn:()=>unknown)=>{const next=queue.then(fn);queue=next.then(()=>undefined,()=>undefined);return next;}} as unknown as Pick<LockManager,'request'>;
await Promise.all([commitWorldScenes(storage,current=>[other,...current],locks),commitWorldScenes(storage,current=>[newest,...current],locks)]);
assert.equal(readWorldScenes(storage).length,3,'cooperating concurrent writers are serialized under one Web Lock');
await assert.rejects(commitWorldScenes(storage,current=>current,undefined),/cannot safely/);
values.set(WORLD_SCENE_KEY,original!);
assert.throws(() => writeWorldScenes({ setItem: () => { throw Error('Quota exceeded'); } }, [scene, other]), /Quota/);
assert.equal(values.get(WORLD_SCENE_KEY), original, 'failed save does not replace durable data');
for (const bad of [{ ...scene, layers: { gmailEvidence: true } }, { ...scene, camera: { lat: NaN, lng: 0 } }, { ...scene, cameras: [{ ...scene.cameras[0], image: 'https://localhost/private' }] }]) {
    values.set(WORLD_SCENE_KEY, JSON.stringify([bad]));
    assert.throws(() => readWorldScenes(storage));
}
values.set(WORLD_SCENE_KEY, 'broken original');
assert.throws(() => readWorldScenes(storage));
assert.equal(values.get(WORLD_SCENE_KEY), 'broken original', 'unreadable storage remains untouched');
values.set(WORLD_SCENE_KEY, '');
assert.throws(() => mutateWorldScenes(storage, () => [newest]), /preserved/);
assert.equal(values.get(WORLD_SCENE_KEY), '', 'a malformed empty string is not a missing list');
values.set(WORLD_SCENE_KEY, original!);
assert.throws(() => mutateWorldScenes(storage, current => {
    writeWorldScenes(storage, [other]);
    return [newest, ...current];
}), /another window/);
assert.deepEqual(readWorldScenes(storage), [other], 'a non-cooperating write during a mutation wins over the stale draft');
const historical = JSON.stringify([other, { ...scene, cameras: [{ ...scene.cameras[0],
  image: 'https://photos.example.test/old?redirect=%2Fread%3Faccess_token%3Dsynthetic' }] }]);
values.set(WORLD_SCENE_KEY, historical);
assert.deepEqual(inspectWorldScenes(storage), { scenes: [other], unsupported: 1 });
assert.throws(() => mutateWorldScenes(storage, current => [newest, ...current]), /preserved/);
assert.equal(values.get(WORLD_SCENE_KEY), historical, 'read-only recovery does not rewrite legacy data or expose its unsafe link');
console.log('Explicit public view capture/restore/compare, private-layer exclusion, URL safety, zero and storage preservation passed.');
