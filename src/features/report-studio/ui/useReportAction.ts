
import { useLayoutEffect, useRef } from 'react';
import type { StudioReport } from '../contracts/report';
import { requireReportAction, type ReportAction } from '../runtime/reportActions';

/** A check in flight belongs to this panel and version. Retiring the panel
 * before completion must not open a site or replace the operator’s clipboard. */
export function useReportAction(report: StudioReport, scope: string) {
  const owner = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const current = new AbortController();
    owner.current = current;
    return () => current.abort();
  }, [report, scope]);
  const action = async (purpose: ReportAction) => {
    const signal = owner.current?.signal;
    if (!signal) throw Error('Reopen this report before sharing.');
    await requireReportAction(report, purpose, signal);
    signal.throwIfAborted();
    return signal;
  };
  return action;
}
