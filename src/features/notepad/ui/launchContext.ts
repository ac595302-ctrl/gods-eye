import {investigationContextSchema} from '../../../shared/investigationContext';
/** What a window passes about itself. */
const WINDOW_KEYS = new Set(['returnTo', 'evidenceNavigation', 'windowId', 'layout']);
/** Empty window-launch metadata is not a request to create a durable note. */
export function formatNotepadLaunchContext(data: unknown): string | null {
  if (!data) return null;
  if (typeof data === 'string') return data.trim() ? data : null;
  const scope = (data as { investigationScope?: unknown }).investigationScope;
  if (typeof scope === 'string' && scope.trim()) return scope.slice(0, 20_000);
  // Where the window was opened from is how the way back works, not something to write down: a window opened over another
  // one always carries it, and each opening left a note that held only those keys.
  const keys = typeof data === 'object' ? Object.keys(data as object) : [];
  if (keys.length && keys.every(key => WINDOW_KEYS.has(key))) return null;
  try {
    const serialized = JSON.stringify(data, null, 2);
    if (!serialized || serialized === '{}' || serialized === '[]') return null;
    const record = data as Record<string, unknown>;
    const headline = [record.source, record.title].filter(Boolean).join(' — ');
    return [
      headline ? `Context: ${headline}` : 'Imported app context',
      '```json',
      serialized,
      '```',
    ].join('\n\n');
  } catch {
    return String(data);
  }
}

/** Typed evidence is optional alongside the preserved human-readable payload. */
export function notepadLaunchSourceRefs(data:unknown){
 const value=data&&typeof data==='object'&&'investigationContext' in data?investigationContextSchema.safeParse(data.investigationContext):null;
 return [{source:'God’s Eye app context',createdAt:Date.now(),...(value?.success?{title:value.data.title,context:value.data}:{})}];
}
export function requestedNotepadId(data:unknown){return data&&typeof data==='object'&&'noteId' in data&&typeof data.noteId==='string'&&data.noteId.length<=180?data.noteId:undefined;}
