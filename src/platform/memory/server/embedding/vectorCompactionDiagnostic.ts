import type { QuietMaintenanceOutcome } from '../quietMaintenance';
import type { VectorCompactionRun, VectorTableUsage } from './vectorChunkCompaction';
const MiB = (bytes: number) => Math.round(bytes / 1048576 * 10) / 10;
const usage = (value: VectorTableUsage) => ({ chunks: value.chunks, live: value.live, allocatedMiB: MiB(value.allocatedBytes), deadMiB: MiB(value.deadBytes), deadPercent: Math.round(value.deadRatio * 1000) / 10 });

/** One diagnostic line for the desktop log: the first check (so the log shows the table's state), every run that
 * compacted, and every failure. Hourly checks below the threshold stay silent. Durations, counts and sizes only. */
export function vectorCompactionDiagnostic(outcome: QuietMaintenanceOutcome<VectorCompactionRun>) {
  const base = { kind: 'vector-compaction', run: outcome.run, reason: outcome.reason, waitedMs: outcome.waitedMs, ms: outcome.ranMs };
  if (outcome.error !== undefined) return { ...base, failed: true, code: (outcome.error as { code?: unknown })?.code, message: String((outcome.error as Error)?.message || outcome.error).slice(0, 200) };
  const result = outcome.result;
  if (!result || !Array.isArray(result.spaces)) return null;
  const compacted = result.spaces.some((space) => space.action === 'compacted');
  if (!compacted && !result.upgrade && outcome.run > 1) return null;
  return {
    ...base,
    freeMiB: MiB(result.freelistPages * result.pageSize),
    ...(result.upgrade ? { upgrade: result.upgrade } : {}),
    spaces: result.spaces.map((space) => ({
      space: space.spaceId, action: space.action, before: usage(space.before), after: usage(space.after),
      ...(space.action === 'compacted' ? { relocatedRows: space.relocatedRows, relocatedChunks: space.relocatedChunks, slices: space.slices, complete: space.complete, stoppedBy: space.stoppedBy } : {}),
    })),
  };
}
