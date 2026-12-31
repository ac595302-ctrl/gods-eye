import assert from 'node:assert/strict';
import { BoundedJsonTtlCache } from '../src/platform/cache/server/boundedJsonTtlCache';
const cache=new BoundedJsonTtlCache<unknown>({maxEntries:4,maxBytes:128});
assert.equal(cache.set('map',{images:new Map([['image','x'.repeat(1000000)]])},60000),false,'Map contents must count, not serialize as an empty object');
assert.equal(cache.set('set',new Set(['x'.repeat(1000)]),60000),false);
assert.equal(cache.set('bytes',new ArrayBuffer(1000),60000),false);
assert.equal(cache.set('small',new Map([['id','image.jpg']]),20),true);
await new Promise(resolve=>setTimeout(resolve,45));
// Inspect retention before stats()/get() could prune on demand.
assert.equal((cache as any).entries.size,0,'expiry releases payload without another cache consumer');
assert.equal((cache as any).expiryTimer,undefined,'empty cache owns no background timer');
assert.equal(cache.set('fresh',{title:'complete'},1000),true);cache.clear();
assert.equal((cache as any).expiryTimer,undefined);
console.log('Collection byte accounting and idle expiry preserve fresh values while bounding retained payloads.');
