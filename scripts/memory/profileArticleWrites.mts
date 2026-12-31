/** What one news article writes to Unified Memory, by table and index.
 *
 *   GODS_EYE_DATA_DIR=<copy of a profile's data folder> node --import tsx scripts/memory/profileArticleWrites.mts [articles] [per commit]
 *
 * Runs synthetic articles through the app's own admission and delivery on a COPY of a store, reads the write-ahead log they
 * leave, and maps every page to the table or index that owns it. Reports pages per article (each page counts once per
 * commit, as it is written once per commit) and the pages that repeat between commits. Never point it at a live profile. */
import fs from 'node:fs';
import path from 'node:path';
import { pageOwners, walFrames } from './sqlitePages.mjs';

const folder = process.env.GODS_EYE_DATA_DIR;
if (!folder || folder.includes('GodsEyeDesktopPreview/')) throw Error('Set GODS_EYE_DATA_DIR to a copy of a data folder.');
const articles = Number(process.argv[2] || 40), together = Number(process.argv[3] || 1);
const { getIntelRuntimeStore } = await import('../../src/platform/memory/server/intelRuntimeStore');
const { getWorkspaceDb } = await import('../../src/platform/workspace/server/workspaceStore');
const { automaticallyProjectUnifiedNewsArticles } = await import('../../src/features/global-feed/server/canonical/canonicalNewsBridge');
const store = getIntelRuntimeStore(), db = getWorkspaceDb(), file = path.join(folder, 'workspace.sqlite');
db.pragma('wal_autocheckpoint = 0'); db.pragma('wal_checkpoint(TRUNCATE)');
const before = fs.statSync(file).size / 4096;
const tables = (db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND sql NOT LIKE '%VIRTUAL%' AND sql NOT LIKE '%WITHOUT ROWID%' AND name GLOB 'intel_*'").all() as Array<{ name: string }>).map(row => row.name);
const highest = () => new Map(tables.map(name => [name, Number((db.prepare(`SELECT max(rowid) AS top FROM "${name}"`).get() as { top: number | null }).top || 0)]));
const rowsBefore = highest();
const words = 'council leaders approve transport plan after talks over budget security trade energy climate election court ruling market rates growth'.split(' ');
const run = Date.now().toString(36), publishers = ['Reuters', 'Associated Press', 'BBC News', 'Al Jazeera', 'The Guardian', 'NPR', 'CNBC', 'France 24'];
const article = (index: number) => ({
  id: `profile-${run}-${index}`, title: `Profile ${run} ${index}: ${Array.from({ length: 8 }, (_, k) => words[(index * 7 + k * 3) % words.length]).join(' ')}`, link: `https://example.org/${run}/${index}`, source: publishers[index % 8], pubDate: new Date().toISOString(),
  summary: Array.from({ length: 60 }, (_, k) => words[(index * 5 + k) % words.length]).join(' '), content: Array.from({ length: 120 }, (_, k) => words[(index * 3 + k) % words.length]).join(' '), category: 'WORLD', topics: ['WORLD'],
}) as never;
const started = performance.now();
for (let from = 0; from < articles; from += together) store.inOneCommit(() => automaticallyProjectUnifiedNewsArticles(Array.from({ length: Math.min(together, articles - from) }, (_, k) => article(from + k)), { topic: 'WORLD', writer: store }));
const ms = performance.now() - started, frames = walFrames(file + '-wal');
const roots = db.prepare("SELECT name, rootpage FROM sqlite_schema WHERE rootpage > 0").all() as Array<{ name: string; rootpage: number }>;
// The owners as they were before the run are read from the file; pages the run added are past its end.
const owners = pageOwners(file, roots), rows = new Map<string, { frames: number; pages: Set<number> }>();
for (const { page } of frames) {
  const name = page > before ? 'new pages' : owners.owner(page), row = rows.get(name) || { frames: 0, pages: new Set<number>() };
  row.frames++; row.pages.add(page); rows.set(name, row);
}
const all = new Set(frames.map(frame => frame.page));
console.log(JSON.stringify({ articles, perCommit: together, commits: frames.filter(frame => frame.commit).length, msPerArticle: Math.round(ms / articles), framesPerArticle: +(frames.length / articles).toFixed(1), distinctPagesPerArticle: +(all.size / articles).toFixed(1), walKBPerArticle: Math.round(frames.length * 4.1 / articles) }));
const table = [...rows].map(([name, row]) => ({ name, frames: row.frames / articles, pages: row.pages.size / articles })).sort((a, b) => b.frames - a.frames);
for (const row of table.slice(0, Number(process.env.TOP || 45))) console.log(`${row.frames.toFixed(1).padStart(6)} ${row.pages.toFixed(1).padStart(6)}  ${row.name}`);
const rowsAfter = highest();
console.log('rows added per article: ' + tables.map(name => ({ name, rows: (rowsAfter.get(name)! - rowsBefore.get(name)!) / articles })).filter(row => row.rows > 0).sort((a, b) => b.rows - a.rows).map(row => `${row.name.replace(/^intel_(world_memory_)?/, '')} ${row.rows.toFixed(1)}`).join(', '));
process.exit(0);
