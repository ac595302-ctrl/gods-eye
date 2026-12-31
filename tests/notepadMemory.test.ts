import assert from 'node:assert/strict';
import { decodeNotepadRecord, readNotepadRecord } from '../src/features/notepad/runtime/notepadMemory';
import { buildNotepadAppContextPayload } from '../src/features/notepad/runtime/notepadPackets';
import { planAppMemoryWrite } from '../src/platform/memory/adapter/appDataAdapter';
import type { NotepadNote } from '../src/store/useNotepadStore';

// Notepad records read back (18 Dec 2026): the payload Save to Memory writes decodes to the same note, with its own ID,
// and names the images that were not kept. Other shapes are refused.
const note: NotepadNote = { id: 'note-123', kind: 'goal', title: 'Check the port notice', body: 'Synthetic body text.', tags: ['ports', ' '], pinned: true, completed: true,
  attachments: [{ id: 'a1', name: 'berth.png', mimeType: 'image/png', size: 2048, dataUrl: 'data:image/png;base64,AAAA', createdAt: 1 }],
  sourceRefs: [{ source: 'Port authority', title: 'Notice 12', locator: 'https://example.org/notice', createdAt: 5 }], createdAt: 10, updatedAt: 20 };
const plan = planAppMemoryWrite('notepad-notes', { id: 'item-1', scope: 'notepad-note:' + note.id, type: 'notepad-goal', timestamp: 1_765_000_000_000, content: buildNotepadAppContextPayload(note) });
if (plan.mode !== 'retained') throw Error('expected a retained plan');
const payload = JSON.parse(plan.packet.text!);
const decoded = decodeNotepadRecord(payload);
assert.ok(decoded);
assert.equal(decoded.note.id, 'note-123', 'the note keeps its own ID, so a later save updates the same record');
assert.deepEqual([decoded.note.kind, decoded.note.title, decoded.note.body, decoded.note.completed], ['goal', 'Check the port notice', 'Synthetic body text.', true]);
assert.deepEqual(decoded.note.tags, ['ports']);
assert.deepEqual(decoded.note.attachments, [], 'image bytes are not in the record');
assert.deepEqual(decoded.imagesNotKept, ['berth.png']);
assert.deepEqual(decoded.note.sourceRefs, [{ source: 'Port authority', title: 'Notice 12', locator: 'https://example.org/notice', createdAt: 5 }]);
assert.equal(decoded.savedAt, 1_765_000_000_000);
assert.equal(decoded.note.pinned, false);
assert.deepEqual(decodeNotepadRecord({ data: payload })?.note.id, 'note-123', 'the record data wrapper is read too');
assert.equal(decodeNotepadRecord({ ...payload, feature: 'files' }), null);
assert.equal(decodeNotepadRecord({ ...payload, scope: 'notepad-note:../x' }), null);
assert.equal(decodeNotepadRecord({ ...payload, content: { ...payload.content, body: 5 } }), null);
const refused = await readNotepadRecord({ recordId: 'x', sourceId: 'wm_app_data_files_1', namespace: 'p' }, undefined, { receive: async () => { throw Error('must not read'); } });
assert.equal(refused.status, 'unsupported');
console.log('Notepad Memory read-back tests passed.');
