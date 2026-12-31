import type { MemoryRecordType } from '../../../shared/memoryRecordPresentation';

/** Each record type's sign on a 24-unit field, drawn with the stroke the app's own icons use. The map's tokens and its
 * legend read the same paths. */
export const TOKEN_SIGNS: Record<MemoryRecordType, string> = {
  person: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  organization: 'M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18M3 22h18M10 7h4M10 11h4M10 15h4',
  event: 'M8 2v4M16 2v4M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M3 10h18',
  place: 'M20 10c0 5-8 12-8 12s-8-7-8-12a8 8 0 0 1 16 0M9 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  topic: 'M4 9h16M4 15h16M10 3 8 21M16 3l-2 18',
  source: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v6h6M8 13h8M8 17h5',
  note: 'M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8ZM15 3v6h6',
  task: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  report: 'M5 3h14v18H5ZM9 8h6M9 12h6M9 16h3',
  analysis: 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.700c.700.600 1 1.300 1 2.300h6c0-1 .300-1.700 1-2.300A7 7 0 0 0 12 2',
  instrument: 'M22 7l-8.500 8.500-5-5L2 17M16 7h6v6',
  other: 'M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0',
};
