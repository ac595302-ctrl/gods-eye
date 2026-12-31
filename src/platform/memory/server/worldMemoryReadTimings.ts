export type WorldMemoryOpenTimings = {
  pragmaMs: number;
  vecMs: number;
  schemaMs: number;
  migrateMs: number;
  seedMs: number;
  mirrorMs: number;
  reconcileMs: number;
  leasesMs: number;
  totalMs: number;
};

export type WorldMemoryReadTimings = {
  pageMs: number;
  countMs: number;
  revisionMs: number;
  contextMs: number;
  serializeMs: number;
  totalMs: number;
  contextCount: number;
};

export function createWorldMemoryReadTimer() {
  const started = performance.now();
  const stages: Partial<WorldMemoryReadTimings> = {};

  const stage = <T>(name: keyof Omit<WorldMemoryReadTimings, 'totalMs' | 'contextCount'>, fn: () => T): T => {
    const t0 = performance.now();
    try {
      return fn();
    } finally {
      stages[name] = Number((performance.now() - t0).toFixed(3));
    }
  };

  const finish = (extra: Partial<Pick<WorldMemoryReadTimings, 'contextCount'>> = {}): WorldMemoryReadTimings => ({
    pageMs: stages.pageMs || 0,
    countMs: stages.countMs || 0,
    revisionMs: stages.revisionMs || 0,
    contextMs: stages.contextMs || 0,
    serializeMs: stages.serializeMs || 0,
    totalMs: Number((performance.now() - started).toFixed(3)),
    contextCount: extra.contextCount || 0,
  });

  return { stage, finish };
}

export function logWorldMemoryReadTiming(
  event: string,
  details: Record<string, unknown> & { timings?: WorldMemoryReadTimings },
) {
  if (process.env.GODS_EYE_MEMORY_PERF !== '1') return;
  const safe = { ...details };
  delete (safe as { objects?: unknown }).objects;
  delete (safe as { relations?: unknown }).relations;
  delete (safe as { nodes?: unknown }).nodes;
  delete (safe as { edges?: unknown }).edges;
  console.info(JSON.stringify({ event, ...safe }));
}
