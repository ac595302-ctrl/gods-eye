import { CURATED_CHANNELS, VIDEO_CATEGORIES, type VideoCategory, type VideoItem } from '../shared/videoFeed';

/** What the overview's Videos show (22 Dec 2026): a subject, or the channels the person picked. A display choice kept in
 * this browser; at most 60 channels. */
export type VideoSubject = 'FOR_YOU' | VideoCategory;
export interface VideoChoice { subject: VideoSubject; channels: string[] }
export const VIDEO_SUBJECTS: ReadonlyArray<{ id: VideoSubject; label: string }> = [
  { id: 'FOR_YOU', label: 'For you' }, { id: 'WORLD', label: 'World' }, { id: 'FINANCE', label: 'Business' }, { id: 'TECHNOLOGY', label: 'Technology' }, { id: 'SPORTS', label: 'Sports' }, { id: 'CYBERSECURITY', label: 'Security' },
];
const KEY = 'gods-eye:widget-videos:v1', MOST = 60;
export function readVideoChoice(): VideoChoice {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<VideoChoice> | null;
    const subject = saved?.subject === 'FOR_YOU' || VIDEO_CATEGORIES.includes(saved?.subject as VideoCategory) ? saved!.subject! : 'FOR_YOU';
    return { subject, channels: Array.isArray(saved?.channels) ? saved.channels.filter((id): id is string => typeof id === 'string' && /^[\w-]{4,80}$/.test(id)).slice(0, MOST) : [] };
  } catch { return { subject: 'FOR_YOU', channels: [] }; }
}
export function keepVideoChoice(choice: VideoChoice) { try { localStorage.setItem(KEY, JSON.stringify({ subject: choice.subject, channels: choice.channels.slice(0, MOST) })); } catch { /* kept until the page closes */ } }
/** The feed to read: picked channels can stand in any subject, so all of them are read once and filtered here. */
export const videoCategoryToRead = (choice: VideoChoice) => choice.channels.length || choice.subject === 'FOR_YOU' ? 'ALL' : choice.subject;
export const videosOfChoice = (items: readonly VideoItem[], choice: VideoChoice) => choice.channels.length ? items.filter(item => choice.channels.includes(item.channel.id)) : [...items];
export function videoChoiceLabel(choice: VideoChoice, names: ReadonlyMap<string, string>) {
  if (!choice.channels.length) return VIDEO_SUBJECTS.find(subject => subject.id === choice.subject)!.label;
  const first = names.get(choice.channels[0]) || CURATED_CHANNELS.find(channel => channel.id === choice.channels[0])?.name;
  return choice.channels.length === 1 && first ? first : `${choice.channels.length} channels`;
}
