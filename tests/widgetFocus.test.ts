import assert from 'node:assert/strict';
import { readWidgetMapFocus } from '../src/features/world-map/runtime/widgetFocus';
assert.deepEqual(readWidgetMapFocus({ lat: 0, lng: 0, title: 'Origin' }), { lat: 0, lng: 0, title: 'Origin' });
for (const value of [null, {}, { lat: '', lng: 1 }, { lat: Infinity, lng: 1 }, { lat: 91, lng: 1 }, { lat: 1, lng: 181 }]) assert.equal(readWidgetMapFocus(value), null);
console.log('Widget focus keeps valid zero coordinates and rejects malformed/out-of-range values.');
