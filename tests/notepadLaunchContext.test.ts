import assert from 'node:assert/strict';
import { formatNotepadLaunchContext } from '../src/features/notepad/ui/launchContext';

for (const empty of [undefined, null, false, 0, '', ' \n\t ', {}, [], { title: undefined }, () => undefined]) {
  assert.equal(formatNotepadLaunchContext(empty), null, 'empty launch payload cannot create a note');
}
for (const text of ['{}', '[]', '  Preserve my note\n', '0']) {
  assert.equal(formatNotepadLaunchContext(text), text, 'explicit nonempty text is preserved exactly');
}
const context = { source: 'Global Feed', title: 'Evidence', articleId: 'fixture', body: 'Source text' };
assert.equal(formatNotepadLaunchContext(context), `Context: Global Feed — Evidence\n\n\`\`\`json\n\n${JSON.stringify(context, null, 2)}\n\n\`\`\``);
assert.match(formatNotepadLaunchContext({ count: 0, accepted: false })!, /"count": 0/);
assert.match(formatNotepadLaunchContext([{}])!, /\[/, 'nonempty arrays are still legitimate payloads');
assert.match(formatNotepadLaunchContext(new Date('2026-01-01T00:00:00Z'))!, /2026-01-01/, 'no enumerable fields does not imply empty serialized context');
assert.equal(formatNotepadLaunchContext({ investigationScope: 'Shared investigation scope\nMemory record: Harbor [entity · harbor]', returnTo: { appType: 'global-feed' } }), 'Shared investigation scope\nMemory record: Harbor [entity · harbor]', 'a shared investigation scope becomes readable note text, not window metadata');
assert.equal(formatNotepadLaunchContext({ investigationScope: '  ' }), `Imported app context\n\n\`\`\`json\n\n${JSON.stringify({ investigationScope: '  ' }, null, 2)}\n\n\`\`\``, 'blank scopes keep the generic payload path');
const cyclic: Record<string, unknown> = {};
cyclic.self = cyclic;
assert.equal(formatNotepadLaunchContext(cyclic), '[object Object]', 'existing nonserializable fallback remains unchanged');
console.log('Notepad empty-launch admission and meaningful-context preservation passed.');
assert.equal(formatNotepadLaunchContext({ returnTo: { appType: 'lens', windowId: 'w1', title: 'Lens' } }), null, 'the way back to another window is not a note');
