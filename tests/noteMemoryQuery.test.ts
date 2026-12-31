import assert from 'node:assert/strict';
import { noteMemoryQuery, useNotepadStore } from '../src/store/useNotepadStore';

const starter = useNotepadStore.getState().notes[0];
assert.equal(noteMemoryQuery(starter), '', 'the starter note asks for nothing');
assert.equal(noteMemoryQuery({ ...starter, title: 'Red Sea cables' }), 'Red Sea cables');
assert.equal(noteMemoryQuery({ ...starter, body: 'Cut near Jeddah' }), 'Intel scratchpad Cut near Jeddah');
assert.equal(noteMemoryQuery({ title: 'Untitled note', body: 'Harbour strike' }).includes('Harbour strike'), true);
assert.equal(noteMemoryQuery(null), '');
console.log('noteMemoryQuery: ok');
