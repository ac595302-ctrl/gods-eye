import { lookup } from 'node:dns/promises';

const CACHE_MS = 30_000;
const MAX_LOOKUP_MS = 1_500;
const cache = new Map<string, { ok: boolean; until: number }>();

/** Only temporary tunnel callbacks need a DNS preflight. Stable provider
 * callbacks still require the operator to configure their developer portal.
 */
export async function temporaryCallbackReady(redirectUri: string, resolve = lookup): Promise<boolean> {
  let host: string;
  try { host = new URL(redirectUri).hostname.toLowerCase(); } catch { return false; }
  if (!host.endsWith('.trycloudflare.com')) return true;
  const previous = cache.get(host);
  if (previous && previous.until > Date.now()) return previous.ok;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ok = await Promise.race([
    resolve(host).then(() => true, () => false),
    new Promise<false>(done => { timer = setTimeout(() => done(false), MAX_LOOKUP_MS); timer.unref?.(); }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
  cache.set(host, { ok, until: Date.now() + CACHE_MS });
  return ok;
}
