const path = require('node:path');

/** The trackpad's light tap (touch/tap.m). `ready()` reads the native part once, while the app starts: 1 to 3 ms, but
 * 185 ms the first time after an install, when macOS checks the new file (measured 24 Dec 2026); nobody waits then. A
 * tap takes 0.03 ms. A system or a build without the part does nothing. `step`: a control reached a step. `done`: work that the person started has
 * ended. `stop`: it did not end well, or something was refused. At most one tap in 40 ms, so a fast slider does not buzz. */
const PATTERN = { step: 1, done: 0, stop: 2 };
function trackpad(folder, { platform = process.platform, now = Date.now, load = file => { const part = { exports: {} }; process.dlopen(part, file); return part.exports; } } = {}) {
  let native, last = 0;
  const ready = () => { if (native === undefined && platform === 'darwin') { try { native = load(path.join(folder, 'touch.node')); } catch { native = null; } } };
  const tap = kind => {
    if (platform !== 'darwin' || !Object.hasOwn(PATTERN, kind)) return false;
    const at = now();
    if (at - last < 40) return false;
    last = at;
    ready();
    if (typeof native !== 'function') return false;
    try { native(PATTERN[kind]); return true; } catch { return false; }
  };
  return Object.assign(tap, { ready });
}
module.exports = { trackpad };
