import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Two session windows (owner, 6 Dec 2026): the desktop token reaches the top frame of every app window, and only those.
const { desktopRequestHeaders } = createRequire(import.meta.url)('../desktop/policy.cjs');
const owned = new Set([7, 9]);
const options = { webContentsIds: owned, origin: 'http://127.0.0.1:3467', token: 'private-fixture-capability', alive: true };
const request = (webContentsId: number, frame: unknown = { parent: null, url: options.origin + '/dashboard' }) => ({ webContentsId, requestHeaders: { Accept: 'application/json' }, frame });
assert.equal(desktopRequestHeaders(request(7), options)['x-gods-eye-desktop'], options.token, 'the main window');
assert.equal(desktopRequestHeaders(request(9), options)['x-gods-eye-desktop'], options.token, 'a session window');
assert.deepEqual(desktopRequestHeaders(request(8), options), { Accept: 'application/json' }, 'another page');
assert.deepEqual(desktopRequestHeaders(request(9, { parent: {}, url: options.origin }), options), { Accept: 'application/json' }, 'a frame inside a session window');
owned.delete(9);
assert.deepEqual(desktopRequestHeaders(request(9), options), { Accept: 'application/json' }, 'a closed session window');

// A feature pop-out (6 Dec 2026, real OS windows): the empty page an app window draws into gets the token for its top frame
// only while it is a pop-out, and only as an empty page of the app's own origin.
const popOutIds = new Set([12]);
const withPopOuts = { ...options, popOutIds };
const blank = { parent: null, url: 'about:blank', origin: options.origin };
assert.equal(desktopRequestHeaders(request(12, blank), withPopOuts)['x-gods-eye-desktop'], options.token, 'a pop-out drawn by an app window');
assert.deepEqual(desktopRequestHeaders(request(12, { ...blank, origin: 'https://example.test' }), withPopOuts), { Accept: 'application/json' }, 'an empty page of another origin');
assert.deepEqual(desktopRequestHeaders(request(12, { parent: null, url: 'https://example.test/', origin: 'https://example.test' }), withPopOuts), { Accept: 'application/json' }, 'a pop-out that left its empty page');
assert.deepEqual(desktopRequestHeaders(request(12, { ...blank, parent: {} }), withPopOuts), { Accept: 'application/json' }, 'a frame inside a pop-out');
assert.deepEqual(desktopRequestHeaders(request(13, blank), withPopOuts), { Accept: 'application/json' }, 'an empty page that is not a pop-out');
assert.deepEqual(desktopRequestHeaders(request(12, blank), { ...withPopOuts, alive: false }), { Accept: 'application/json' }, 'after the last app window closed');
popOutIds.delete(12);
assert.deepEqual(desktopRequestHeaders(request(12, blank), withPopOuts), { Accept: 'application/json' }, 'a closed pop-out');
console.log('desktopRequestHeadersWindows: ok');
