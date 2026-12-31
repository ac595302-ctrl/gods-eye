// Where a Stock Desk instrument's mark comes from (owner, 18 Dec 2026: the asset header showed a grey tile with the
// ticker where the company logo belongs).
//
// Order: an icon kept in the app (public/asset-identities), then the company's own site. The site is the one the profile
// provider reported for the instrument, else a short built-in list. Its icon is read through the app's site-icon cache
// (/api/news/publisher-mark/:host), so the page makes no request to another server and gets the icon the site itself
// declares. An instrument with no known site keeps its whole ticker as text; no logo service is asked.
//
// The remembered sites are a bounded UI projection: 600 symbols, oldest dropped, kept in this profile's local storage and
// rebuilt from /api/profile each time an asset opens. They hold no research data and no provider is asked for a list row.

import { bundledAssetIdentityUrl } from '../../../../shared/bundledAssetIdentity';

const builtInSites: Record<string, string> = { TSLA: 'tesla.com', AAPL: 'apple.com', NVDA: 'nvidia.com', MSFT: 'www.microsoft.com', META: 'about.meta.com',
  AMZN: 'amazon.com', GOOGL: 'abc.xyz', GOOG: 'abc.xyz', NFLX: 'netflix.com', AMD: 'amd.com', INTC: 'intel.com', JPM: 'jpmorganchase.com',
  BAC: 'bankofamerica.com', WMT: 'walmart.com', DIS: 'thewaltdisneycompany.com', KO: 'coca-colacompany.com', SPY: 'ssga.com', QQQ: 'invesco.com', DIA: 'ssga.com' };

export const ASSET_SITES_KEY = 'ge.stockDesk.assetSites.v1';
export const ASSET_SITES_MAX = 600;
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

type SiteStore = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStore = (): SiteStore | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

/** The host of a company website as the provider wrote it, or '' when it is not a plain public https/http site name. */
export function assetSiteHost(website?: string): string {
  try {
    const text = String(website || '').trim();
    if (!text) return '';
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    return HOST.test(host) && !/^\d+(\.\d+){3}$/.test(host) ? host : '';
  } catch { return ''; }
}

let loadedFrom: SiteStore | null | undefined;
let sites = new Map<string, string>();
function known(store: SiteStore | null): Map<string, string> {
  if (loadedFrom === store) return sites;
  loadedFrom = store; sites = new Map();
  try {
    const raw: unknown = JSON.parse(store?.getItem(ASSET_SITES_KEY) || '[]');
    if (Array.isArray(raw)) for (const entry of raw.slice(-ASSET_SITES_MAX)) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'string') continue;
      const symbol = entry[0].toUpperCase(), host = assetSiteHost(entry[1]);
      if (/^[A-Z0-9.^=-]{1,20}$/.test(symbol) && host) sites.set(symbol, host);
    }
  } catch { /* an unreadable list is rebuilt as assets open */ }
  return sites;
}

/** Keep the site the profile provider reported for an instrument, so its list rows show the same mark as its header. */
export function rememberAssetSite(symbol: string, website?: string, store: SiteStore | null = defaultStore()): boolean {
  const key = String(symbol || '').trim().toUpperCase(), host = assetSiteHost(website);
  if (!host || !/^[A-Z0-9.^=-]{1,20}$/.test(key)) return false;
  const map = known(store);
  if (map.get(key) === host) return false;
  map.delete(key); map.set(key, host);
  while (map.size > ASSET_SITES_MAX) map.delete(map.keys().next().value as string);
  try { store?.setItem(ASSET_SITES_KEY, JSON.stringify([...map])); } catch { /* storage full or off: the mark still shows this session */ }
  return true;
}

/** The address of an instrument's mark inside this app, or '' when it has no kept icon and no known company site. */
export function assetIdentityUrl(symbol: string, website?: string, store: SiteStore | null = defaultStore()): string {
  const key = String(symbol || '').trim().toUpperCase();
  const local = bundledAssetIdentityUrl(key);
  if (local) return local;
  const host = assetSiteHost(website) || known(store).get(key) || builtInSites[key] || '';
  return host ? `/api/news/publisher-mark/${encodeURIComponent(host)}` : '';
}
