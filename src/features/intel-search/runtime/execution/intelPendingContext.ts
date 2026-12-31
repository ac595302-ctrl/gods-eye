export const INTEL_SEARCH_PENDING_CONTEXT_KEY = 'intel_search_pending_context';

export type PendingIntelSearchMode = 'standard' | 'deep_think' | 'max_thinking';

export type PendingIntelSearchContext = {
  schema?: 'gods-eye.intel-search-handoff.v2';
  scope?: string;
  source?: string;
  title?: string;
  prompt?: string;
  sessionId?: string | null;
  requestedMode?: PendingIntelSearchMode;
  createdAt?: number;
  [key: string]: unknown;
};

const MAX_STRING_CHARS = 60_000;
const MAX_ARRAY_ITEMS = 80;
const MAX_OBJECT_KEYS = 80;
const MAX_SERIALIZED_CHARS = 700_000;

let pendingContextWriteActive = false;

export function isIntelPendingContextNearQuota() {
  if (typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(INTEL_SEARCH_PENDING_CONTEXT_KEY);
    return Boolean(raw && raw.length > MAX_SERIALIZED_CHARS * 0.85);
  } catch {
    return false;
  }
}

function compactUnknown(value: unknown, depth = 0): unknown {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    return value.length > MAX_STRING_CHARS
      ? `${value.slice(0, MAX_STRING_CHARS)}\n\n[truncated ${value.length - MAX_STRING_CHARS} chars for Intel Search bridge storage]`
      : value;
  }
  if (depth >= 5) return '[truncated nested object]';
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY_ITEMS).map((item) => compactUnknown(item, depth + 1));
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_OBJECT_KEYS);
    return Object.fromEntries(entries.map(([key, entryValue]) => [key, compactUnknown(entryValue, depth + 1)]));
  }
  return undefined;
}

function normalizeMode(value: unknown): PendingIntelSearchMode {
  return value === 'deep_think' || value === 'max_thinking' ? value : 'standard';
}

function serializeContext(context: PendingIntelSearchContext) {
  const compacted = compactUnknown({
    ...context,
    schema: 'gods-eye.intel-search-handoff.v2',
    requestedMode: normalizeMode(context.requestedMode),
    createdAt: typeof context.createdAt === 'number' ? context.createdAt : Date.now(),
  }) as PendingIntelSearchContext;
  let serialized = JSON.stringify(compacted);
  if (serialized.length > MAX_SERIALIZED_CHARS) {
    serialized = JSON.stringify({
      schema: 'gods-eye.intel-search-handoff.v2',
      scope: context.scope,
      source: context.source,
      title: context.title,
      prompt: typeof context.prompt === 'string' ? context.prompt.slice(0, MAX_STRING_CHARS) : context.prompt,
      sessionId: context.sessionId,
      requestedMode: normalizeMode(context.requestedMode),
      createdAt: compacted.createdAt,
      storageWarning: `Intel Search bridge context was compacted from ${serialized.length} chars.`,
    });
  }
  return serialized;
}

export function isPrivateMailHandoff(value: PendingIntelSearchContext) {
  return /^gmail(?:$|[ ·-])/i.test(String(value.source || '').trim()) || Boolean(value.gmailIdentity || value.gmailSelection);
}
export function writeIntelPendingContext(context: PendingIntelSearchContext): boolean {
  if (isPrivateMailHandoff(context)) return false;
  if (typeof localStorage === 'undefined') return false;
  if (pendingContextWriteActive) {
    console.warn('Skipped overlapping Intel Search pending context write');
    return false;
  }
  if (isIntelPendingContextNearQuota()) {
    console.warn('Intel Search pending context near storage quota; compacting aggressively');
    context = {
      schema: 'gods-eye.intel-search-handoff.v2',
      scope: context.scope,
      source: context.source,
      title: context.title,
      prompt: typeof context.prompt === 'string' ? context.prompt.slice(0, MAX_STRING_CHARS) : context.prompt,
      sessionId: context.sessionId,
      requestedMode: normalizeMode(context.requestedMode),
      createdAt: context.createdAt,
    };
  }
  pendingContextWriteActive = true;
  try {
    localStorage.setItem(INTEL_SEARCH_PENDING_CONTEXT_KEY, serializeContext(context));
    return true;
  } catch (error) {
    console.warn('Unable to persist Intel Search pending context', error);
    return false;
  } finally {
    pendingContextWriteActive = false;
  }
}

export function readIntelPendingContext<T extends PendingIntelSearchContext = PendingIntelSearchContext>(): T | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(INTEL_SEARCH_PENDING_CONTEXT_KEY);
    if (!raw || raw.length > MAX_SERIALIZED_CHARS) return null;
    const parsed = JSON.parse(raw) as T;
    if (isPrivateMailHandoff(parsed)) {
      clearIntelPendingContext();
      return null;
    }
    return {
      ...parsed,
      schema: 'gods-eye.intel-search-handoff.v2',
      requestedMode: normalizeMode(parsed.requestedMode),
    } as T;
  } catch (error) {
    console.warn('Unable to read Intel Search pending context', error);
    return null;
  }
}

export function clearIntelPendingContext() {
  pendingFiles = null;
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(INTEL_SEARCH_PENDING_CONTEXT_KEY);
}

/** Files that go with a handoff, kept in this window only: a picture has no place in the handoff's text entry, which
 * cut it off in the middle (24 Dec 2026). They belong to the handoff made at `createdAt` and are taken once. */
let pendingFiles: { createdAt: number; files: File[] } | null = null;
export function handPendingFiles(createdAt: number, files: File[]) { pendingFiles = files.length ? { createdAt, files } : null; }
export function pendingFilesFor(createdAt: number | undefined): File[] { return pendingFiles && pendingFiles.createdAt === createdAt ? pendingFiles.files : []; }
