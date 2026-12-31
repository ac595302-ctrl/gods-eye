import assert from 'node:assert/strict';
import { decodeSavedResult, parseSavedFindingLaunch } from '../src/features/tactical-tools/ui/investigate/savedFinding';

// 18 Dec 2026: a saved Tactical Tools finding opens again from Unified Files. The handoff names the record, its source,
// the saved version, the tool and the subject; anything else is refused, so a handoff never opens another payload.
const version = 'investigation-result-' + 'a'.repeat(24);
const ref = { recordId: 'wmobj_x', sourceId: 'src_x', namespace: version, tool: 'wallet', subject: 'bc1qexample' };
assert.deepEqual(parseSavedFindingLaunch({ finding: ref }), ref);
assert.equal(parseSavedFindingLaunch({ finding: { ...ref, namespace: 'market-packet' } }), null, 'only a saved finding version opens');
assert.equal(parseSavedFindingLaunch({ finding: { ...ref, tool: 'shell' } }), null, 'only a known tool');
assert.equal(parseSavedFindingLaunch({ finding: { ...ref, subject: '' } }), null);
assert.equal(parseSavedFindingLaunch({ pictures: [] }), null, 'another feature’s handoff is not a finding');
assert.equal(parseSavedFindingLaunch(null), null);

const result = { tool: 'wallet', subject: 'bc1qexample', title: 'Wallet bc1qexample', summary: 'A wallet.', retrievedAt: '2026-12-18T09:00:00Z', sections: [], sources: [], failed: [], entities: [], links: [], extra: null };
assert.deepEqual(decodeSavedResult(result), result);
assert.equal(decodeSavedResult({ ...result, sections: undefined }), null, 'a result without its parts is not drawn');
assert.equal(decodeSavedResult({ ...result, tool: 'unknown' }), null);
assert.equal(decodeSavedResult('text'), null);
console.log('ok savedFinding');
