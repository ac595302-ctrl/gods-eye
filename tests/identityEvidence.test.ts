import assert from 'node:assert/strict';
import { identityEvidence, identityRuleStrength } from '../src/features/unified-memory/ui/entities/identityEvidence';

// The review queue explains each pair in plain words and never presents the rule score as a probability.
const base = { leftLabel: 'Northwind Holdings', rightLabel: 'Northwind Holdings plc', leftType: 'organization', rightType: 'organization' };
assert.deepEqual(identityEvidence({ ...base, features: { sharedIdentifiers: ['wikidata:Q900001'], compatibleType: true } }).map((line) => [line.text, line.weight]),
  [['Same wikidata identifier (Q900001)', 'strong']], 'the shared type is not repeated when stronger evidence exists');
assert.equal(identityEvidence({ ...base, features: { compatibleType: true } })[0].text, 'Both are organization records');
const person = identityEvidence({ leftLabel: 'John Smith', rightLabel: 'John Smith', leftType: 'person', rightType: 'person', features: { exactNormalizedName: true, compatibleType: true } });
assert.equal(person[0].weight, 'weak', 'a shared person name is weak evidence (namesakes are common)');
assert.match(person[0].text, /share a name/);
assert.equal(identityEvidence({ ...base, features: { aliasMatch: true } })[0].text, 'One name is a recorded alias of the other');
assert.equal(identityEvidence({ ...base, leftType: 'x', rightType: 'y', features: {} })[0].text, 'Matched by the deterministic name rule');
assert.equal(identityRuleStrength(0.99), 'Strong'); assert.equal(identityRuleStrength(0.72), 'Moderate'); assert.equal(identityRuleStrength(0.62), 'Weak');
import('../src/features/unified-memory/ui/entities/identityEvidence').then(({ readablePublisher }) => {
  assert.equal(readablePublisher('help-net-security'), 'Help Net Security');
  assert.equal(readablePublisher('motogp-com'), 'motogp.com');
  assert.equal(readablePublisher('bbc-news'), 'BBC News');
  assert.equal(readablePublisher('npr'), 'NPR');
  assert.equal(readablePublisher('unknown-publisher'), 'the same publisher');
  assert.match(identityEvidence({ ...base, features: { sameArticle: true, publisher: 'help-net-security' } })[0].text, /from Help Net Security, received twice/);
  assert.equal(readablePublisher('wtov'), 'WTOV', 'US call signs in capitals');
console.log('identityEvidence: ok');
});
