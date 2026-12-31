import { z } from 'zod';
import { researchOutputUrl } from '../../../shared/researchOutputUrl';

/** A copied Alerts rule and the Live Geo Feed use exactly the same box, phrase boundaries
 * and public-source checks. This contract has no dependency on a window or a model. */
const latitude = z.number().finite().min(-90).max(90);
const longitude = z.number().finite().min(-180).max(180);
export const situationAreaSchema = z.object({ west: longitude, south: latitude, east: longitude, north: latitude }).strict()
  .refine(value => value.north > value.south, 'The area needs a north edge above its south edge.')
  .refine(value => value.west !== value.east && value.west - value.east !== 360, 'The area needs a nonzero width.');
export type SituationArea = z.infer<typeof situationAreaSchema>;

export function inSituationArea(point: { lat: number; lng: number }, box: SituationArea): boolean {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng) || Math.abs(point.lng) > 180 || point.lat < box.south || point.lat > box.north) return false;
  if (box.west > box.east) return point.lng >= box.west || point.lng <= box.east;
  return (point.lng >= box.west && point.lng <= box.east)
    || (Math.abs(point.lng) === 180 && (box.west === -180 || box.east === 180));
}

export function situationAreaLabel(box: SituationArea) {
  const lat = (value: number) => `${Math.abs(value).toFixed(3)}° ${value < 0 ? 'S' : 'N'}`;
  const lng = (value: number) => `${Math.abs(value).toFixed(3)}° ${value < 0 ? 'W' : 'E'}`;
  return `${lat(box.south)} to ${lat(box.north)}, ${lng(box.west)} to ${lng(box.east)}${box.west > box.east ? ' across the date line' : ''}`;
}

/** True when the text names one of the words (whole words, case ignored). No words: everything in the area counts. */
export function matchesSituationWords(text: string, words: readonly string[]): boolean {
  if (!words.length) return true;
  const normalize = (value: string) => value.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
  const haystack = ` ${normalize(text)} `;
  return words.some(word => {
    const needle = normalize(word);
    return Boolean(needle) && haystack.includes(` ${needle} `);
  });
}

/** Both a direct source and a URL inside a redirect must be safe to keep in the view and export in a report. */
export function publicViewReference(url: URL, depth = 0): boolean {
  if (depth > 4 || url.username || url.password) return false;
  const secret = /token|api.?key|signature|password|credential|secret|^(?:key|auth|authorization|auth.?code|code|sig|pass|session(?:id)?)$/i;
  // Some share links contain a relative redirect, another query in a fragment, or a twice-encoded
  // destination. Check each layer and reject ambiguous deeper encodings.
  function clean(value: string, level: number, isKey = false): boolean {
    if (level > 4 || /[\u0000-\u001f\u007f\\]/.test(value)) return false;
    if (isKey && secret.test(value.split(/[?#]/).pop()!.trim())) return false;
    if (/%[\da-f]{2}/i.test(value)) {
      try { if (!clean(decodeURIComponent(value), level + 1, isKey)) return false; }
      catch { return false; }
    }
    if (/^(?:https?:)?\/\//i.test(value)) {
      const nested = researchOutputUrl(value.startsWith('//') ? 'https:' + value : value);
      return !!nested && publicViewReference(new URL(nested), level + 1);
    }
    if (/^[a-z][\w+.-]*:\/\//i.test(value)) return false;
    if (/[?#]/.test(value)) {
      try { return publicViewReference(new URL(value, 'https://local.invalid'), level + 1); }
      catch { return false; }
    }
    return !value.includes('=') || ![...new URLSearchParams(value).keys()].some(key => secret.test(key));
  }
  for (const params of [url.searchParams, new URLSearchParams(url.hash.slice(1))]) {
    for (const [key, value] of params) {
      if (!clean(key, depth, true) || !clean(value, depth)) return false;
    }
  }
  return true;
}

export function publicSituationUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return undefined;
  const href = researchOutputUrl(value);
  return href && href.length <= 4000 && publicViewReference(new URL(href)) ? href : undefined;
}
