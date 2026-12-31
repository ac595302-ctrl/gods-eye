/** What an item holds, shown before it is opened, restored or deleted (21 Dec 2026). The Recycle Bin showed only a name and
 * an icon, so a person could not tell what they were about to delete. A preview is bounded and read on request; nothing is
 * changed and no model starts. */
export interface PreviewFile { id: string; name: string; mimeType: string; bytes: number }
export interface ItemPreview {
  show: 'picture' | 'audio' | 'video' | 'pdf' | 'text' | 'table' | 'chat' | 'fields' | 'names' | 'none';
  /** Readable text; `code` keeps its spacing and uses fixed-width letters. */
  text?: string;
  code?: boolean;
  /** A picture that the item carries itself (a data address). */
  image?: string;
  rows?: string[][];
  turns?: Array<{ question: string; answer: string }>;
  fields?: Array<{ name: string; value: string }>;
  names?: string[];
  /** The kept file whose bytes the picture, sound, video or PDF comes from. */
  file?: PreviewFile;
  /** What the preview leaves out, or why there is none. */
  note?: string;
}
export const PREVIEW_LIMITS = { text: 60_000, rows: 60, columns: 16, fields: 40, names: 200, turns: 40 } as const;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
/** A picture carried as text. It is only ever the source of an image element. */
export const isPictureAddress = (value: unknown): value is string => typeof value === 'string' && /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/.test(value.slice(0, 40));

/** Text up to the limit, cut at a line; the note says that there is more. */
export function boundedText(value: string, limit: number = PREVIEW_LIMITS.text): { text: string; cut: boolean } {
  if (value.length <= limit) return { text: value, cut: false };
  const head = value.slice(0, limit), line = head.lastIndexOf('\n'), word = head.lastIndexOf(' ');
  return { text: head.slice(0, line > limit * .6 ? line : word > limit * .6 ? word : limit), cut: true };
}
const START_ONLY = 'This is the start. Restore the item to see all of it.';
export const textPreview = (value: string, code = false): ItemPreview => {
  const { text, cut } = boundedText(value);
  return text.trim() ? { show: 'text', text, ...(code ? { code } : {}), ...(cut ? { note: START_ONLY } : {}) } : { show: 'none', note: 'This item is empty.' };
};
export function tablePreview(rows: string[][], total = rows.length, columns = Math.max(0, ...rows.map(row => row.length))): ItemPreview {
  const shown = rows.slice(0, PREVIEW_LIMITS.rows).map(row => row.slice(0, PREVIEW_LIMITS.columns));
  if (!shown.some(row => row.some(cell => cell.trim()))) return { show: 'none', note: 'This table is empty.' };
  const less = [total > shown.length ? `the first ${shown.length} of ${total.toLocaleString('en-US')} rows` : '', columns > PREVIEW_LIMITS.columns ? `the first ${PREVIEW_LIMITS.columns} of ${columns} columns` : ''].filter(Boolean);
  return { show: 'table', rows: shown, ...(less.length ? { note: `This shows ${less.join(' and ')}.` } : {}) };
}

// Bookkeeping that tells a person nothing about what an item holds.
const HIDDEN = /^(?:id|schema|version|v|hash|key|scope|nonce|embedding|etag|checksum|projectToWorldMemory|memoryProjection|memoryContract)$|(?:Id|Ids|_id|Hash|sha256|Sha256|Key|Token|Schema|Version|Fingerprint|Receipt)$/;
const MAIN_TEXT = ['body', 'text', 'markdown', 'answer', 'transcript', 'summary', 'description', 'note', 'notes', 'content'];
const NAMES = ['title', 'name', 'label', 'symbol', 'ticker', 'question', 'text'];
const fieldName = (key: string) => key.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().replace(/^./, letter => letter.toUpperCase());
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function scalar(key: string, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return Number.isFinite(value) ? value > 1e12 && value < 1e13 && /at$|time|date/i.test(key) ? new Date(value).toLocaleString() : value.toLocaleString('en-US', { maximumFractionDigits: 6 }) : '';
  if (typeof value !== 'string') return '';
  if (/^data:/.test(value)) return '';
  return ISO.test(value) && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : value.trim();
}
const nameOf = (value: unknown) => typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value)
  : isObject(value) ? NAMES.map(key => value[key]).find((found): found is string => typeof found === 'string' && Boolean(found.trim()))?.trim() ?? '' : '';

/** An item's own fields in plain words, for saved work with no reader of its own. Long text comes first, on its own. */
export function readableFields(value: unknown): { text: string; fields: Array<{ name: string; value: string }>; image?: string; more: boolean } {
  const texts: string[] = [], fields: Array<{ name: string; value: string }> = [];
  let image: string | undefined, more = false;
  const add = (name: string, shown: string) => { if (fields.length >= PREVIEW_LIMITS.fields) more = true; else fields.push({ name, value: shown }); };
  const visit = (object: Json, prefix: string, depth: number) => {
    for (const [key, item] of Object.entries(object)) {
      if (isPictureAddress(item)) { image ??= item; continue; }
      if (HIDDEN.test(key) || item === null || item === undefined || item === '') continue;
      const name = prefix && !['Data', 'Payload', 'Content', 'Result'].includes(prefix) ? `${prefix}: ${fieldName(key).toLowerCase()}` : fieldName(key);
      if (Array.isArray(item)) {
        if (!item.length) continue;
        const names = item.map(nameOf).filter(Boolean);
        if (names.length && names.some(entry => entry.length > 160)) texts.push(names.join('\n'));
        else add(name, names.length ? `${names.slice(0, 24).join(', ')}${names.length > 24 ? ` and ${names.length - 24} more` : ''}` : item.length === 1 ? '1 item' : `${item.length} items`);
      } else if (isObject(item)) { if (depth < 3) visit(item, fieldName(key), depth + 1); else more = true; }
      else {
        const shown = scalar(key, item);
        if (!shown) continue;
        if (typeof item === 'string' && (shown.length > 160 || (MAIN_TEXT.includes(key) && shown.length > 40))) texts.push(shown);
        else add(name, shown);
      }
    }
  };
  if (isObject(value)) visit(value, '', 0);
  else if (Array.isArray(value)) visit({ items: value }, '', 0);
  return { text: [...new Set(texts)].join('\n\n'), fields, image, more };
}

/** A value that a feature saved: a picture address, text, JSON text or an object. */
export function valuePreview(value: unknown): ItemPreview {
  if (isPictureAddress(value)) return { show: 'picture', image: value };
  if (typeof value === 'string') {
    const start = value.trimStart();
    if (/^[{[]/.test(start) && value.length < 4_000_000) try { return valuePreview(JSON.parse(value)); } catch { /* Not JSON: it is shown as it is. */ }
    return textPreview(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return textPreview(String(value));
  const { text, fields, image, more } = readableFields(value);
  const bounded = boundedText(text), title = fields.findIndex(field => field.name === 'Title' || field.name === 'Name');
  if (title >= 0) fields.splice(title, 1); // The item's name is already above its preview.
  if (!bounded.text && !fields.length && !image) return { show: 'none', note: 'This item holds nothing to show.' };
  return { show: 'fields', ...(bounded.text ? { text: bounded.text } : {}), ...(fields.length ? { fields } : {}), ...(image ? { image } : {}), ...(bounded.cut || more ? { note: START_ONLY } : {}) };
}
