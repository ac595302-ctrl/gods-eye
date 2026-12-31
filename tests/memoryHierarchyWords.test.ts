import assert from 'node:assert/strict';
import { HIERARCHY_SCHEMES, HIERARCHY_RELATION_WORDS, groupHierarchyLinks } from '../src/shared/memoryHierarchy';

// Hierarchy wording (27 Nov 2026): a record's parents and children are listed per relation, so a grouping such as a
// World Bank income group reads "Member of", never "Part of" (owner's native check of India on the World Map).
const parents = [
  { id: 'income', scheme: 'grouping' },
  { id: 'state', scheme: 'admin' },
  { id: 'region', scheme: 'grouping' },
  { id: 'topic', scheme: 'topic_taxonomy:iptc' },
  { id: 'odd', scheme: 'not_registered' },
];
assert.deepEqual(groupHierarchyLinks(parents, 'parents').map(group => [group.label, group.links.map(link => link.id)]), [
  ['Part of', ['state']],
  ['Member of', ['income', 'region']],
  ['Classified under', ['topic']],
  ['Linked (not_registered)', ['odd']],
], 'containment first, groupings together in their given order, unknown schemes kept apart under their own name');
assert.deepEqual(groupHierarchyLinks([{ scheme: 'grouping' }, { scheme: 'admin' }, { scheme: 'placement' }], 'children').map(group => group.label),
  ['Contains', 'Located here', 'Members']);
assert.deepEqual(groupHierarchyLinks([], 'parents'), []);
for (const spec of Object.values(HIERARCHY_SCHEMES)) {
  const words = HIERARCHY_RELATION_WORDS[spec.relationType];
  assert.ok(words?.parents && words.children, `${spec.scheme} uses ${spec.relationType}, which has reader words`);
}
console.log('Hierarchy wording: parents and children are grouped per relation; groupings never read as containment.');
