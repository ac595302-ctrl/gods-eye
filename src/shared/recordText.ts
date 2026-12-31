const MOMENT = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})(?![\w])/g;

/** A kept text as people read it: "2026-12-23T03:00:03.782Z" says when for a machine, so the reader's own date and time
 * stand in its place. The stored text and the source's exact words are never changed by this. */
export function readableRecordText(text: string | undefined): string {
  return String(text ?? '').replace(MOMENT, value => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : value;
  });
}

const plain = (text: string) => text.replace(/https?:\/\/\S+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();

/** The text under a name in a list, without the lines that only say the name again: a post's words are its name, and
 * often the description of its picture too. */
export function textBesideName(text: string | undefined, name: string): string {
  const title = plain(name);
  return readableRecordText(text).split('\n').filter(line => {
    const words = plain(line.replace(/^\s*Images?:\s*/i, ''));
    return !words || !title.includes(words);
  }).join('\n');
}
