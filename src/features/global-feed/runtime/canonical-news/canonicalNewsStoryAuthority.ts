import { canonicalNewsStoryIdentity, canonicalNewsStoryLabel, isCanonicalNewsJunkIdentitySignal, normalizeCanonicalNewsStoryKey } from './canonicalNewsIdentity';
import { isCanonicalNewsFeedTopic } from './canonicalNewsFeedTopic';

export type CanonicalNewsRelatedStory = {
  id: string;
  storyKey: string;
  label: string;
  topic?: string | null;
  lastObservedAt?: string | null;
};

function distinctiveTokens(value: unknown) {
  return new Set(String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 3));
}

function titleOverlapScore(label: string, title: string) {
  const left = distinctiveTokens(label);
  const right = distinctiveTokens(title);
  if (!left.size || !right.size) return 0;
  let hits = 0;
  for (const token of left) if (right.has(token)) hits += 1;
  return hits / Math.max(left.size, right.size);
}

function coverageStoryKey(coverageClusterId?: string | null) {
  const cluster = normalizeCanonicalNewsStoryKey(coverageClusterId);
  if (!cluster) return '';
  return canonicalNewsStoryIdentity({ title: 'coverage', storyKey: cluster });
}

export function isCanonicalNewsJunkStory(story: CanonicalNewsRelatedStory | null | undefined): boolean {
  if (!story) return false;
  return isCanonicalNewsJunkIdentitySignal(story.topic)
    || isCanonicalNewsJunkIdentitySignal(story.storyKey)
    || isCanonicalNewsJunkIdentitySignal(story.label);
}

export function selectCanonicalNewsStoryAuthority(input: {
  stories: CanonicalNewsRelatedStory[];
  observationStoryId?: string | null;
  observationStoryIds?: string[];
  coverageClusterId?: string | null;
  revisionTitle?: string;
}): {
  primary: CanonicalNewsRelatedStory | null;
  related: CanonicalNewsRelatedStory[];
} {
  const related = [...input.stories].filter((story) => story?.id);
  if (!related.length) return { primary: null, related: [] };
  const observationStoryId = String(input.observationStoryId || '');
  const observationStoryIds = new Set(
    (input.observationStoryIds || []).map((id) => String(id || '')).filter(Boolean),
  );
  if (observationStoryId) observationStoryIds.add(observationStoryId);
  const coverageKey = coverageStoryKey(input.coverageClusterId);
  const title = String(input.revisionTitle || '');
  const ranked = related.map((story, index) => {
    let score = 0;
    if (observationStoryId && story.id === observationStoryId) score += 100;
    if (observationStoryIds.has(story.id)) score += 60;
    if (coverageKey && story.storyKey === coverageKey) score += 80;
    if (isCanonicalNewsFeedTopic(story.topic)) score += 40;
    else if (isCanonicalNewsJunkStory(story)) score -= 200;
    else if (String(story.topic || '').trim()) score -= 50;
    score += titleOverlapScore(story.label, title) * 30;
    const recency = Date.parse(String(story.lastObservedAt || '')) || 0;
    score += recency / 1e15;
    score -= index * 0.0001;
    return { story, score };
  }).sort((left, right) => right.score - left.score || left.story.id.localeCompare(right.story.id));
  let primary = ranked[0]?.story || related[0];
  if (primary && isCanonicalNewsJunkStory(primary) && title) {
    primary = {
      ...primary,
      storyKey: canonicalNewsStoryIdentity({ title, topic: null }),
      label: canonicalNewsStoryLabel(title),
      topic: null,
    };
  }
  return {
    primary,
    related: primary
      ? [primary, ...related.filter((story) => story.id !== primary.id)]
      : related,
  };
}

export function selectNextCanonicalNewsQueueItem(
  previousIds: string[],
  actedId: string,
  nextIds: string[],
): string | null {
  if (nextIds.includes(actedId)) return actedId;
  const index = previousIds.indexOf(actedId);
  const after = previousIds.slice(index + 1).find((id) => nextIds.includes(id));
  if (after) return after;
  const before = [...previousIds.slice(0, Math.max(0, index))].reverse().find((id) => nextIds.includes(id));
  return before || nextIds[0] || null;
}
