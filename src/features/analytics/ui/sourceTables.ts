import type {IntakeSource} from '../contracts/intake';

const TABLE_FORMATS=new Set(['csv','tsv','json']),BUSY=new Set(['extracting','mapping','structuring']);
/** A source the table compare can read: a complete retained CSV, TSV or JSON table. Kept apart from SourceCompare so
 * the workbench can decide to show it without loading that view. */
export const comparableTable=(source:IntakeSource)=>TABLE_FORMATS.has(source.format)&&source.headers.length>0&&!BUSY.has(source.status);
