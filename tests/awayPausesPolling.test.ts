import assert from 'node:assert/strict';

// A browser window with the desktop shell's presence messages (desktop/main.cjs → "gods-eye-presence").
const page = Object.assign(new EventTarget(), {setTimeout, clearTimeout});
(globalThis as any).window = page;
// Looping animations as the Web Animations API gives them: a spinner (loops), a fade (runs once), a loop CSS paused (hover).
const loop = (iterations: number, playState: string) => ({playState, calls: [] as string[], effect: {getTiming: () => ({iterations})},
  pause() { this.calls.push('pause'); this.playState = 'paused'; }, play() { this.calls.push('play'); this.playState = 'running'; }});
const spinner = loop(Infinity, 'running'), fade = loop(1, 'running'), hovered = loop(Infinity, 'paused'), removed = loop(Infinity, 'running');
let animations = [spinner, fade, hovered, removed];
const documentListeners = new Map<string, Set<() => void>>();
(globalThis as any).document = {visibilityState: 'visible', hasFocus: () => true, getAnimations: () => animations,
  addEventListener(name: string, listener: () => void) { if (!documentListeners.has(name)) documentListeners.set(name, new Set()); documentListeners.get(name)!.add(listener); },
  removeEventListener(name: string, listener: () => void) { documentListeners.get(name)?.delete(listener); }};
const fire = (name: string) => { for (const listener of [...(documentListeners.get(name) || [])]) listener(); };
const {startVisibilityOwnedInterval, personIsAway} = await import('../src/utils/visibilityScheduler.ts');
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const tell = (detail: string) => page.dispatchEvent(new CustomEvent('gods-eye-presence', {detail}));

let runs = 0;
const handle = startVisibilityOwnedInterval(() => { runs += 1; }, 20);
try {
  await wait(120);
  assert.ok(runs >= 3, 'polls while the person is here');
  tell('away');
  assert.equal(personIsAway(), true);
  assert.deepEqual([spinner.calls, fade.calls, hovered.calls, removed.calls], [['pause'], [], [], ['pause']], 'only running loops hold');
  removed.playState = 'idle';
  // A spinner that a refresh shows while the person is away is held as soon as it starts.
  const late = loop(Infinity, 'running'); animations = [spinner, fade, hovered, late];
  fire('animationstart');
  assert.deepEqual([late.calls, spinner.calls], [['pause'], ['pause']], 'a loop that starts while away holds; one already held is not paused twice');
  animations = [spinner, fade, hovered];
  const atAway = runs;
  await wait(250);
  assert.equal(runs, atAway, 'no poll at all while the person is away, although the window is visible and focused');
  tell('present');
  assert.deepEqual([spinner.calls, removed.calls], [['pause', 'play'], ['pause']], 'held loops go on at once; a loop whose element left stays gone');
  assert.equal(hovered.calls.length, 0, 'a loop CSS paused is left to CSS');
  assert.deepEqual(late.calls, ['pause', 'play'], 'the late loop goes on too');
  fire('animationstart');
  assert.deepEqual(spinner.calls, ['pause', 'play'], 'after coming back, a new loop is not held');
  await wait(2_000);
  assert.ok(runs > atAway, 'the shell saying "present" brings polling back after a short spread');
  tell('away');
  const again = runs;
  await wait(150);
  assert.equal(runs, again);
  page.dispatchEvent(new Event('keydown'));
  assert.equal(personIsAway(), false, 'input in the window ends away at once');
  await wait(2_000);
  assert.ok(runs > again, 'and polling comes back');
} finally { handle.stop(); }
console.log('Away pauses visibility-owned polling and looping animations in a visible, focused window; "present" or input brings them back.');
