/** Every page of another site shows dark (owner, 23 Dec 2026). A site with its own dark look is asked for it, as the
 * system setting does; the browser's own dark mode draws the others. Both last as long as the guest. */
function darkGuest(contents) {
  try { if (!contents.debugger.isAttached()) contents.debugger.attach('1.3'); } catch { return; }
  const ask = (name, input) => contents.debugger.sendCommand(name, input).catch(() => {});
  void ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  void ask('Emulation.setAutoDarkModeOverride', { enabled: true });
}
module.exports = { darkGuest };
