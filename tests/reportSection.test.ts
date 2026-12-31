import assert from 'node:assert/strict';
import {inSection, reportSection} from '../src/features/global-feed/runtime/reportSection';
import {classifyArticleTopics} from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import type {Article} from '../src/store/useNewsStore';
// The app's own reading of each report decides; every one of these carries the publishers' label "World".
let id = 0;
const report = (title: string, text: string, path = '/news/story'): Article => {
  const link = `https://publisher-${++id}.example${path}-${id}`;
  return {id: 'r' + id, title, contentSnippet: text, link, source: 'Publisher ' + id, pubDate: '2026-12-22T08:00:00Z', image: '', category: 'world', feedScopeTags: ['feed-category:WORLD'],
    articleTopics: classifyArticleTopics({title, contentSnippet: text, link} as any)} as Article;
};
const freedom = [report('Footballer receives the freedom of a borough', 'The Premier League midfielder was honoured by the town.', '/football/2026/honour'), report('Premier League star honoured at home', 'The soccer player took relatives to the ceremony.')];
assert.equal(reportSection(freedom[1]), 'other', 'A soccer story is about sport, whatever feed it came in.');
assert.equal(inSection('WORLD', freedom), false); assert.equal(inSection('SPORTS', freedom), true); assert.equal(inSection('ALL', freedom), true, 'It stays where it belongs.');
const chips = [report('Congress passes bill that tightens export controls on AI chips', 'The government in China threatened retaliation over the artificial intelligence bill, and diplomacy continues.'), report('AI chip makers fall after the vote', 'Artificial intelligence companies lost value.')];
assert.equal(reportSection(chips[0]), 'world'); assert.equal(inSection('WORLD', chips), true, 'A technology subject beside politics keeps the story.');
const outage = [report('Console network down for hours', 'Technology companies say that the outage of the games network is repaired.'), report('Players locked out', 'A games network did not answer.', '/games/outage')];
assert.equal(inSection('WORLD', outage), false);
// A subject that the app does not know decides nothing, and a publisher's own section speaks only then.
const quiet = report('Family thanks the town', 'They were glad.'); assert.equal(reportSection(quiet), undefined); assert.equal(inSection('WORLD', [quiet]), true);
assert.equal(reportSection(report('Hearing ends', 'The panel will decide in spring.', '/sport/football/hearing')), 'other');
assert.equal(reportSection(report('Court convicts medical team after the death of a footballer', 'The judge sentenced the doctors. The lawsuit of the family goes on in another court.', '/football/2026/trial')), 'world', 'A court case about a player is not a match report.');
console.log('ok coverage sections');
