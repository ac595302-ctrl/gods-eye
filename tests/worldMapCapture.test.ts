import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { mapPictureRestrictions } from '../src/features/world-map/ui/mapCapturePrivacy';
import {createRequire} from 'node:module';
import {mapCaptureRecord,saveMapCapture,captureMapArea,confirmMapCapture,snapRect,MAP_CAPTURE_FEATURE} from '../src/features/world-map/ui/mapCapture';
import {setMemoryContributionBlocks} from '../src/platform/memory/adapter/memoryAdapterGate';
import {APP_MEMORY_RECORD_TYPES} from '../src/shared/memoryRecordContracts';

// World Map picture (news program pass 4). SYNTHETIC pixels and records only; no network, no desktop window.
const {captureArea}=createRequire(import.meta.url)('../desktop/capture.cjs');

// The desktop side copies only the window's own pixels inside the requested rectangle, scaled by the page zoom.
assert.deepEqual(captureArea({x:10,y:20,width:300,height:200},0.9,{width:1000,height:800}),{x:9,y:18,width:270,height:180});
assert.deepEqual(captureArea({x:-50,y:-10,width:2000,height:900},1,{width:1000,height:800}),{x:0,y:0,width:1000,height:800},'clipped to the window');
assert.throws(()=>captureArea({x:0,y:0,width:'a',height:10},1,{width:100,height:100}),/finite rectangle/);
assert.throws(()=>captureArea({x:0,y:0,width:8,height:8},1,{width:100,height:100}),/too small/);
assert.throws(()=>captureArea(null,1,{width:100,height:100}),/finite rectangle/);

// The record is saved work under the World Map prefix: camera, look, public layers, attribution, and the original.
assert.ok(MAP_CAPTURE_FEATURE.startsWith('world-map-'));
assert.equal(APP_MEMORY_RECORD_TYPES.map_capture.label,'Map capture');
const view={camera:{lat:51.9244,lng:4.4777,range:12000},layers:['Ports','Ship tracks'],look:'Realistic'};
const record=mapCaptureRecord('map-capture:1',view,{width:1600,height:900,fileName:'world-map.png'},{id:'orig-9',sha256:'1'.repeat(64),bytes:42},Date.UTC(2026,11,5,6,7));
assert.equal(record.item.type,'map_capture');
assert.equal(record.item.content.title,'World Map view, 51.924, 4.478 (2026-12-05 06:07 UTC)');
assert.match(record.item.content.description,/camera at 51\.9244, 4\.4777 at 12 km, Realistic look, 1600×900 pixels\. Data layers on: Ports, Ship tracks\./);
assert.match(record.item.content.description,/not evidence about the place/);
assert.match(record.item.content.description,/attribution is part of the picture/);
assert.equal(record.item.content.originalId,'orig-9');
assert.equal(record.options.memory.record,'map_capture');
assert.match(mapCaptureRecord('x',{camera:null,layers:[],look:'Night'},{width:20,height:20,fileName:'f.png'},{id:'o',sha256:'',bytes:1}).item.content.description,/unknown camera position, Night look.*No data layers were on\./);

// Saving: one original, one record; "saved" only once Memory confirms the record, and a declined write is an error.
const writes:any[]=[];let uploads=0;
function testPng(width: number, height: number) {
  const chunk = (name: string, data: Buffer) => {
    const payload = Buffer.concat([Buffer.from(name), data]);
    const length = Buffer.alloc(4), crc = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(payload));
    return Buffer.concat([length, payload, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  return new Uint8Array(Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}
const pixels = testPng(1600, 900);
const picture = { blob: new Blob([pixels], { type: 'image/png' }), width: 1600, height: 900 };
const deps={retain:async(file:File)=>{uploads++;assert.equal(file.type,'image/png');assert.match(file.name,/^world-map-2026-12-05-06-07-00\.png$/);return {id:'orig-1',name:file.name,mimeType:'image/png',bytes:pixels.length,sha256:createHash('sha256').update(pixels).digest('hex'),createdAt:''};},
  write:{write:async(plan:any)=>{writes.push(plan);return {status:'queued'};},retainOriginal:async()=>{throw Error('unused');}},now:()=>Date.UTC(2026,11,5,6,7),waitMs:0};
const signal=new AbortController().signal;
const pending=await saveMapCapture(picture,view,signal,{...deps,find:async()=>null});
assert.ok('pending' in pending,'queued is not saved');
const done=await saveMapCapture(picture,view,signal,{...deps,find:async(sourceId)=>({recordId:'rec-7',sourceId,namespace:'n',title:'t'})});
assert.equal('recordId' in done&&done.recordId,'rec-7');
assert.equal(uploads,2);
assert.equal(writes.at(-1).packet.metadata.originalId,'orig-1');
await assert.rejects(saveMapCapture(picture,view,signal,{...deps,write:{write:async()=>({status:'working-state',reason:'World Map contributions are off'}),retainOriginal:async()=>{throw Error('unused');}}}),/Memory did not accept the map picture: World Map contributions are off/);

// Check the original queue item again without another upload. Never accept a foreign source.
const retry = await confirmMapCapture(pending, signal, {waitMs:0,find:async()=>({recordId:'rec-8',sourceId:'other',namespace:'n',title:'t'})});
assert.ok('pending' in retry);
const confirmed = await confirmMapCapture(pending,signal,{waitMs:0,find:async sourceId=>({recordId:'rec-9',sourceId,namespace:'n',title:'t'})});
assert.equal('recordId' in confirmed && confirmed.recordId, 'rec-9');
assert.ok(!('pending' in confirmed),'a confirmation clears the pending status');
assert.equal(uploads,3);
setMemoryContributionBlocks(new Map([['world-map','Saving disabled']]));
try {
  await assert.rejects(saveMapCapture(picture,view,signal,deps), /Saving disabled/);
  assert.equal(uploads,3,'an off switch blocks retention before the upload');
} finally { setMemoryContributionBlocks(new Map()); }
await assert.rejects(saveMapCapture(picture,view,AbortSignal.abort(),deps), /aborted/i);
assert.equal(uploads,3);
await assert.rejects(saveMapCapture(picture,view,signal,{...deps,write:{...deps.write,write:async()=>({status:'superseded'})}}),/did not accept/);

const crop = mapCaptureRecord('map-capture:2',{...view,frame:'9:16',hidePanels:true,mapTime:'2026-12-22T11:30:00.000Z'},
  {width:900,height:1600,fileName:'crop.png'},{id:'test',bytes:42,sha256:'b'.repeat(64)});
assert.equal(crop.item.content.hidePanels,true);
assert.equal(crop.item.content.frame,'9:16');
assert.match(crop.item.content.description,/replay time 2026-12-22/);
assert.match(crop.item.content.attribution,/attribution is part of the picture/);
assert.deepEqual(snapRect({left:10,top:20,width:1800,height:1600},'9:16'),{left:460,top:20,width:900,height:1600});

// Native image.getSize may be in points. Read the actual pixel dimensions from the PNG.
let header = pixels;
const top={};
let desktopCalls=0;
const host={innerWidth:1000,innerHeight:900,desktopCapture:{capture:async(rect:unknown)=>{
  desktopCalls++;
  assert.deepEqual(rect,{x:100,y:225,width:800,height:450});
  return {png:header,width:800,height:450};
}}};
const element={isConnected:true,ownerDocument:{hidden:false,defaultView:host,elementFromPoint:()=>top},
  contains:(value:unknown)=>value===top,getBoundingClientRect:()=>({left:100,top:50,width:800,height:800})};
const native=await captureMapArea(element as unknown as HTMLElement,'16:9');
assert.deepEqual([native.width,native.height],[1600,900]);
element.ownerDocument.elementFromPoint=()=>({});
await assert.rejects(captureMapArea(element as unknown as HTMLElement,'16:9'),/other windows/);
assert.equal(desktopCalls,1,'an obscuring window prevents capture');
element.ownerDocument.elementFromPoint=()=>top;
header = pixels.slice(0, 33);
await assert.rejects(captureMapArea(element as unknown as HTMLElement, '16:9'), /incomplete/);
header = pixels.slice();
new DataView(header.buffer).setUint32(16, 40000);
await assert.rejects(captureMapArea(element as unknown as HTMLElement,'16:9'),/too large/);

// An edited, uncentred selection sends CSS coordinates verbatim. The
// compositor may return a Retina PNG with twice the dimensions.
const exactRegion = { left: 147.25, top: 189.5, width: 320, height: 200 };
const exactPng = testPng(640, 400);
let exactCalls = 0;
const exactHost = { ...host, desktopCapture: { capture: async (rect: unknown) => {
  ++exactCalls;
  assert.deepEqual(rect, { x: 147.25, y: 189.5, width: 320, height: 200 });
  return { png: exactPng };
} } };
const exactElement = { ...element, ownerDocument: { ...element.ownerDocument, defaultView: exactHost } };
const exactPicture = await captureMapArea(exactElement as unknown as HTMLElement, exactRegion);
assert.deepEqual([exactPicture.width, exactPicture.height], [640, 400]);
await assert.rejects(captureMapArea(exactElement as unknown as HTMLElement, { ...exactRegion, left: 90 }), /whole map into view/);
assert.equal(exactCalls, 1);
const frameRegion = { bounds: { width: 800, height: 800 }, rect: { ...exactRegion, left: 47.25, top: 139.5 } };
const edited = mapCaptureRecord('map-capture:edited', { ...view, frame: 'selection', frameRegion },
  { width: 640, height: 400, fileName: 'edited.png' }, { id: 'test', bytes: 42, sha256: 'b'.repeat(64) });
assert.deepEqual(edited.item.content.frameRegion, frameRegion);
assert.match(edited.item.content.description, /Selected frame/);
const beforeInvalidCapture = uploads;
await assert.rejects(saveMapCapture(picture, { ...view, frame: 'selection', frameRegion }, signal, deps), /selected frame/);
assert.equal(uploads, beforeInvalidCapture, 'invalid framing fails before retaining the original');

await assert.rejects(saveMapCapture(picture, view, signal, {
  ...deps, retain: async file => ({ ...await deps.retain(file), sha256: '0'.repeat(64) }),
}), /does not match/);
await assert.rejects(saveMapCapture({ ...picture, width: 17 }, view, signal, deps), /dimensions/);
const reused = { ...native, capturedAt: deps.now() };
const delivery = { ...deps, find: async () => null };
const first = await saveMapCapture(reused, view, signal, delivery);
const second = await saveMapCapture(reused, view, signal, delivery);
assert.equal(first.sourceId, second.sourceId, 'a retry cannot create a second Memory item');

const publicMap = { privateLayers: [], memory: false, connections: false, table: false, points: [], active: {}, emailInFeed: false, cards: [] };
assert.equal(mapPictureRestrictions(publicMap), undefined);
const openSky = { id:'aviation:abc123', layerId:'aviation', source:'OpenSky' };
assert.match(mapPictureRestrictions({ ...publicMap, openSkyLayer:true })!, /OpenSky observations/);
assert.match(mapPictureRestrictions({ ...publicMap, selection:openSky })!, /OpenSky observations/);
assert.match(mapPictureRestrictions({ ...publicMap, cards:[{info:openSky}] })!, /OpenSky observations/);
assert.equal(mapPictureRestrictions({ ...publicMap, selection:{...openSky,source:'ADSB.lol (regional)'} }), undefined);
assert.match(mapPictureRestrictions({ ...publicMap, temporaryBuilding: true })!, /close.*temporary building/i);
assert.equal(mapPictureRestrictions({ ...publicMap, temporaryBuilding: false }), undefined);
assert.match(mapPictureRestrictions({ ...publicMap, temporaryGraph: true })!, /remove.*temporary Neural Map/i);
assert.equal(mapPictureRestrictions({ ...publicMap, temporaryGraph: false }), undefined);
assert.match(mapPictureRestrictions({ ...publicMap, selection: { objectId: 'memory-only' } })!, /record/i);
assert.match(mapPictureRestrictions({ ...publicMap, cards: [{ info: { newsGeoPoint: { privateSourceType: 'email' } as any } }] })!, /private email/);
assert.match(mapPictureRestrictions({ ...publicMap, connections: true })!, /connection/);
assert.match(mapPictureRestrictions({ ...publicMap, table: true })!, /data layer/);

// In a browser (no desktop bridge) the button says so instead of saving a blank picture.
(globalThis as any).window={};
await assert.rejects(captureMapArea({getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})} as any),/need the desktop app/);
console.log('world map capture: desktop area, record, save and browser refusal pass');
