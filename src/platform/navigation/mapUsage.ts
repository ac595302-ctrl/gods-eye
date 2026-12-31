export const MAP_USED = 'ge-world-map-used';
/** World Map drew; a later start may get it ready. */
export function noteMapUsed(now = Date.now()) { try { localStorage.setItem(MAP_USED, String(now)); } catch { /* storage is off: the map is warmed on intent only */ } }
