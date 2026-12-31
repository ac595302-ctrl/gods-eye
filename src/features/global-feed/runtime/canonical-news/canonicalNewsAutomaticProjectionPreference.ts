export const CANONICAL_NEWS_AUTOMATIC_PROJECTION_STORAGE_KEY = 'gods-eye:canonical-news:auto-project:v1';
const CHANGE_EVENT = 'gods-eye:canonical-news:auto-project-change';

export function parseCanonicalNewsAutomaticProjectionPreference(value: string | null | undefined): boolean {
  if (value === '0' || value === 'false' || value === 'off') return false;
  return true;
}

export function readCanonicalNewsAutomaticProjectionPreference(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return parseCanonicalNewsAutomaticProjectionPreference(
      window.localStorage.getItem(CANONICAL_NEWS_AUTOMATIC_PROJECTION_STORAGE_KEY),
    );
  } catch {
    return true;
  }
}

export function writeCanonicalNewsAutomaticProjectionPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CANONICAL_NEWS_AUTOMATIC_PROJECTION_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // The default-on policy still applies when local storage is unavailable.
  }
  window.dispatchEvent(new window.CustomEvent(CHANGE_EVENT, { detail: { enabled } }));
}

export function subscribeCanonicalNewsAutomaticProjectionPreference(
  listener: (enabled: boolean) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key !== CANONICAL_NEWS_AUTOMATIC_PROJECTION_STORAGE_KEY) return;
    listener(parseCanonicalNewsAutomaticProjectionPreference(event.newValue));
  };
  const onChange = (event: Event) => {
    const enabled = (event as CustomEvent<{ enabled?: unknown }>).detail?.enabled;
    listener(typeof enabled === 'boolean' ? enabled : readCanonicalNewsAutomaticProjectionPreference());
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}
