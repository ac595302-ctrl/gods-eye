import {APP_MEMORY_RECORD_TYPES,appMemoryRecordType} from './memoryRecordContracts';
import {memoryRecordFallbackLabel,type RecordShape} from './memoryRecordPresentation';

// Kept apart from memoryRecordPresentation: that helper is shared with the shell
// and deferred map captions and must stay dependency-free; importing the adapter
// contracts there moved them into a chunk every route then loaded.
/** The readable record type every surface shows (Library, inspector, Similar
 * records): a declared saved-work type wins over the coarse color family. */
export function memoryRecordLabel(record:RecordShape):string {
  if(record.metadata?.canonicalRevisionId && record.kind==='evidence')return record.metadata?.canonicalSourceKind==='web-page'?'Web page':'Article';
  if(record.metadata?.sourceApp==='node-scenes')return 'Node construct';
  const declared=appMemoryRecordType(record.subtype);
  if(declared)return APP_MEMORY_RECORD_TYPES[declared].label;
  return memoryRecordFallbackLabel(record);
}
