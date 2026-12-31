import assert from 'node:assert/strict';
import { projectSituationChecks } from '../src/features/world-map/ui/situationChecks';
import type { SituationWatch } from '../src/features/world-map/ui/situation';

const at = '2026-12-27T12:00:00.000Z';
const marks: SituationWatch['verified'] = [
  { id: 'one', at, title: 'Current report', canonicalArticleId: 'article-1', canonicalRevisionId: 'revision-1', url: 'https://old.example/story', note: 'Checked' },
  { id: 'two', at, title: 'Withdrawn headline', canonicalArticleId: 'article-2', canonicalRevisionId: 'revision-2', url: 'https://old.example/private', note: 'Do not leak' },
  { id: 'three', at, title: 'Incomplete identity', canonicalArticleId: 'article-3', url: 'https://old.example/incomplete' },
  { id: 'four', at, title: 'Operator link', url: 'https://public.example/story' },
];
const projected = projectSituationChecks(marks, (source, title) => source.canonicalArticleId === 'article-1' && title === 'Current report'
  ? { articleId: 'article-1', revisionId: 'revision-1', title, url: 'https://public.example/current', publisher: 'Public source', publishedAt: null }
  : undefined);
assert.deepEqual(projected.map(item => item.state), ['current', 'unavailable', 'unavailable', 'link']);
assert.equal(projected[0].state === 'current' && projected[0].mark.url, 'https://public.example/current');
assert.deepEqual(projected[1], { state: 'unavailable', id: 'two', at });
assert.deepEqual(projected[2], { state: 'unavailable', id: 'three', at });
assert.doesNotMatch(JSON.stringify(projected), /Withdrawn headline|Do not leak|old\.example/);
assert.equal(marks[1].title, 'Withdrawn headline', 'the original operator decision stays intact for recovery');
console.log('Situation checks show only current editions or explicitly identified operator links.');
