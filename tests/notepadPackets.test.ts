import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildNotepadAppContextPayload,
  buildNotepadIntelPendingContext,
  buildNotepadMemoryInput,
  notepadMarkdownForNote,
  notepadPictureFiles,
} from '../src/features/notepad/runtime/notepadPackets';
import type { NotepadNote } from '../src/store/useNotepadStore';

const dataUrl = `data:image/png;base64,${Buffer.from('fake-image-bytes').toString('base64')}`;
const note: NotepadNote = {
  id: 'note_test',
  kind: 'note',
  title: 'Screenshot lead',
  body: 'Observed a claim in a social screenshot. Verify before using.',
  tags: ['osint', 'screenshot'],
  attachments: [{
    id: 'att_1',
    name: 'lead.png',
    mimeType: 'image/png',
    size: 16,
    dataUrl,
    width: 512,
    height: 512,
    note: 'Contains a visible claim that needs verification.',
    createdAt: Date.now(),
  }],
  sourceRefs: [{ source: 'manual-note', title: 'field capture', createdAt: Date.now() }],
  pinned: false,
  completed: false,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  lastMemoryId: null,
};

const markdown = notepadMarkdownForNote(note);
assert.match(markdown, /# Screenshot lead/);
assert.match(markdown, /lead\.png/);
assert.match(markdown, /manual-note/);

const appContext = buildNotepadAppContextPayload(note);
assert.equal(appContext.attachments[0].name, 'lead.png');
assert.equal('dataUrl' in appContext.attachments[0], false, 'broad app context must not include raw image bytes');
assert.equal(JSON.stringify(appContext).includes(Buffer.from('fake-image-bytes').toString('base64')), false);

const pendingIntel = buildNotepadIntelPendingContext(note);
assert.equal(pendingIntel.scope, 'feature');
assert.equal(pendingIntel.source, 'Notepad');
assert.equal(JSON.stringify(pendingIntel).includes(Buffer.from('fake-image-bytes').toString('base64')), false, 'the text entry of a handoff has no room for pictures');
// The pictures go beside it as whole files, up to the seven that fit with the note itself.
const pictures = notepadPictureFiles(note);
assert.deepEqual(pictures.map(file => [file.name, file.type]), [['lead.png', 'image/png']]);
assert.equal(Buffer.from(await pictures[0].arrayBuffer()).toString(), 'fake-image-bytes');
assert.equal(notepadPictureFiles({ ...note, attachments: Array.from({ length: 10 }, (_, index) => ({ ...note.attachments[0], id: `att_${index}` })) }).length, 7);
assert.deepEqual(notepadPictureFiles({ ...note, attachments: [{ ...note.attachments[0], dataUrl: '', stored: true }] }), [], 'a picture that is not read yet is not sent empty');
assert.match(pendingIntel.prompt, /Separate observations from assumptions/);

const memoryInput = buildNotepadMemoryInput(note);
assert.equal(memoryInput.layer, 'project_private');
assert.equal(memoryInput.containsAuthenticatedContent, false);
assert.ok(memoryInput.tags?.includes('notepad'));

const goal: NotepadNote = {
  ...note,
  id: 'goal_test',
  kind: 'goal',
  title: 'Verify the lead',
  completed: true,
};
assert.match(notepadMarkdownForNote(goal), /Status: Completed/);
assert.equal(buildNotepadAppContextPayload(goal).kind, 'goal');
assert.ok(buildNotepadMemoryInput(goal).tags?.includes('completed'));

const intelPageSource = fs.readFileSync(path.resolve('src/features/intel-search/ui/index.tsx'), 'utf8');
assert.match(intelPageSource, /data-module-state="foundation"/);
assert.match(intelPageSource, /data-runtime-authority="host-research-gateway"/);
assert.doesNotMatch(intelPageSource, /readIntelPendingContext|targetImages/);

const intelBridgeSource = fs.readFileSync(path.resolve('src/features/intel-search/runtime/execution/intelSearchBridge.ts'), 'utf8');
assert.match(intelBridgeSource, /targetImages\?: Array<\{ name\?: string; base64: string; mimeType: string \}>/);
assert.doesNotMatch(intelBridgeSource, /target_images/);

console.log('Notepad packet tests passed.');
