import { RESEARCH_MESSAGE_CHARS } from '../../../../shared/researchMessages';

// A run owns both the pending text and its timer. Keep the existing UI text cap;
// batching must not change the transport's independent safety budgets.
export const RESEARCH_UI_TEXT_LIMIT = RESEARCH_MESSAGE_CHARS;
export const RESEARCH_TEXT_CADENCE_MS = 50;

export function createResearchTextBuffer(publish: (text: string) => void, clock = {
  schedule: (callback: () => void) => setTimeout(callback, RESEARCH_TEXT_CADENCE_MS),
  cancel: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chunks: string[] = [];
  let acceptedLength = 0;
  let closed = false;
  const flush = () => {
    if (timer !== undefined) clock.cancel(timer);
    timer = undefined;
    if (!chunks.length) return;
    const text = chunks.join('');
    chunks = [];
    publish(text);
  };
  return {
    append(text: string) {
      if (closed || !text || acceptedLength >= RESEARCH_UI_TEXT_LIMIT) return;
      const accepted = text.slice(0, RESEARCH_UI_TEXT_LIMIT - acceptedLength);
      acceptedLength += accepted.length;
      chunks.push(accepted);
      // Do not reset on each fragment: continuous streams still paint promptly.
      if (timer === undefined) timer = clock.schedule(flush);
    },
    flush,
    close() { closed = true; flush(); },
  };
}

export type ResearchTextBuffer = ReturnType<typeof createResearchTextBuffer>;
