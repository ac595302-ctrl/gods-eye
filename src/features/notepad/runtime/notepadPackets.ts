import {investigationContextText} from '../../../shared/investigationContext';
import type { AgentMemory } from '../../../types/intelRuntime';
import type { NotepadNote } from '../../../store/useNotepadStore';

export function notepadMarkdownForNote(note: NotepadNote) {
  const itemStatus = note.kind === 'goal' ? `\nStatus: ${note.completed ? 'Completed' : 'Active goal'}` : '';
  const tags = note.tags.length ? `\nTags: ${note.tags.map((tag) => `#${tag}`).join(' ')}` : '';
  const sources = note.sourceRefs.length
    ? `\n\nSources:\n${note.sourceRefs.map((source) => `- ${source.source}${source.title ? ` — ${source.title}` : ''}${source.locator ? ` (${source.locator})` : ''}${source.context?'\n  '+investigationContextText(source.context).replaceAll('\n','\n  '):''}`).join('\n')}`
    : '';
  const attachments = note.attachments.length
    ? `\n\nImage attachments:\n${note.attachments.map((attachment) => `- ${attachment.name} (${attachment.mimeType}, ${Math.round(attachment.size / 1024)} KB)${attachment.note ? ` — ${attachment.note}` : ''}`).join('\n')}`
    : '';
  return `# ${note.title}${itemStatus}${tags}\n\n${note.body || '_No note body yet._'}${sources}${attachments}`;
}

export function buildNotepadAppContextPayload(note: NotepadNote) {
  return {
    title: note.title,
    kind: note.kind,
    completed: note.completed,
    body: note.body,
    tags: note.tags,
    sourceRefs: note.sourceRefs,
    attachments: note.attachments.map(({ id, name, mimeType, size, width, height, note: attachmentNote }) => ({
      id,
      name,
      mimeType,
      size,
      width,
      height,
      note: attachmentNote,
    })),
    markdown: notepadMarkdownForNote(note),
  };
}

/** Intel Search takes eight files with a question, and the note itself is one of them. */
const PICTURES_WITH_A_NOTE = 7;
/** The note's pictures as files, for the question they go with. A picture whose bytes cannot be read is left out. */
export function notepadPictureFiles(note: NotepadNote): File[] {
  return note.attachments.slice(0, PICTURES_WITH_A_NOTE).flatMap(({ dataUrl, mimeType, name }) => {
    try {
      const text = atob(dataUrl.split(',')[1] || ''), bytes = Uint8Array.from(text, letter => letter.charCodeAt(0));
      return bytes.length ? [new File([bytes], name, { type: mimeType })] : [];
    } catch { return []; }
  });
}

export function buildNotepadIntelPendingContext(note: NotepadNote) {
  return {
    scope: 'feature' as const,
    source: 'Notepad',
    title: `${note.title || 'Notepad'} Investigation`,
    prompt: [
      'Treat the following Notepad packet as user-provided context. Separate observations from assumptions and identify what needs verification.',
      notepadMarkdownForNote(note),
    ].join('\n\n'),
    createdAt: Date.now(),
  };
}

export function buildNotepadMemoryInput(note: NotepadNote): Partial<AgentMemory> & Pick<AgentMemory, 'layer' | 'scopeKey' | 'title' | 'content'> {
  return {
    layer: 'project_private',
    scopeKey: 'notepad',
    title: note.title,
    content: notepadMarkdownForNote(note),
    tags: ['notepad', note.kind, ...(note.completed ? ['completed'] : []), ...note.tags],
    confidence: 0.72,
    containsAuthenticatedContent: false,
  };
}
