import assert from 'node:assert/strict';
import {keepsDeskEvidence,keepsDeskWorksheets,noteDeskWithdrawal} from '../src/shared/deskWithdrawal';
const reference={version:2 as const,kind:'sheet' as const,elementId:'tab',documentId:'doc',
  permit:'00000000-1111-4111-8111-222222222222',sealed:'s'.repeat(120),until:Date.now()+120000};
assert.equal(keepsDeskWorksheets([{graphReference:reference}],[{}]),false);
assert.equal(keepsDeskWorksheets([{graphReference:reference}],[{graphReference:{...reference}}]),true);
assert.equal(keepsDeskEvidence([reference],[{...reference,elementId:'copied'}]),false);
assert.equal(keepsDeskEvidence([{...reference,version:1}],[]),true);
assert.equal(keepsDeskEvidence([{...reference,until:0}],[]),true);
noteDeskWithdrawal(reference);
assert.equal(keepsDeskEvidence([reference],[]),true);
console.log('Desk reference removal interlock passed');
