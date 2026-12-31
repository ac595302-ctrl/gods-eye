import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {sceneProgramSource} from '../src/features/ask-ai/runtime/sceneProgram';
import {WORLD_RELIEF_URL,WORLD_RELIEF_DATA_URL_LIMIT} from '../src/features/world-map/contracts/basemap';
const manifest=JSON.parse(fs.readFileSync('public/assets/world-map/natural-earth-relief.manifest.json','utf8'));
const bytes=fs.readFileSync('public'+WORLD_RELIEF_URL);
assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),manifest.assetSha256);
assert.ok(bytes.length<=260_000);assert.equal(bytes.readUInt16BE(0),0xffd8);
let dimensions:number[]|undefined;
for(let cursor=2;cursor<bytes.length;){
  assert.equal(bytes[cursor++],0xff);while(bytes[cursor]===0xff)cursor++;const marker=bytes[cursor++];
  if(marker===0xd9||marker===0xda)break;
  const length=bytes.readUInt16BE(cursor);
  if([0xc0,0xc1,0xc2].includes(marker)){dimensions=[bytes.readUInt16BE(cursor+5),bytes.readUInt16BE(cursor+3)];break;}
  cursor+=length;
}
assert.deepEqual(dimensions,[2048,1024]);assert.deepEqual(dimensions,manifest.packagedDimensions);
const [dx,, ,dy,x,y]=manifest.worldFile;
assert.ok(Math.abs((x-dx/2)+180)<1e-9&&Math.abs((y-dy/2)-90)<1e-9);
assert.ok(Math.abs(dx*manifest.originalDimensions[0]-360)<1e-8&&Math.abs(dy*manifest.originalDimensions[1]+180)<1e-8,'Original world file is full-world equirectangular, matching the 720×360 vector coordinates');
const dataUrl='data:image/jpeg;base64,'+bytes.toString('base64');assert.ok(dataUrl.length<WORLD_RELIEF_DATA_URL_LIMIT);
const program=sceneProgramSource('return {html:"<svg><g data-scene-world-relief></g></svg>",state:{}};',[],'map',{},null,{worldReliefDataUrl:dataUrl});
assert.match(program,/"worldRelief":true/);assert.doesNotMatch(program,/base64|\/9j\//,'Bitmap bytes/URLs never enter model computation');
assert.match(manifest.purpose,/Not live imagery/);
console.log('Packaged public-domain relief: exact hash, bounded JPEG dimensions, unchanged geographic registration, metadata-only computation.');
