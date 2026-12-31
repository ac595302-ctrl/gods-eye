/** One country, one Unified Memory record, whichever registry admits it first (World Bank country list, GeoNames
 * countryInfo, and any later producer). The record's canonical key is its ISO 3166-1 alpha-3 code. Registry IDs
 * (GeoNames ID, World Bank code) are identifiers on that same record, never a second record. A name is never used.
 *
 * - An official ISO 3166-1 alpha-3 code: `registry:iso3166_1_alpha3:<ISO3>`.
 * - A user-assigned code that the registries share (Kosovo, XKX, used by the World Bank, GeoNames and the EU): one shared
 *   key, `registry:country_user_assigned:<code>`. It is not presented as an ISO code.
 * - No code at all (the World Bank's Channel Islands, CHI): the registry's own key, `registry:<registry>:<code>`.
 * Regions, cities and other places keep their registry keys. No server imports: UI and server use the same rule. */

export const COUNTRY_KEY_CONTRACT = 'country-identity/v1';
/** User-assigned alpha-3 codes in shared use, with their alpha-2 form. */
export const USER_ASSIGNED_COUNTRY_CODES: Readonly<Record<string, { alpha2: string; name: string }>> = Object.freeze({ XKX: { alpha2: 'XK', name: 'Kosovo' } });

export type CountryCode = { kind: 'iso'; alpha3: string } | { kind: 'user_assigned'; alpha3: string } | { kind: 'registry'; registry: string; code: string };

/** `alpha3` is the code the registry gives as alpha-3, or null when it gives none (or gives one that is its own). */
export function countryCode(input: { alpha3: string | null | undefined; registry: string; code: string }): CountryCode {
  const alpha3 = String(input.alpha3 || '').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(alpha3)) return USER_ASSIGNED_COUNTRY_CODES[alpha3] ? { kind: 'user_assigned', alpha3 } : { kind: 'iso', alpha3 };
  const registry = String(input.registry || '').trim().toLowerCase(), code = String(input.code || '').trim();
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(registry) || !code || code.length > 40) throw Error('A country needs an alpha-3 code or a registry code.');
  return { kind: 'registry', registry, code };
}

export function countryCanonicalKey(code: CountryCode) {
  return code.kind === 'iso' ? `registry:iso3166_1_alpha3:${code.alpha3}`
    : code.kind === 'user_assigned' ? `registry:country_user_assigned:${code.alpha3}`
    : `registry:${code.registry}:${code.code}`;
}

/** The code identifiers a country record carries for its code (registry IDs are added by each registry). */
export function countryCodeIdentifiers(code: CountryCode, alpha2?: string | null): Record<string, string> {
  if (code.kind === 'iso') return { iso3166_1_alpha3: code.alpha3, ...(alpha2 && /^[A-Z]{2}$/.test(alpha2) ? { iso3166_1: alpha2 } : {}) };
  if (code.kind === 'user_assigned') return { country_user_assigned: code.alpha3 };
  return {};
}
