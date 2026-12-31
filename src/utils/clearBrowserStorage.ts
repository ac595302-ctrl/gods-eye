/** Clears this window's localStorage and sessionStorage and reloads (Settings → Data → Reset this window). IndexedDB keeps
 * map layouts and the Memory delivery journal (unsent changes), so those survive; server data is never touched. */
export function clearBrowserStorageAndReload() {
  localStorage.clear();
  sessionStorage.clear();
  window.location.reload();
}
