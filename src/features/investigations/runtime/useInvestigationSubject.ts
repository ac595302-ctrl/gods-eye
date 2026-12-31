import { useEffect } from 'react';
import type { InvestigationItem } from '../../../shared/investigationRecord';
import { publishSubject } from './investigationsClient';
/** Offers what a screen is about to the investigation panel for as long as it is shown. */
export function useInvestigationSubject(source: string, label: string, item: InvestigationItem | null | undefined) {
  const key = item ? JSON.stringify(item) : '';
  useEffect(() => {
    publishSubject(key ? { source, label, items: [JSON.parse(key) as InvestigationItem] } : null, source);
    return () => publishSubject(null, source);
  }, [source, label, key]);
}
