import type { AlertDirectoryEntry } from '../../contracts/civilianAlerts';

const field = (value: unknown) => typeof value === 'string' ? value.trim().slice(0,200) : '';
/** WMO's published source index. Only its official register record links may leave
 * this parser. Never follow feed links, load logos or infer live coverage. */
export function parseAuthorityDirectory(value: unknown): AlertDirectoryEntry[] {
  if (!value || typeof value !== 'object' || !('sources' in value) || !Array.isArray(value.sources)) return [];
  const results = new Map<string, AlertDirectoryEntry>();
  for (const row of value.sources.slice(0,512)) {
    const source = row?.source;
    if (source?.sourceIsOfficial !== true || !Array.isArray(source.byLanguage)) continue;
    const url = field(source.registerUrl);
    if (!/^https:\/\/alertingauthority\.wmo\.int\/authorities\.php\?recId=\d{1,9}$/.test(url)) continue;
    const country = field(source.countryName);
    const name = field((source.byLanguage.find((item: {code?:string}) => item?.code === 'en') || source.byLanguage[0])?.name);
    const authority = name.startsWith(country + ':') ? name.slice(country.length+1).trim() : name;
    if (!country || !authority || results.has(url)) continue;
    results.set(url, {country, authority, url, scope:'WMO register', aliases:[source.authorityCountry, source.authorityAbbrev].map(field).join(' ')});
  }
  return [...results.values()].sort((a,b) => a.country.localeCompare(b.country));
}
