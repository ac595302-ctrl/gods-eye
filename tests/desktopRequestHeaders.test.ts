import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { desktopRequestHeaders } = createRequire(import.meta.url)('../desktop/policy.cjs');
const options = { webContentsId: 7, origin:'http://127.0.0.1:3467', token:'private-fixture-capability', alive:true };
const details = { webContentsId:7, requestHeaders:{ Accept:'application/json', 'X-Gods-Eye-Desktop':'untrusted' }, frame:{ parent:null, url:options.origin+'/dashboard' } };
assert.equal(desktopRequestHeaders(details, options)['x-gods-eye-desktop'], options.token);
assert.equal(details.requestHeaders['X-Gods-Eye-Desktop'],'untrusted', 'Do not mutate Electron-owned input.');
for(const input of [
  { ...details, webContentsId:8 }, { ...details, frame:null },
  { ...details, frame:{ parent:{}, url:options.origin } },
  { ...details, frame:{ parent:null, url:'https://remote.example' } },
  { ...details, get frame(){ throw new TypeError('Object has been destroyed'); } },
  { ...details, frame:{ get parent(){ throw new TypeError('Object has been destroyed'); }, url:options.origin } },
]) assert.deepEqual(desktopRequestHeaders(input, options),{ Accept:'application/json' });
assert.deepEqual(desktopRequestHeaders(details,{...options,alive:false}),{Accept:'application/json'});
console.log('Late/destroyed-frame requests fail closed without dereferencing the window or leaking capabilities.');
