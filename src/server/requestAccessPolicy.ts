import net from "node:net";

export type TrustProxySetting = false | "loopback" | number | string[];

type LoopbackAuthority = {
  origin: string;
};

export type LocalRequestPolicyInput = {
  remoteAddress?: string | null;
  host?: string | null;
  origin?: string | null;
  secFetchSite?: string | null;
  secure?: boolean;
};

function isLoopbackIpv4(address: string) {
  const octets = address.split(".");
  return octets.length === 4 && octets.every((octet) => /^(?:0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255)
    && Number(octets[0]) === 127;
}

function isLoopbackAddress(address: string) {
  const normalized = address.trim().toLowerCase();
  if (net.isIP(normalized) === 4) return isLoopbackIpv4(normalized);
  if (normalized === "::1") return true;

  const mappedIpv4 = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return Boolean(mappedIpv4 && isLoopbackIpv4(mappedIpv4[1]));
}

function isLoopbackHostname(hostname: string) {
  const normalized = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (normalized === "localhost" || normalized === "::1") return true;
  return net.isIP(normalized) === 4 && isLoopbackIpv4(normalized);
}

function parseLoopbackAuthority(rawHost: string | null | undefined): LoopbackAuthority | null {
  if (!rawHost || rawHost !== rawHost.trim() || /[^\x21-\x7e]/.test(rawHost) || /[\\/@?#]/.test(rawHost)) return null;

  try {
    const parsed = new URL(`http://${rawHost}`);
    if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return null;
    if (!isLoopbackHostname(parsed.hostname)) return null;

    return { origin: new URL(`${parsed.protocol}//${parsed.host}`).origin };
  } catch {
    return null;
  }
}

function isSameOriginForAuthority(rawOrigin: string, authority: LoopbackAuthority, secure: boolean) {
  try {
    const origin = new URL(rawOrigin);
    if (!(["http:", "https:"].includes(origin.protocol)) || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
      return false;
    }
    const expectedOrigin = authority.origin.replace(/^http:/, secure ? "https:" : "http:");
    return origin.origin === expectedOrigin;
  } catch {
    return false;
  }
}

/**
 * Unauthenticated local access is based on transport facts and a same-origin
 * browser signal. Forwarded addresses and Express's derived hostname are not
 * inputs to this policy.
 */
export function permitsUnauthenticatedLocalAccess(input: LocalRequestPolicyInput) {
  if (!input.remoteAddress || !isLoopbackAddress(input.remoteAddress)) return false;

  const authority = parseLoopbackAuthority(input.host);
  if (!authority) return false;

  if (input.secFetchSite != null && input.secFetchSite.trim().toLowerCase() !== "same-origin") return false;
  if (input.origin != null && !isSameOriginForAuthority(input.origin, authority, Boolean(input.secure))) return false;

  return true;
}

function isValidTrustProxyEntry(entry: string) {
  if (["loopback", "linklocal", "uniquelocal"].includes(entry.toLowerCase())) return true;

  const parts = entry.split("/");
  if (parts.length > 2 || !net.isIP(parts[0])) return false;
  if (parts.length === 1) return true;

  const prefix = Number(parts[1]);
  const maxPrefix = net.isIP(parts[0]) === 4 ? 32 : 128;
  return /^\d+$/.test(parts[1]) && prefix >= 0 && prefix <= maxPrefix;
}

/**
 * Keep proxy trust opt-in in production. Explicit values are limited to
 * Express's deliberate address/subnet or numeric-hop forms; "true"/"all"
 * are rejected so a typo cannot turn forwarded headers into authority.
 */
export function parseTrustProxy(rawValue: string | undefined, development: boolean): TrustProxySetting {
  const raw = rawValue?.trim() || "";
  if (!raw) return development ? "loopback" : false;
  if (/^(?:false|off|none|no)$/i.test(raw)) return false;
  if (/^loopback$/i.test(raw)) return "loopback";
  if (/^\d+$/.test(raw)) return Number(raw);

  const entries = raw.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (entries.length > 0 && entries.every(isValidTrustProxyEntry)) return entries;
  throw new Error("Invalid TRUST_PROXY. Use loopback, a numeric hop count, or a comma-separated IP/CIDR allowlist.");
}
