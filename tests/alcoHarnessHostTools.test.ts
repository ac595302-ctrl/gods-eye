import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchIntelSearchInvestigation } from '../src/features/intel-search/runtime/execution/intelSearchBridge';

const retiredServices = [
  'src/services/alcoModelEffectExecutor.ts',
  'src/services/alcoSearchContracts.ts',
];

for (const relativePath of retiredServices) {
  assert.equal(
    fs.existsSync(path.resolve(relativePath)),
    false,
    `${relativePath} belongs to the retired Intel Search runtime and must remain absent`,
  );
}

const updates: Array<{ status: string; detail: string }> = [];
const errors: Array<{ error: string }> = [];
const sessionId = launchIntelSearchInvestigation({
  source: 'ALCO harness retirement test',
  title: 'Retired host-tool surface',
  prompt: 'This request must fail closed while Intel Search is inactive.',
  targetImages: [{ name: 'fixture.png', base64: 'ZmFrZQ==', mimeType: 'image/png' }],
  onStatus: (update) => updates.push({ status: update.status, detail: update.detail }),
  onError: (result) => errors.push({ error: result.error }),
});

assert.match(sessionId, /^intel-search-handoff-/);
assert.equal(updates.length, 1);
assert.equal(updates[0]?.status, 'error');
assert.match(updates[0]?.detail || '', /app browser/i);
assert.deepEqual(errors, [{ error: updates[0]?.detail }]);

console.log('ALCO legacy host-tool runtime retirement boundary passed.');
