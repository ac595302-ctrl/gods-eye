const fs = require('node:fs');
const { isAppURL } = require('./policy.cjs');
const ZOOMS = [0.8, 0.9, 1];
// The app's look (owner, 18 Dec 2026): 'blue' is the standard look; 'dark' has no blue. Kept here so a window opens
// with the look's own background before its page has loaded.
const LOOKS = ['blue', 'dark'];
const LOOK_WINDOW = Object.freeze({
  blue: Object.freeze({ background: '#01050d', bar: '#071624', symbol: '#d5e0eb' }),
  dark: Object.freeze({ background: '#020203', bar: '#131416', symbol: '#e4e4e2' }),
});
const lookWindow = look => LOOK_WINDOW[LOOKS.includes(look) ? look : 'blue'];
function readLauncherPreferences(file) {
  try { const stat = fs.lstatSync(file); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024) return { version: 1, zoom: 0.9, look: 'blue' }; const value = JSON.parse(fs.readFileSync(file, 'utf8')); if (value.version === 1 && ZOOMS.includes(value.zoom)) return { version: 1, zoom: value.zoom, look: LOOKS.includes(value.look) ? value.look : 'blue' }; } catch {}
  return { version: 1, zoom: 0.9, look: 'blue' };
}
/** Writes the display size; the look stays as kept unless `look` names one. */
function writeLauncherPreferences(file, zoom, look) {
  if (!ZOOMS.includes(zoom)) throw Error('Choose a supported display size.');
  if (look !== undefined && !LOOKS.includes(look)) throw Error('Choose a supported look.');
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw Error('Invalid launcher preferences path.');
  const value = { version: 1, zoom, look: look === undefined ? readLauncherPreferences(file).look : look };
  const temporary = file + '.tmp-' + require('node:crypto').randomUUID();
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  return value;
}
function ownsLauncherSender(event, window, { origin, page }) {
  try {
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return false;
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return false;
    return page === 'app' && isAppURL(event.senderFrame.url, origin);
  } catch { return false; }
}
module.exports = { readLauncherPreferences, writeLauncherPreferences, ownsLauncherSender, lookWindow };
