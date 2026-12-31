// Neural Map Builds run in the backend, so they can go on without a window (21 December 2026). The backend says how many
// run and whether they are stored; this keeps the app alive without a window until the last one is done, then ends it.
// Nothing here runs while no Build does.

/** The question before Quit. `names` is other work of the windows (it stops with them); null: nothing to ask. */
function quitQuestion({ names = [], running = 0, kept = true, windows = true }) {
  const builds = running === 1 ? 'A Neural Map Build is still running' : `${running} Neural Map Builds are still running`;
  const its = running === 1 ? 'its map' : 'their maps', one = running === 1;
  const stops = names.length ? `${names.join('\n')}\n\n` : '';
  if (!running) {
    if (!names.length || !windows) return null;
    return { buttons: ['Stay', 'Finish in the background, then quit', 'Quit now'], actions: ['stay', 'finish', 'quit'], message: names.length === 1 ? 'This work is still running' : `${names.length} pieces of work are still running`,
      detail: `${names.join('\n')}\n\nIn the background, the windows go and the app ends by itself when ${names.length === 1 ? 'it is' : 'they are'} done. Quit now stops ${names.length === 1 ? 'it' : 'them'}.` };
  }
  if (!kept) return { buttons: ['Stay', 'Quit now'], actions: ['stay', 'quit'], message: builds, detail: `${stops}This computer had no room to store ${one ? 'it' : 'them'}, so quitting loses ${one ? 'it' : 'them'}. Make room and wait until ${one ? 'it is' : 'they are'} done.` };
  const later = `Quit now interrupts ${one ? 'it' : 'them'}: what arrived is kept, and you can continue ${one ? 'it' : 'them'} at the next start.`;
  if (!windows) return { buttons: ['Keep finishing', 'Quit now'], actions: ['stay', 'quit'], message: `${builds} in the background`, detail: `The app ends by itself when ${one ? 'it is' : 'they are'} done. ${later}` };
  return { buttons: ['Stay', 'Finish in the background, then quit', 'Quit now'], actions: ['stay', 'finish', 'quit'], message: builds,
    detail: `${stops}In the background, the windows close and the app ends by itself when ${one ? 'it is' : 'they are'} done. The result waits in ${its}.\n\n${later}` };
}

/** `post` tells the backend, `keepAwake` stops the system from suspending the app and returns its release, `notify` shows a
 * system notification, `quit` ends the app. */
function createBackgroundBuilds({ post, keepAwake, notify, quit, hasWindow, wait = setTimeout }) {
  let running = 0, kept = true, finishing = false, release;
  const stop = () => { finishing = false; release?.(); release = undefined; };
  return {
    get running() { return running; },
    get kept() { return kept; },
    get finishing() { return finishing; },
    /** The last window closed. True: the app stays until the Builds are done. `asked`: the person chose it in the question
     * before Quit; without that a notification says why the app is still there. */
    begin(asked = false) {
      if (finishing) return true;
      if (!running || !kept) return false;
      finishing = true; release = keepAwake();
      post({ type: 'builds-finish', wait: true });
      if (!asked) notify({ title: running === 1 ? 'Your Build goes on' : 'Your Builds go on', body: `The app ends by itself when ${running === 1 ? 'it is' : 'they are'} done. Open the app again to watch.` });
      return true;
    },
    /** A window is open again: the app stays when the Builds are done. */
    cancel() { if (!finishing) return; stop(); post({ type: 'builds-finish', wait: false }); },
    dispose: stop,
    /** A message of the backend; others are not for this. */
    receive(message) {
      if (message?.type === 'builds') { running = Math.max(0, Number(message.running) || 0); kept = message.kept !== false; return; }
      // An open window tells it itself (src/features/neural-map/runtime/buildJobs.ts).
      if (message?.type === 'build-ended' && !hasWindow() && typeof message.title === 'string') { notify({ title: message.title.slice(0, 160), body: String(message.body || '').slice(0, 400) }); return; }
      if (message?.type === 'builds-idle' && finishing) {
        // A moment for the notification to reach the system. A window that opens in between keeps the app.
        wait(() => { if (!finishing) return; stop(); quit(); }, 1500);
      }
    },
  };
}
module.exports = { createBackgroundBuilds, quitQuestion };
