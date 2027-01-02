import assert from 'node:assert/strict';
import {OFFICIAL_ALERT_DIRECTORY,searchOfficialAlertDirectory} from '../src/features/world-map/runtime/officialAlertDirectory';
assert.equal(searchOfficialAlertDirectory(' israel ')[0]?.authority,'Home Front Command');
assert.equal(searchOfficialAlertDirectory('united weather').length,2);
assert.equal(searchOfficialAlertDirectory('unlisted country').length,0);
assert.equal(new Set(OFFICIAL_ALERT_DIRECTORY.map(row=>row.url)).size,OFFICIAL_ALERT_DIRECTORY.length);
assert(OFFICIAL_ALERT_DIRECTORY.every(row=>new URL(row.url).protocol==='https:'));
console.log('Official alert directory search and links passed');
