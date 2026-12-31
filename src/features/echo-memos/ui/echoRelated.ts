import { memoryRecordType, type RecordShape } from '../../../shared/memoryRecordPresentation';

const words = (value: string) => ` ${value.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
/** Whether a related record belongs beside a memo. Registry places share common words with any transcript
 * (a district called "Provincia de …"), so a place is shown only when the memo says its whole name. */
export function relatedToMemo(memo: string, record: RecordShape & { aliases?: string[] }): boolean {
  if (memoryRecordType(record) !== 'place') return true;
  const said = words(memo);
  return [record.displayLabel ?? '', ...(record.aliases ?? [])].some(name => { const phrase = words(name); return phrase.trim().length > 1 && said.includes(phrase); });
}
