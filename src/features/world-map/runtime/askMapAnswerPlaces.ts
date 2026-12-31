import type { ResearchCitation } from '../../../shared/externalResearch';
import type { MapResearchPoint } from '../../../shared/mapResearch';
import type { ResearchView } from '../../../shared/researchView';
import { investigationUrlKey } from '../../../shared/investigationLensMatch';
import { citedSources } from '../../ask-ai/runtime/citedSources';

/** The places an Ask Map answer is about (F-431, 21 Dec 2026). They come from the answer itself: the records and
 * articles it cites, and the places it names that the map has a report for. What the run only looked at is not a place
 * of the answer: the chips used to be the first records the run inspected, which were traffic cameras. */
export type AnswerPlace = {
  id: string; lat: number; lng: number;
  /** The record's own title, for its card on the globe. */
  title: string;
  /** What the chip says: the place's name, or the record's title where the record names no place. */
  name: string;
  place?: string; source?: string; layerId: string;
  /** Reports the captured map has at this place. */
  reports: number;
};
type Story = { id: string; title: string; source?: string; place?: string; lat: number; lng: number; at?: number | null; articleIds: readonly string[]; url?: string; layerIds?: readonly string[] };
export const ANSWER_PLACE_LIMIT = 8;

/** Whole regions: an answer that says "Europe" names no point on the map. */
const REGIONS = new Set(['global', 'world', 'north america', 'south america', 'latin america', 'central america', 'europe', 'middle east', 'africa', 'asia', 'asia-pacific', 'asia pacific', 'oceania', 'antarctica']);
const LETTER = /[\p{L}\p{N}]/u;
/** Where a place's name stands in the answer as whole words, or -1. "Washington, DC" is also found as "Washington DC". */
function nameAt(answer: string, label: string) {
  const names = [label, label.replace(/,\s*/g, ' '), label.split(',')[0]].map(name => name.trim()).filter((name, index, all) => name.length > 2 && all.indexOf(name) === index);
  for (const name of names) for (let at = answer.indexOf(name); at >= 0; at = answer.indexOf(name, at + 1)) {
    if (!LETTER.test(answer[at - 1] || ' ') && !LETTER.test(answer[at + name.length] || ' ')) return at;
  }
  return -1;
}
const spot = (point: { lat: number; lng: number }) => `${point.lat.toFixed(2)},${point.lng.toFixed(2)}`;

export function askMapAnswerPlaces(input: { answer: string; citations: readonly ResearchCitation[]; points: readonly MapResearchPoint[]; stories: readonly Story[]; view?: ResearchView | null }): AnswerPlace[] {
  const { answer } = input;
  if (!answer.trim()) return [];
  // Code blocks (an interactive view) and link addresses are not the answer's words.
  const words = answer.replace(/```[\s\S]*?```/g, block => ' '.repeat(block.length)).replace(/\]\([^)\s]*\)/g, link => ' '.repeat(link.length));
  const pointById = new Map(input.points.map(point => [point.id, point])), viewById = new Map((input.view?.points || []).map(point => [point.id, point]));
  const storyById = new Map(input.stories.map(story => [story.id, story])), storyByArticle = new Map<string, Story>();
  const atPlace = new Map<string, { story: Story; reports: number }>();
  for (const story of input.stories) {
    const url = story.url && investigationUrlKey(story.url);
    for (const key of [...story.articleIds, ...(url ? [url] : [])]) if (!storyByArticle.has(key)) storyByArticle.set(key, story);
    if (!story.place) continue;
    const known = atPlace.get(story.place);
    if (!known) atPlace.set(story.place, { story, reports: 1 });
    else { known.reports++; if ((story.at ?? 0) > (known.story.at ?? 0)) known.story = story; }
  }
  const found: Array<{ at: number; cited: boolean; place: AnswerPlace }> = [];
  const fromStory = (story: Story): AnswerPlace => ({ id: story.id, lat: story.lat, lng: story.lng, title: story.title, name: story.place || story.title, ...(story.place ? { place: story.place } : {}), ...(story.source ? { source: story.source } : {}),
    layerId: pointById.get(story.id)?.layerId || story.layerIds?.[0] || 'newsWorld', reports: story.place ? atPlace.get(story.place)!.reports : 1 });
  citedSources(answer, input.citations).forEach((citation, index, all) => {
    // The order of the citations, spread over the answer when a marker's own position is not in the words (a view block).
    const marker = words.indexOf(`[${citation.id}]`), at = marker >= 0 ? marker : words.length * (index + 1) / (all.length + 1);
    const story = storyById.get(citation.remoteId) || storyByArticle.get(citation.remoteId) || (citation.url ? storyByArticle.get(investigationUrlKey(citation.url) || '') : undefined);
    if (story) { found.push({ at, cited: true, place: fromStory(story) }); return; }
    if (citation.provider !== 'map') return;
    const point = pointById.get(citation.remoteId) || viewById.get(citation.remoteId);
    if (point) found.push({ at, cited: true, place: { id: point.id, lat: point.lat, lng: point.lng, title: point.title, name: 'place' in point && point.place ? point.place : point.title, ...('place' in point && point.place ? { place: point.place } : {}), ...(point.source ? { source: point.source } : {}), layerId: point.layerId, reports: 0 } });
  });
  for (const [label, entry] of atPlace) {
    if (REGIONS.has(label.toLowerCase())) continue;
    const at = nameAt(words, label);
    if (at >= 0) found.push({ at, cited: false, place: fromStory(entry.story) });
  }
  // One entry per place: the cited record speaks for it, at the first position the answer gives it.
  const places = new Map<string, { at: number; cited: boolean; place: AnswerPlace }>();
  for (const item of found) {
    const key = item.place.place?.toLowerCase() || spot(item.place), known = places.get(key);
    if (!known) places.set(key, { ...item });
    else { if (item.cited && !known.cited) { known.place = item.place; known.cited = true; } known.at = Math.min(known.at, item.at); }
  }
  return [...places.values()].sort((a, b) => a.at - b.at).slice(0, ANSWER_PLACE_LIMIT).map(item => item.place);
}
