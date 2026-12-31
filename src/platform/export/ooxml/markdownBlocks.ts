/** The Markdown that reports and digests use, read into plain blocks for the Word and slide writers (7 Dec 2026).
 * Headings, paragraphs, bullet and numbered lists, quotes, tables and rules; inline bold, italic, code and links.
 * Anything else stays as its text, so nothing is lost. No library, no network. */
export type Inline = { text: string; bold?: boolean; italic?: boolean; code?: boolean; href?: string };
export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; inlines: Inline[] }
  | { kind: 'paragraph'; inlines: Inline[] }
  | { kind: 'quote'; inlines: Inline[] }
  | { kind: 'list'; ordered: boolean; start: number; items: Inline[][] }
  | { kind: 'table'; header: Inline[][]; rows: Inline[][][] }
  | { kind: 'rule' }
  | { kind: 'picture'; id: string; alt: string };
/** A PNG picture for a Word or slide file; width and height give its shape. */
export type FilePicture = { bytes: Uint8Array; width: number; height: number };

const SAFE_LINK = /^(https?:|mailto:)/i;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const pattern = /(\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_)/g;
  let last = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match.index > last) out.push({ text: text.slice(last, match.index) });
    if (match[2] || match[3]) out.push({ text: match[2] || match[3], bold: true });
    else if (match[4]) out.push({ text: match[4], code: true });
    else if (match[5]) out.push(SAFE_LINK.test(match[6]) ? { text: match[5], href: match[6] } : { text: match[5] });
    else out.push({ text: match[7] || match[8], italic: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out.filter(part => part.text.length > 0);
}

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => parseInline(cell.trim()));

export function markdownBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => { if (paragraph.length) { blocks.push({ kind: 'paragraph', inlines: parseInline(paragraph.join(' ')) }); paragraph = []; } };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) { flush(); continue; }
    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) { flush(); blocks.push({ kind: 'heading', level: heading[1].length as 1 | 2 | 3 | 4, inlines: parseInline(heading[2].replace(/\s+#+$/, '')) }); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { flush(); blocks.push({ kind: 'rule' }); continue; }
    // A picture that the caller gives with the text, on a line of its own; a web picture stays as its text.
    const picture = /^!\[([^\]]*)\]\(picture:([\w-]+)\)$/.exec(trimmed);
    if (picture) { flush(); blocks.push({ kind: 'picture', id: picture[2], alt: picture[1] }); continue; }
    if (trimmed.startsWith('>')) {
      flush();
      const quote: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) { quote.push(lines[index].trim().replace(/^>\s?/, '')); index += 1; }
      index -= 1;
      blocks.push({ kind: 'quote', inlines: parseInline(quote.join(' ')) });
      continue;
    }
    if (trimmed.startsWith('|') && index + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[index + 1].trim())) {
      flush();
      const header = cells(trimmed);
      const rows: Inline[][][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim().startsWith('|')) { rows.push(cells(lines[index])); index += 1; }
      index -= 1;
      blocks.push({ kind: 'table', header, rows });
      continue;
    }
    const bullet = /^[-*+]\s+(.*)$/.exec(trimmed), numbered = /^(\d{1,4})[.)]\s+(.*)$/.exec(trimmed);
    if (bullet || numbered) {
      flush();
      const ordered = Boolean(numbered);
      const items: Inline[][] = [];
      const start = numbered ? Number(numbered[1]) : 1;
      while (index < lines.length) {
        const current = lines[index].trim();
        const item = ordered ? /^\d{1,4}[.)]\s+(.*)$/.exec(current) : /^[-*+]\s+(.*)$/.exec(current);
        if (item) { items.push(parseInline(item[1])); index += 1; continue; }
        // A wrapped continuation line belongs to the item above it.
        if (current && /^\s{2,}/.test(lines[index]) && items.length) { items[items.length - 1].push({ text: ` ${current}` }); index += 1; continue; }
        break;
      }
      index -= 1;
      blocks.push({ kind: 'list', ordered, start, items });
      continue;
    }
    paragraph.push(trimmed);
  }
  flush();
  return blocks;
}

export const inlineText = (inlines: Inline[]) => inlines.map(part => part.text).join('');
export const xmlText = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[char] as string));
