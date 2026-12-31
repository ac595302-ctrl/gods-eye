import {createHash} from 'node:crypto';
import type {WorldMemoryObject} from '../../../types/worldMemory';

type TextRevisionFields = Pick<WorldMemoryObject, 'id' | 'displayLabel' | 'description' | 'reviewStatus' | 'epistemicClass'>;

/** Text pins follow the exact record, text and review state they captured. */
export function recordTextRevision(record: TextRevisionFields) {
  return createHash('sha256').update(JSON.stringify([
    record.id, record.displayLabel, record.description || '', record.reviewStatus, record.epistemicClass,
  ])).digest('hex');
}
