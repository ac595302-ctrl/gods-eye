/** App types rendered inside the normal WindowManager/WindowRenderer host. */
export const VALID_RENDERED_WINDOW_APP_IDS = new Set([
  'dashboard',
  'neural-map',
  'world-map',
  'intel-search',
  'global-feed',
  'analytics',
  'flash-wire',
  'alco',
  'sports',
  'tools',
  'notepad',
  'database',
  'files',
  'timeline',
  'recycle-bin',
  'predictions',
  'alerts',
  'lens',
  'biometric',
  'dossier',
  'report-studio',
  'echo',
  'terminal',
  'add-entity',
]);

/** App types hosted by GlobalModals rather than WindowRenderer. */
export const VALID_MODAL_APP_IDS = new Set([
  'settings',
  'reader',
  'gmail-reader',
]);

/** Every app type that the client launcher can safely hand to useAppStore.openWindow. */
export const VALID_LAUNCH_APP_IDS = new Set([
  ...VALID_RENDERED_WINDOW_APP_IDS,
  ...VALID_MODAL_APP_IDS,
]);

/** Compatibility aliases used by platform-manifest validation. */
export const VALID_WINDOW_APP_IDS = VALID_RENDERED_WINDOW_APP_IDS;
export const VALID_LAUNCHABLE_APP_IDS = VALID_LAUNCH_APP_IDS;

export function normalizeWindowAppId(value: unknown): string {
  const id = String(value || '').trim().toLowerCase();
  return id === 'external-apps' ? 'flash-wire' : id === 'dossier' ? 'report-studio' : id === 'biometric' ? 'lens' : id === 'stock-desk' ? 'alco' : id;
}

export function isValidRenderedWindowAppId(value: unknown): boolean {
  const normalized = normalizeWindowAppId(value);
  return Boolean(normalized && VALID_RENDERED_WINDOW_APP_IDS.has(normalized));
}

export function isValidModalAppId(value: unknown): boolean {
  const normalized = normalizeWindowAppId(value);
  return Boolean(normalized && VALID_MODAL_APP_IDS.has(normalized));
}

export function isValidLaunchAppId(value: unknown): boolean {
  const normalized = normalizeWindowAppId(value);
  return Boolean(normalized && VALID_LAUNCH_APP_IDS.has(normalized));
}

export function isValidWindowAppId(value: unknown): boolean {
  return isValidRenderedWindowAppId(value);
}

export function isValidLaunchableAppId(value: unknown): boolean {
  const normalized = normalizeWindowAppId(value);
  return Boolean(normalized && VALID_LAUNCHABLE_APP_IDS.has(normalized));
}
