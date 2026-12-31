export type DossierPendingContext = {
  id?: string;
  targetName?: string;
  prompt?: string;
  packet?: unknown;
  source?: string;
  createdAt?: number;
};

export const DOSSIER_BRIDGE_STORAGE_VERSION = 2;
export const DOSSIER_PENDING_CONTEXT_EVENT = 'gods-eye:dossier-pending-context';
const DOSSIER_PENDING_QUEUE_KEY = 'dossier_pending_contexts';
const DOSSIER_PENDING_LEGACY_KEY = 'dossier_pending_context';
const DOSSIER_BRIDGE_VERSION_KEY = 'dossier_bridge_storage_version';
const MAX_PENDING_QUEUE_ITEMS = 8;
const MAX_PENDING_PROMPT_CHARS = 18_000;
const MAX_PENDING_STRING_CHARS = 6_000;
const MAX_PENDING_ARRAY_ITEMS = 20;

let memoryPendingQueue: DossierPendingContext[] = [];

function clampText(value: string, max = MAX_PENDING_STRING_CHARS) {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n\n[...${value.length - max} chars compacted before routing to Report Studio...]`;
}

function compactPacket(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return clampText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, MAX_PENDING_ARRAY_ITEMS).map((item) => compactPacket(item, depth + 1));
  }
  if (typeof value !== 'object') return undefined;
  if (depth >= 5) return '[packet object compacted]';

  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    if (['html', 'rawHtml', 'fullText', 'articleBody', 'systemInstruction', 'taskPrompt'].includes(key)) {
      result[key] = typeof item === 'string' ? clampText(item, 2_500) : '[large field compacted]';
      continue;
    }
    if (key === 'articles' && Array.isArray(item)) {
      result.articles = item.slice(0, MAX_PENDING_ARRAY_ITEMS).map((article) => {
        const record = article && typeof article === 'object' ? article as Record<string, unknown> : {};
        return {
          id: record.id,
          title: record.title,
          source: record.source,
          url: record.url,
          publishedAt: record.publishedAt,
          contentSnippet: typeof record.contentSnippet === 'string' ? clampText(record.contentSnippet, 900) : record.contentSnippet,
        };
      });
      result.articlesCompacted = Math.max(0, item.length - MAX_PENDING_ARRAY_ITEMS);
      continue;
    }
    result[key] = compactPacket(item, depth + 1);
  }
  return result;
}

function compactPendingContext(context: DossierPendingContext): DossierPendingContext {
  return {
    ...context,
    targetName: context.targetName ? clampText(context.targetName, 220) : context.targetName,
    prompt: context.prompt ? clampText(context.prompt, MAX_PENDING_PROMPT_CHARS) : context.prompt,
    packet: compactPacket(context.packet),
  };
}

function readQueueFrom(storage: Storage | undefined): DossierPendingContext[] {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(DOSSIER_PENDING_QUEUE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readPendingQueue(): DossierPendingContext[] {
  if (typeof localStorage === 'undefined') return memoryPendingQueue;
  return [
    ...readQueueFrom(localStorage),
    ...(typeof sessionStorage !== 'undefined' ? readQueueFrom(sessionStorage) : []),
    ...memoryPendingQueue,
  ];
}

function persistPendingQueue(queue: DossierPendingContext[]) {
  const serialized = JSON.stringify(queue);
  try {
    localStorage.setItem(DOSSIER_PENDING_QUEUE_KEY, serialized);
    localStorage.setItem(DOSSIER_BRIDGE_VERSION_KEY, String(DOSSIER_BRIDGE_STORAGE_VERSION));
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(DOSSIER_PENDING_QUEUE_KEY);
    return;
  } catch {
    // Fall through to a session-only retry, then memory.
  }

  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(DOSSIER_PENDING_QUEUE_KEY, JSON.stringify(queue.slice(-3)));
      localStorage.removeItem(DOSSIER_PENDING_QUEUE_KEY);
      return;
    }
  } catch {
    // Keep the in-memory queue below.
  }

  memoryPendingQueue = queue.slice(-3);
}

export function queueDossierPendingContext(context: DossierPendingContext) {
  if (typeof window === 'undefined') return '';
  const queuedContext: DossierPendingContext = {
    ...compactPendingContext(context),
    id: context.id || crypto.randomUUID(),
    createdAt: context.createdAt || Date.now(),
  };
  const nextQueue = [...readPendingQueue(), queuedContext].slice(-MAX_PENDING_QUEUE_ITEMS);
  persistPendingQueue(nextQueue);
  window.dispatchEvent(new CustomEvent(DOSSIER_PENDING_CONTEXT_EVENT, { detail: queuedContext }));
  return queuedContext.id || '';
}

/** Report Studio imports old routed jobs without deleting queued user context. */
export function peekLegacyReportContexts(): DossierPendingContext[] {
  const rows = readPendingQueue();
  try { if (typeof localStorage !== 'undefined') { const raw = localStorage.getItem(DOSSIER_PENDING_LEGACY_KEY); if (raw) rows.push(JSON.parse(raw)); } } catch { /* Preserve corrupt data for recovery; never rewrite it here. */ }
  return [...new Map(rows.map(item => [item.id || JSON.stringify(item), item])).values()];
}
