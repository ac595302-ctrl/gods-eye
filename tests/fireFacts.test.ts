import assert from 'node:assert/strict';
import { fireFacts } from '../src/shared/fireFacts';

// The map's fire card said "Threat level HIGH" for a hot detection, and "FRP: 0" for a power the source did not give.
const hot = fireFacts({ confidence: 'h', frp: 82.4, acqDate: '2026-12-22', acqTime: 930, source: 'VIIRS_SNPP' });
assert.equal(hot.summary, 'A satellite measured heat here that can be a fire. Seen 2026-12-22 09:30 UTC. Fire radiative power: 82.4 MW.');
assert.deepEqual(hot.spots, ['NASA FIRMS', 'VIIRS_SNPP', 'High confidence']);
const bare = fireFacts({});
assert.equal(bare.summary, 'A satellite measured heat here that can be a fire.', 'a missing value stays missing');
assert.deepEqual(bare.spots, ['NASA FIRMS']);
assert.deepEqual(fireFacts({ confidence: 74, frp: 0, instrument: 'MODIS' }), { summary: 'A satellite measured heat here that can be a fire. Fire radiative power: 0 MW.', spots: ['NASA FIRMS', 'MODIS', '74% confidence'] });
console.log('A fire detection says what its source says.');
