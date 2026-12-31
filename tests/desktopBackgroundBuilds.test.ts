import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createBackgroundBuilds, quitQuestion } = createRequire(import.meta.url)('../desktop/backgroundBuilds.cjs');

/** Quit while a Neural Map Build works (21 December 2026). No Electron here: the shell's part is wired in desktop/main.cjs. */
assert.equal(quitQuestion({}), null, 'nothing runs, nothing is asked');
assert.deepEqual(quitQuestion({ names: ['Export (Report Studio)'] }).actions, ['stay', 'finish', 'quit']);
const one = quitQuestion({ running: 1 });
assert.deepEqual(one.buttons, ['Stay', 'Finish in the background, then quit', 'Quit now']);
assert.match(one.detail, /The result waits in its map\..*continue it at the next start/s);
assert.match(quitQuestion({ running: 2, names: ['Export (Report Studio)'] }).detail, /^Export \(Report Studio\)/);
assert.deepEqual(quitQuestion({ running: 1, kept: false }).actions, ['stay', 'quit'], 'a Build that is not stored cannot finish without the app');
assert.deepEqual(quitQuestion({ running: 1, windows: false }).buttons, ['Keep finishing', 'Quit now']);

const posts: any[] = [], notes: any[] = [], waits: Array<() => void> = []; let awake = 0, quits = 0, windows = 1;
const builds = createBackgroundBuilds({ post: (message: unknown) => posts.push(message), keepAwake: () => { awake++; return () => { awake--; }; }, notify: (note: unknown) => notes.push(note), quit: () => { quits++; }, hasWindow: () => windows > 0, wait: (done: () => void) => waits.push(done) });
assert.equal(builds.begin(), false, 'without a Build the last window ends the app');
builds.receive({ type: 'builds', running: 1, kept: true });
builds.receive({ type: 'build-ended', title: 'Your Build is ready', body: 'Bridge.' }); assert.equal(notes.length, 0, 'an open window tells it itself');
windows = 0; assert.equal(builds.begin(true), true); assert.equal(builds.begin(true), true); assert.equal(awake, 1); assert.equal(notes.length, 0, 'the person chose it');
assert.deepEqual(posts, [{ type: 'builds-finish', wait: true }]);
// The person opens a window again: the app stays after the Build.
windows = 1; builds.cancel(); assert.equal(awake, 0); assert.deepEqual(posts.at(-1), { type: 'builds-finish', wait: false });
builds.receive({ type: 'builds-idle' }); assert.equal(waits.length, 0);
// The last window closed without a question: the app says that it goes on.
windows = 0; builds.begin(); assert.equal(notes.length, 1); assert.match(notes[0].title + notes[0].body, /goes on.*ends by itself when it is done/); notes.length = 0;
builds.receive({ type: 'build-ended', title: 'Your Build is ready', body: 'Bridge. It waits in its map.' }); builds.receive({ type: 'builds', running: 0, kept: true }); builds.receive({ type: 'builds-idle' });
assert.equal(notes.length, 1); assert.equal(quits, 0); waits[0](); assert.equal(quits, 1); assert.equal(awake, 0);
builds.receive({ type: 'builds', running: 1, kept: false }); assert.equal(builds.begin(), false, 'a Build that is not stored does not run on without a window');
builds.receive(undefined); builds.receive({ type: 'other' });
console.log('Quit while a Build works: the question, finishing without a window, and coming back passed.');
