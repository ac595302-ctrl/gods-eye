import type { FlowMade, FlowMadeState, FlowOpen } from './flowModel';

/**
 * Is the thing that a run made still there (22 Dec 2026)? Each owner is asked by its own ID: Report Studio's library, then
 * Unified Memory; Unified Memory for a record and a file; Notifications for a message. Nothing is copied or kept here.
 *
 * A report that this device does not have, but Memory has (a cleared browser profile, another computer after a restore), is
 * put into the library first, so that Report Studio opens the report and never an empty new one.
 */
export type MadeReaders = {
  /** The library that Report Studio's list shows. */
  hasReport(id: string): boolean;
  /** Reads the report from Unified Memory into that library. False when Memory does not have it. */
  bringReport(id: string, signal: AbortSignal): Promise<boolean>;
  /** Of these Memory records, the ones that are there. A deleted record is not. */
  records(ids: string[], signal: AbortSignal): Promise<Set<string>>;
  /** The record that Memory has for a source now. */
  recordOf(sourceId: string, signal: AbortSignal): Promise<string | null>;
  hasMessage(id: string): boolean | Promise<boolean>;
};
type Reference = Pick<FlowMade, 'kind' | 'id' | 'sourceId'>;
/** What a place to open points at; null for a place that shows itself, such as a stock or a story on the web. */
export function referenceOf(open: FlowOpen | undefined): Reference | null {
  const { reportId, objectId } = open?.data || {};
  if (typeof reportId === 'string' && reportId) return { kind: 'report', id: reportId };
  return typeof objectId === 'string' && objectId ? { kind: 'record', id: objectId } : null;
}
export async function stateOf(made: Reference, readers: MadeReaders, signal: AbortSignal): Promise<FlowMadeState> {
  try {
    if (made.kind === 'notification') return await readers.hasMessage(made.id) ? 'here' : 'gone';
    if (made.kind === 'report') return readers.hasReport(made.id) || await readers.bringReport(made.id, signal) ? 'here' : 'gone';
    // The source finds the record also when it was not written yet at the end of the run.
    if (made.sourceId) return await readers.recordOf(made.sourceId, signal) ? 'here' : 'gone';
    return made.kind === 'record' && (await readers.records([made.id], signal)).has(made.id) ? 'here' : 'gone';
  } catch { return 'unknown'; }
}

export const appMadeReaders = async (): Promise<MadeReaders> => {
  const [{ useReportStudioStore }, { useNotificationStore }] = await Promise.all([import('../../report-studio/runtime/reportStore'), import('../../../store/useNotificationStore')]);
  return {
    hasReport: id => useReportStudioStore.getState().refresh().some(report => report.id === id),
    async bringReport(id, signal) {
      const {readStudioStatus}=await import('../../report-studio/runtime/reportMemory');
      return (await readStudioStatus(id,signal)).state==='available';
    },
    async records(ids, signal) {
      const { intelRuntimeClient } = await import('../../../application/clients/intelRuntimeClient');
      return new Set((await intelRuntimeClient.listWorldMemoryObjectsByIds(ids, signal)).objects.map(object => object.id));
    },
    async recordOf(sourceId, signal) { return (await (await import('../../../platform/memory/adapter/appDataReceiver')).findRetainedAppRecord(sourceId, signal))?.recordId ?? null; },
    hasMessage: id => useNotificationStore.getState().history.some(note => note.id === id),
  };
};
