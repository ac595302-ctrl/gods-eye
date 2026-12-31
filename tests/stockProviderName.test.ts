import assert from 'node:assert/strict';
import { providerDisplayName } from '../src/features/stock-desk/shared/providerName';

// The provider cuts its short name at about 30 characters; the full long name is shown instead (F-467).
assert.equal(providerDisplayName('Take-Two Interactive Software,', 'Take-Two Interactive Software, Inc.', 'TTWO'), 'Take-Two Interactive Software, Inc.');
// A short name that is not a cut-off start of the long name stays the short name.
assert.equal(providerDisplayName('Alphabet Inc.', 'Alphabet Inc.', 'GOOGL'), 'Alphabet Inc.');
assert.equal(providerDisplayName('Berkshire Hathaway Inc. New', 'Berkshire Hathaway Inc.', 'BRK-B'), 'Berkshire Hathaway Inc. New');
assert.equal(providerDisplayName('NVIDIA Corp', 'NVIDIA Corporation', 'NVDA'), 'NVIDIA Corporation');
// No trailing comma, even with no long name; missing names fall back.
assert.equal(providerDisplayName('Take-Two Interactive Software, ', undefined, 'TTWO'), 'Take-Two Interactive Software');
assert.equal(providerDisplayName(undefined, '  Apple   Inc. ', 'AAPL'), 'Apple Inc.');
assert.equal(providerDisplayName('', null, 'SPY'), 'SPY');
assert.equal(providerDisplayName(42, {}, ''), '');
console.log('stockProviderName: ok');
