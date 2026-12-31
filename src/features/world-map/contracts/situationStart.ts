import { z } from 'zod';
import { matchesSituationWords } from './situationFilter';

/** Only a form draft crosses a window boundary. Never trust a sender to
 * provide a saved ID, a checked answer, an evidence mark or a private URL. */
export const situationStartSchema = z.object({
  version: z.literal(1),
  from: z.enum(['story', 'place', 'search']),
  title: z.string().trim().min(1).max(300),
  place: z.string().trim().min(1).max(120),
  storyId: z.string().regex(/^[\w.-]{1,256}$/).optional(),
  words: z.array(z.string().trim().min(1).max(40)).max(12),
  camera: z.object({
    lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180),
    range: z.number().finite().min(1_000).max(10_000_000),
  }).strict(),
}).strict();
export type SituationStart = z.infer<typeof situationStartSchema>;
type Place = { lat: number; lng: number; range?: number; label: string };
const text = (value: unknown, max: number) => typeof value !== 'string' ? '' :
  value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/g, ' ').trim().slice(0, max).replace(/[\ud800-\udbff]$/, '').trim();
export const situationStartName = (title: string) => text(title, 80);

export function situationStart(from: SituationStart['from'], place: Place, story?: {
  id?: string; title: string; tags?: readonly string[]; summary?: string; privateSourceType?: string;
  modelGenerated?: boolean; synthetic?: boolean;
}): SituationStart | null {
  if (story?.privateSourceType || story?.modelGenerated || story?.synthetic || (from === 'story') !== !!story) return null;
  const label = text(place.label, 120), words = new Map<string, string>();
  // Transport tags are not topics. Only suggest phrases present in a field
  // the watch actually searches, so it can find its originating article.
  const fields = [story?.title, story?.summary, label].map(v => text(v, 3000).normalize('NFC').toLowerCase());
  if (Array.isArray(story?.tags)) for (const value of story.tags.slice(0, 100)) {
    const term = text(value, 120).replace(/^#/, '').replace(/[-_]/g, ' ').trim();
    const key = term.normalize('NFC').toLowerCase();
    if (!words.has(key) && term.length <= 40 && /[\p{L}\p{N}]/u.test(key) && !/[,=:/]/.test(term) && fields.some(field => matchesSituationWords(field, [key])))
      words.set(key, label.normalize('NFC').toLowerCase() === key ? label : term);
    if (words.size === 12) break;
  }
  if (!words.size && label.length <= 40 && !label.includes(',') && /[\p{L}\p{N}]/u.test(label)) words.set(label, label);
  const draft = situationStartSchema.safeParse({
    version: 1, from, title: text(story?.title || label, 300), place: label,
    camera: { lat: place.lat, lng: place.lng, range: place.range ?? 240_000 },
    ...(story?.id && /^[\w.-]{1,256}$/.test(story.id) ? { storyId: story.id } : {}),
    words: [...words.values()],
  });
  return draft.success ? draft.data : null;
}
