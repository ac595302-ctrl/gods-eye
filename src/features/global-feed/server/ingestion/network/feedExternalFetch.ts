import dns from "node:dns/promises";
import net from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, type Dispatcher } from "undici";

export type ResolvedAddress = {
  address: string;
  family: 4 | 6;
};

export type ResolveHostname = (hostname: string) => Promise<ResolvedAddress[]>;

export type SafeExternalFetchOptions = {
  timeoutMs?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
};

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
]);

const SENSITIVE_REDIRECT_HEADERS = [
  "authorization",
  "cookie",
  "proxy-authorization",
  "x-api-key",
  "x-goog-api-key",
] as const;

function canonicalHostname(value: string) {
  return value.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
}

function ipv4FromParts(high: number, low: number) {
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

/**
 * Outbound application fetches accept only globally routable unicast
 * addresses. Treat transition forms that embed IPv4 as their embedded
 * address so alternate spellings cannot reach loopback or private networks.
 */
export function isPublicExternalAddress(value: string) {
  try {
    const parsed = ipaddr.parse(value.replace(/^\[|\]$/g, ""));
    if (parsed.kind() === "ipv4") return parsed.range() === "unicast";

    const ipv6 = parsed as ipaddr.IPv6;
    if (ipv6.isIPv4MappedAddress()) {
      return ipv6.toIPv4Address().range() === "unicast";
    }

    const parts = ipv6.parts;
    // RFC 6052 well-known NAT64 prefix. A public-looking IPv6 literal can
    // otherwise encode a private IPv4 destination on NAT64 hosts.
    if (parts[0] === 0x64 && parts[1] === 0xff9b && parts.slice(2, 6).every((part) => part === 0)) {
      return isPublicExternalAddress(ipv4FromParts(parts[6], parts[7]));
    }

    // 6to4 embeds the destination IPv4 address immediately after 2002::/16.
    if (parts[0] === 0x2002) {
      return isPublicExternalAddress(ipv4FromParts(parts[1], parts[2]));
    }

    return ipv6.range() === "unicast";
  } catch {
    return false;
  }
}

export const resolveHostname: ResolveHostname = async (hostname) => {
  const normalized = canonicalHostname(hostname);
  const literalFamily = net.isIP(normalized);
  if (literalFamily) {
    return [{ address: normalized, family: literalFamily as 4 | 6 }];
  }
  const addresses = await dns.lookup(normalized, { all: true, verbatim: true });
  return addresses.map(({ address, family }) => ({ address, family: family as 4 | 6 }));
};

async function resolveAndValidate(hostname: string, resolver: ResolveHostname) {
  const addresses = await resolver(hostname);
  if (!addresses.length) throw new Error("External hostname did not resolve");
  if (addresses.some(({ address }) => !isPublicExternalAddress(address))) {
    throw new Error("Refusing to connect to a private, local, or reserved network address");
  }
  return addresses;
}

export function createValidatedLookup(resolver: ResolveHostname = resolveHostname) {
  return (
    hostname: string,
    options: { all?: boolean } | number,
    callback: (error: NodeJS.ErrnoException | null, address?: string | ResolvedAddress[], family?: number) => void,
  ) => {
    resolveAndValidate(hostname, resolver).then(
      (addresses) => {
        if (typeof options === "object" && options.all) {
          callback(null, addresses);
          return;
        }
        const selected = addresses[0];
        callback(null, selected.address, selected.family);
      },
      (error) => callback(error instanceof Error ? error : new Error(String(error))),
    );
  };
}

export function isSafeExternalHostname(rawHostname: string) {
  const hostname = canonicalHostname(rawHostname);
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost") || hostname.endsWith(".local")) return false;
  return !net.isIP(hostname) || isPublicExternalAddress(hostname);
}

function parseExternalUrl(rawUrl: string) {
  const parsed = new URL(rawUrl);
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only http and https URLs are supported");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials in external URLs are not supported");
  }

  if (!isSafeExternalHostname(parsed.hostname)) {
    throw new Error("Refusing to fetch private or local network URLs");
  }
  return parsed;
}

function redirectInit(init: RequestInit, currentUrl: URL, nextUrl: URL, status: number) {
  if (currentUrl.protocol === "https:" && nextUrl.protocol !== "https:") {
    throw new Error("Refusing to follow an HTTPS-to-HTTP redirect");
  }

  let nextInit = init;
  if (currentUrl.origin !== nextUrl.origin) {
    const headers = new Headers(init.headers || {});
    SENSITIVE_REDIRECT_HEADERS.forEach((header) => headers.delete(header));
    nextInit = { ...init, headers };
  }

  const method = String(nextInit.method || "GET").toUpperCase();
  if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
    const headers = new Headers(nextInit.headers || {});
    headers.delete("content-length");
    headers.delete("content-type");
    return { ...nextInit, method: "GET", body: undefined, headers };
  }
  return nextInit;
}

export function createSafeExternalFetch(resolver: ResolveHostname = resolveHostname) {
  const dispatcher = new Agent({
    connect: {
      lookup: createValidatedLookup(resolver) as never,
    },
  });

  /** Stop waiting when the hop's deadline or the caller ends. dns.lookup cannot be cancelled, so a late answer is
   * ignored. Before 26 Nov 2026 the preflight ran before the deadline existed and ignored the caller: one lookup that
   * stalls (as it can after the Mac wakes) held that source read, every request joined to it, and the collector. */
  const untilAborted = <T>(work: Promise<T>, signal: AbortSignal) => new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason instanceof Error ? signal.reason : new Error("External request timed out"));
    if (signal.aborted) { stop(); return; }
    signal.addEventListener("abort", stop, { once: true });
    work.then(
      (value) => { signal.removeEventListener("abort", stop); resolve(value); },
      (error) => { signal.removeEventListener("abort", stop); reject(error); },
    );
  });

  const assertSafeExternalUrl = async (rawUrl: string, signal?: AbortSignal) => {
    const parsed = parseExternalUrl(rawUrl);
    const lookup = resolveAndValidate(parsed.hostname, resolver);
    await (signal ? untilAborted(lookup, signal) : lookup);
    return parsed.toString();
  };

  const safeExternalFetch = async (
    rawUrl: string,
    init: RequestInit = {},
    options: SafeExternalFetchOptions = {},
  ): Promise<{ response: Response; finalUrl: string }> => {
    const timeoutMs = options.timeoutMs ?? 8_000;
    const maxRedirects = options.maxRedirects ?? 4;
    options.signal?.throwIfAborted();

    let currentUrl = new URL(rawUrl);
    let currentInit = init;

    for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
      options.signal?.throwIfAborted();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(new Error("External request timed out")), timeoutMs);
      const abortForCaller = () => controller.abort(options.signal?.reason);
      if (options.signal?.aborted) abortForCaller();
      else options.signal?.addEventListener("abort", abortForCaller, { once: true });

      try {
        // The first address check runs inside the first hop's deadline and the caller's signal (redirects below too).
        if (redirectCount === 0) currentUrl = new URL(await assertSafeExternalUrl(rawUrl, controller.signal));
        // The dispatcher's lookup is the connection lookup. It independently
        // validates the address after the preflight resolution above, closing
        // the validate-then-resolve DNS-rebinding gap.
        const response = await fetch(currentUrl, {
          ...currentInit,
          redirect: "manual",
          signal: controller.signal,
          dispatcher,
        } as RequestInit & { dispatcher: Dispatcher });

        if (options.signal?.aborted) {
          void response.body?.cancel().catch(() => undefined);
          options.signal.throwIfAborted();
        }

        const location = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && location) {
          void response.body?.cancel().catch(() => undefined);
          if (redirectCount === maxRedirects) throw new Error("Too many redirects while fetching external URL");
          const nextUrl = new URL(await assertSafeExternalUrl(new URL(location, currentUrl).toString(), controller.signal));
          currentInit = redirectInit(currentInit, currentUrl, nextUrl, response.status);
          currentUrl = nextUrl;
          continue;
        }

        return { response, finalUrl: currentUrl.toString() };
      } finally {
        clearTimeout(timeout);
        options.signal?.removeEventListener("abort", abortForCaller);
      }
    }

    throw new Error("Too many redirects while fetching external URL");
  };

  return { assertSafeExternalUrl, safeExternalFetch };
}

export const {
  assertSafeExternalUrl,
  safeExternalFetch,
} = createSafeExternalFetch();
