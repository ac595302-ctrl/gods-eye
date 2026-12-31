import dns from "node:dns/promises";
import net from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, type Dispatcher } from "undici";
import { createExternalTransportDeadline, type ExternalTransportDiagnostic } from './externalTransportDeadline';
import { externalTransportScheduler, type ExternalTransportPriority, type ExternalTransportScheduler } from './externalTransportScheduler';
import { externalRetryDelay, isReadOnlyExternalRequest, isTransientExternalError, isTransientExternalStatus, waitForExternalRetry } from './externalTransportRetry';

export type ResolvedAddress = {
  address: string;
  family: 4 | 6;
};

export type ResolveHostname = (hostname: string) => Promise<ResolvedAddress[]>;

export type SafeExternalFetchOptions = {
  timeoutMs?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
  priority?: ExternalTransportPriority;
  /** Additional attempts (0–2), only for original GET/HEAD requests without a body. */
  retries?: number;
  onDiagnostic?: (event: ExternalTransportDiagnostic) => void;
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

export function createValidatedLookup(
  resolver: ResolveHostname = resolveHostname,
  options: Pick<SafeExternalFetchOptions, 'timeoutMs' | 'signal' | 'onDiagnostic'> = {},
) {
  return (
    hostname: string,
    lookupOptions: { all?: boolean } | number,
    callback: (error: NodeJS.ErrnoException | null, address?: string | ResolvedAddress[], family?: number) => void,
  ) => {
    const deadline = createExternalTransportDeadline(options.timeoutMs ?? 8_000, [options.signal]);
    deadline.setStage('connect');
    const report = (outcome: ExternalTransportDiagnostic['outcome']) => {
      try { options.onDiagnostic?.({ stage: 'connect', attempt: 0, elapsedMs: deadline.elapsedMs(), outcome }); }
      catch { /* Never interfere with DNS validation or callbacks. */ }
    };
    report('start');
    deadline.run(async () => {
      if (!isSafeExternalHostname(hostname)) throw new Error('Refusing to connect to a private or local hostname');
      return resolveAndValidate(hostname, resolver);
    }).then(
      (addresses) => {
        report('complete');
        deadline.dispose();
        if (typeof lookupOptions === "object" && lookupOptions.all) {
          callback(null, addresses);
          return;
        }
        const selected = addresses[0];
        callback(null, selected.address, selected.family);
      },
      (error) => {
        report('failed');
        deadline.dispose();
        callback(error instanceof Error ? error : new Error('External connection lookup cancelled'));
      },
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

export function createSafeExternalFetch(
  resolver: ResolveHostname = resolveHostname,
  dependencies: {
    fetch?: typeof fetch;
    scheduler?: ExternalTransportScheduler;
    random?: () => number;
    /** Factory-owned connector budget, never derived from a caller's request. */
    connectionLookupTimeoutMs?: number;
    onConnectionDiagnostic?: (event: ExternalTransportDiagnostic) => void;
  } = {},
) {
  const fetchImpl = dependencies.fetch ?? ((input, init) => fetch(input, init));
  const scheduler = dependencies.scheduler ?? externalTransportScheduler;
  const connectionLookupTimeoutMs = dependencies.connectionLookupTimeoutMs ?? 8_000;
  if (!Number.isFinite(connectionLookupTimeoutMs) || connectionLookupTimeoutMs <= 0 || connectionLookupTimeoutMs > 2_147_483_647) {
    throw new RangeError('Invalid external connection lookup deadline');
  }
  const lifecycle = new AbortController();
  // One reusable pool per transport owner. Each connection lookup has its own
  // fixed budget, independent of the caller that first caused that connection.
  // Never capture a caller signal or its diagnostic callback in this pool.
  const dispatcher = new Agent({ connect: {
    lookup: createValidatedLookup(resolver, {
      timeoutMs: connectionLookupTimeoutMs,
      signal: lifecycle.signal,
      onDiagnostic: dependencies.onConnectionDiagnostic,
    }) as never,
  } });
  let closing: Promise<void> | undefined;
  const close = () => {
    // Only the owner shuts down the dispatcher. Drain caller-owned bodies;
    // pending lookups can no longer create new connections during shutdown.
    lifecycle.abort(new Error('External transport is closed'));
    return closing ??= dispatcher.close();
  };
  const assertSafeExternalUrl = async (rawUrl: string, options: Pick<SafeExternalFetchOptions, 'timeoutMs' | 'signal'> = {}) => {
    const deadline = createExternalTransportDeadline(options.timeoutMs ?? 8_000, [options.signal]);
    try {
      lifecycle.signal.throwIfAborted();
      deadline.throwIfAborted();
      const parsed = parseExternalUrl(rawUrl);
      await deadline.run(() => resolveAndValidate(parsed.hostname, resolver));
      return parsed.toString();
    } finally { deadline.dispose(); }
  };

  const safeExternalFetch = async (
    rawUrl: string,
    init: RequestInit = {},
    options: SafeExternalFetchOptions = {},
  ): Promise<{ response: Response; finalUrl: string }> => {
    const timeoutMs = options.timeoutMs ?? 8_000;
    const maxRedirects = options.maxRedirects ?? 4;
    const retries = options.retries ?? 1;
    if (!Number.isSafeInteger(maxRedirects) || maxRedirects < 0 || !Number.isSafeInteger(retries) || retries < 0 || retries > 2) {
      throw new RangeError('Invalid external redirect or retry limit');
    }
    const deadline = createExternalTransportDeadline(timeoutMs, [options.signal, init.signal]);
    const discard = (response: Response) => { void response.body?.cancel().catch(() => undefined); };
    let currentUrl: URL;
    let currentInit = init;
    let attempt = 0;
    let redirectCount = 0;
    let currentStage: ExternalTransportDiagnostic['stage'] = 'dns';
    const canRetry = isReadOnlyExternalRequest(init);
    const diagnostic = (stage: ExternalTransportDiagnostic['stage'], outcome: ExternalTransportDiagnostic['outcome'], status?: number) => {
      currentStage = stage;
      deadline.setStage(stage);
      try { options.onDiagnostic?.({ stage, outcome, attempt, elapsedMs: deadline.elapsedMs(), ...(status === undefined ? {} : { status }) }); }
      catch { /* Observability must not affect transport or expose raw exceptions. */ }
    };
    try {
      lifecycle.signal.throwIfAborted();
      deadline.throwIfAborted();
      currentUrl = parseExternalUrl(rawUrl);
      while (true) {
        let release: (() => void) | undefined;
        let response: Response | undefined;
        let retryDelay: number | undefined;
        diagnostic('queue', 'start');
        try {
          release = await deadline.run(
            () => scheduler.acquire(canonicalHostname(currentUrl.hostname), options.priority, deadline.signal),
            lateRelease => lateRelease(),
          );
          diagnostic('queue', 'complete');
          diagnostic('dns', 'start');
          await deadline.run(() => resolveAndValidate(currentUrl.hostname, resolver));
          diagnostic('dns', 'complete');
          diagnostic('headers', 'start');
          // The dispatcher's lookup independently validates connected addresses,
          // closing the validate-then-resolve DNS-rebinding gap.
          response = await deadline.run(() => fetchImpl(currentUrl, {
            ...currentInit,
            redirect: "manual",
            signal: deadline.signal,
            dispatcher,
          } as RequestInit & { dispatcher: Dispatcher }), discard);
          diagnostic('headers', 'complete', response.status);
          deadline.throwIfAborted();
          const location = response.headers.get('location');
          if (response.status >= 300 && response.status < 400 && location) {
            diagnostic('redirect', 'start', response.status);
            discard(response);
            if (redirectCount++ === maxRedirects) throw new Error('Too many redirects while fetching external URL');
            const nextUrl = parseExternalUrl(new URL(location, currentUrl).toString());
            currentInit = redirectInit(currentInit, currentUrl, nextUrl, response.status);
            currentUrl = nextUrl;
            continue;
          }
          if (canRetry && attempt < retries && isTransientExternalStatus(response.status)) {
            const delay = externalRetryDelay(response.headers.get('retry-after'), attempt + 1, dependencies.random);
            // Do not shorten Retry-After to squeeze another attempt into the budget.
            // Return the ORIGINAL response, still unread, if retry cannot fit.
            if (delay < deadline.remainingMs()) retryDelay = delay;
          }
          if (retryDelay === undefined) {
            // Headers-only ownership contract: don't lock, clone, buffer, wrap,
            // or read the caller's body. Existing readers own bytes/deadlines.
            return { response, finalUrl: currentUrl.toString() };
          }
          discard(response);
        } catch (error) {
          if (response) discard(response);
          deadline.throwIfAborted();
          if (!canRetry || attempt >= retries || !isTransientExternalError(error)) throw error;
          retryDelay = externalRetryDelay(null, attempt + 1, dependencies.random);
        } finally {
          // Backoff and returned bodies do not hold an admission slot. This is
          // an establishment budget, not a second owner of response streams.
          release?.();
        }
        attempt++;
        diagnostic('retry', 'retry');
        await deadline.run(() => waitForExternalRetry(retryDelay!, deadline.signal));
      }
    } catch (error) {
      diagnostic(currentStage, 'failed');
      deadline.cancel(error);
      throw error;
    } finally {
      deadline.dispose();
      // A caller timeout/abort affects only its fetch. Do not close/destroy a
      // shared pool, abort its independent lookup, or poison another consumer.
    }
  };

  return { assertSafeExternalUrl, safeExternalFetch, close };
}

export const {
  assertSafeExternalUrl,
  safeExternalFetch,
  close: closeSafeExternalFetch,
} = createSafeExternalFetch();
