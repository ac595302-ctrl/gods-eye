/** Writes the table of every news source, video channel and default radio station from the rows of checkMediaSources.ts.
 *
 *   node --import tsx scripts/writeMediaSourceReport.ts --rows=<file.ndjson> --out=docs/audits/MEDIA_SOURCES_<day>.md
 *
 * One line for each: works, slow, or the reason it does not, and what the person gets instead. No request is made here. */
import fs from 'node:fs';
import type { SourceRow } from './checkMediaSources';
import registry from '../src/features/global-feed/server/ingestion/sources/publisherFeedRegistry.json';

const flag = (name: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || '';
const rows = new Map<string, SourceRow>();
for (const line of fs.readFileSync(flag('rows'), 'utf8').split('\n')) {
  let row: SourceRow; try { row = JSON.parse(line); } catch { continue; }
  // "Not asked again" says that the check kept its distance, not what the publisher answered.
  if (/^Not asked/.test(row.failure || '') && rows.has(`${row.part}:${row.id}`)) continue;
  rows.set(`${row.part}:${row.id}`, row);
}
const known = registry as Record<string, { asleep?: string; verification?: string }>;
const of = (part: SourceRow['part']) => [...rows.values()].filter((row) => row.part === part).sort((a, b) => a.name.localeCompare(b.name));
const cell = (text: unknown) => String(text ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
const why = (text = '') => /HTTP (401|402|403|451)|answered 403/.test(text) ? 'refuses the app' : /HTTP 429/.test(text) ? 'asks to wait' : /HTTP (404|410)/.test(text) ? 'address gone' : /HTTP 5\d\d/.test(text) ? 'fault at the publisher'
  : /timed out|did not answer/i.test(text) ? 'no answer in time' : /ENOTFOUND/.test(text) ? 'site not found' : /CERT|SIGNATURE/.test(text) ? 'wrong certificate' : /no usable public feed/i.test(text) ? 'offers no public feed' : /ECONNREFUSED/.test(text) ? 'connection refused' : 'cannot be read';
const opens = (row: SourceRow) => !row.article ? '' : !/fallback|unresolved/.test(row.article.method) ? `text, ${row.article.characters.toLocaleString('en-US')} characters`
  : `preview and Source: ${{ 401: 'asks for an account', 402: 'asks other programs to pay', 403: 'refuses the app', 404: 'page gone', 429: 'asks to wait' }[row.article.status || 0] || (row.article.status === 200 ? 'text only for subscribers or in a browser' : 'no answer')}`;
const count = <T,>(list: T[], name: (item: T) => string) => { const all: Record<string, number> = {}; for (const item of list) { const key = name(item); all[key] = (all[key] || 0) + 1; } return Object.entries(all).sort((a, b) => b[1] - a[1]); };

const news = of('news'), answered = news.filter((row) => !row.failure), video = of('video'), radio = of('radio');
const text = answered.filter((row) => row.article && !/fallback|unresolved/.test(row.article.method));
const day = [...rows.values()].map((row) => row.checkedAt).sort().at(-1)!.slice(0, 10);
const lines = [
  `# News sources, video channels and radio stations, read on ${day}`, '',
  'Each one was read through the app’s own functions, under the app’s own name, at most six at a time and one at a time per site. A site that answered 401, 402, 403 or 429 was not asked again in that run. `scripts/checkMediaSources.ts` repeats the check and `scripts/writeMediaSourceReport.ts` writes this file.', '',
  '| | Checked | Answers | Does not |', '| --- | ---: | ---: | --- |',
  `| News sources | ${news.length} | ${answered.length} | ${count(news.filter((row) => row.failure), (row) => why(row.failure)).map(([name, n]) => `${n} ${name}`).join(', ')} |`,
  `| Newest article of each | ${answered.filter((row) => row.article).length} | ${text.length} with text | ${count(answered.filter((row) => row.article && !text.includes(row)), (row) => opens(row).replace(/^preview and Source: /, '')).map(([name, n]) => `${n} ${name}`).join(', ')} |`,
  `| Video channels | ${video.length} | ${video.filter((row) => !row.failure).length} | ${count(video.filter((row) => row.failure), (row) => why(row.failure)).map(([name, n]) => `${n} ${name}`).join(', ') || 'none'} |`,
  `| Radio stations | ${radio.length} | ${radio.filter((row) => row.play?.ok).length} | ${count(radio.filter((row) => !row.play?.ok), (row) => why(row.play?.failure || `HTTP ${row.play?.status}`)).map(([name, n]) => `${n} ${name}`).join(', ') || 'none'} |`, '',
  'A source marked “asleep” offered nothing when it was last looked at by hand. No page asks it; the background collector looks once in 30 days. A source that fails for another reason is asked again with growing waits.', '',
  '## Video channels', '', '“May play here” is what the video site answers about playing the newest video inside another app. The check did not play it.', '', '| Channel | Public feed | Newest | May play here |', '| --- | --- | --- | --- |',
  ...video.map((row) => `| ${cell(row.name)} | ${row.failure ? `${why(row.failure)} (${cell(row.failure)}); the last kept videos stay` : `answers${(row.tries || 1) > 1 ? ` at try ${row.tries}` : ''}, ${row.items} videos`} | ${row.newest?.slice(0, 10) || ''} | ${row.failure ? 'not known' : row.play?.ok ? 'yes' : 'no'} |`), '',
  '## Radio stations', '', 'The check read the first bytes of each stream. It did not listen to it in the app.', '', '| Station | List | Stream |', '| --- | --- | --- |',
  ...radio.map((row) => `| ${cell(row.name)} | ${cell(row.group)} | ${row.play?.ok ? `sends sound (${cell(row.play.type)}${row.play.hls ? ', HLS' : ''})` : `${why(row.play?.failure || `HTTP ${row.play?.status}`)}; the app says that it did not play`} |`), '',
  '## News sources', '', '| Source | Feed | Newest | Newest article | Photo |', '| --- | --- | --- | --- | --- |',
  ...news.map((row) => `| ${cell(row.name)} | ${row.failure ? `${why(row.failure)}${known[row.id]?.asleep ? ', asleep' : ''}` : `${row.items} reports${(row.ms || 0) > 3_000 ? ', slow' : ''}${row.undated ? `, ${row.undated} without a date` : ''}`} | ${row.newest?.slice(0, 10) || ''} | ${opens(row)} | ${row.photo?.ok ? 'yes' : row.failure ? '' : /no photo/.test(row.photo?.failure || '') || !row.photo ? 'none' : 'does not load'} |`), '',
];
fs.writeFileSync(flag('out'), lines.join('\n'));
console.log(lines.slice(4, 10).join('\n'));
