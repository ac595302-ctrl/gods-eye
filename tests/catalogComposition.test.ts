import assert from 'node:assert/strict';
import { beforeMemoryPaging } from './reviewedMemoryPage';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {requireGitHistory} from './gitHistory';
requireGitHistory('catalogComposition', ["41bdcce3", "e9d9abdd"]);
const ledger=JSON.parse(fs.readFileSync('tests/ledgers/world-memory-catalog-extraction.json','utf8'));
// Reviewed edits merged on main after b885b506 (listed in the ledger) are reversed first, exactly, in order.
const mainEdits=JSON.parse(fs.readFileSync('tests/ledgers/catalog-reviewed-main-edits.json','utf8'));
const headSource=beforeMemoryPaging(ledger.module, fs.readFileSync(ledger.module,'utf8'));
// F-043/F-058 qualify the policy-first candidate scope via unifiedMemorySearch
// and memoryModelUsePolicy. Keep the older extraction fingerprint exact.
// 23 Nov (48e28227): exactMatchesOnly (skip the discarded word-search page) is the only change since 41bdcce3. Reverse
// its exact blocks and the reviewed 41bdcce3 version must remain.
const exactOnly:[string,string][]=[
 ["    /** One-shot search side lane; never changes chronological cursor order. */\n    includeExactLabelMatches?: boolean;\n    /** Only the exact label and alias matches (with includeExactLabelMatches): no chronological page and no total.\n     * The ranked word lane supplies its own hits and discarded the page, whose word-search scan of a cold database took\n     * 4.6 s (23 Nov, measured on a clone of the operator store). */\n    exactMatchesOnly?: boolean;",
  "    /** One-shot search side lane; never changes chronological cursor order. */\n    includeExactLabelMatches?: boolean;"],
 ["    const rows = input.exactMatchesOnly && input.includeExactLabelMatches ? [] as any[] : timer.stage('pageMs', () => {","    const rows = timer.stage('pageMs', () => {"],
 ["    const total = includeTotal && !(input.exactMatchesOnly && input.includeExactLabelMatches)\n      ? timer.stage('countMs',","    const total = includeTotal\n      ? timer.stage('countMs',"],
];
// 25 Nov (Claude): a small source or app scope drives the read by record id (22 s to 25 ms on a clone of the operator's
// store; Predictions and the light outlook read one source). Reverse those two exact blocks too.
exactOnly.push(
 ["/** Up to this many records in a source or app scope, the catalog reads them by id instead of walking every live record. */\nconst SMALL_SCOPE=2000;\nexport type WorldMemoryCatalogInput = {","export type WorldMemoryCatalogInput = {"],
 ["      else if(!input.includeDeleted&&(!input.collection||['all','sources'].includes(input.collection)))index='INDEXED BY idx_world_memory_objects_live_updated';\n      // A small source or app scope drives the read by record id (25 Nov 2026: Predictions' scope of one source made the\n      // newest-first index walk all 62k live records, evaluating every admission check on each, 22 s cold or warm). The\n      // scope set is index-only to count; a broad scope keeps the newest-first walk, which stops at the page limit.\n      if(index==='INDEXED BY idx_world_memory_objects_live_updated'&&(input.sourceIds||input.provenance)){\n        const scopeParams:unknown[]=[];\n        const scope=reader.db.prepare(`SELECT count(*) n FROM (${objectIdsInSourceScopeSql(input.provenance,input.sourceIds,scopeParams)} LIMIT ${SMALL_SCOPE+1})`).get(...scopeParams) as {n:number};\n        if(scope.n<=SMALL_SCOPE)index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';\n      }",
  "      else if(!input.includeDeleted&&(!input.collection||['all','sources'].includes(input.collection)))index='INDEXED BY idx_world_memory_objects_live_updated';"],
);
// 25 Nov (Claude): a selective keyword drives the read by record id through the covering keyword index (migration 66;
// 12.9-19 s cold to under 0.5 s on a clone of the operator store). Reverse that block and its three query lines first.
exactOnly.unshift(
 ["      // A selective keyword drives the read by record id as well (25 Nov 2026: 'SPHEREx' matched one record, yet the\n      // newest-first walk ran every admission and source check on all 64k live records first: 8.6-19 s cold on a clone\n      // of the operator store; the Library search took 16.8 s in the app). The keyword alone is counted on the bare\n      // records, with no checks; when few match, the page reads only those ids and still applies every filter above\n      // (same results, same order). A broad keyword keeps the newest-first walk, which stops at the page limit.\n      let keywordScope='';const keywordParams:unknown[]=[];\n      if(index==='INDEXED BY idx_world_memory_objects_live_updated'&&likeStatus==='match'){\n        const bare:string[]=[],bareParams:unknown[]=[];\n        pushWorldMemoryLikeQuery(bare,bareParams,input.query,searchColumns.map(column=>column.replace(/\\bo\\./g,'k.')));\n        // Through the covering keyword index (migration 66): only the searched columns are read, never whole rows.\n        const candidates=`SELECT k.id FROM intel_world_memory_objects k INDEXED BY idx_wm_objects_search_text WHERE k.deleted_at IS NULL AND ${bare.join(' AND ')}`;\n        const found=reader.db.prepare(`SELECT count(*) n FROM (${candidates} LIMIT ${SMALL_SCOPE+1})`).get(...bareParams) as {n:number};\n        if(found.n<=SMALL_SCOPE){index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';keywordScope=` AND o.id IN (${candidates})`;keywordParams.push(...bareParams);}\n      }\n      const scoped=where?`${where}${keywordScope}`:keywordScope?`WHERE 1${keywordScope}`:'';\n",
  ""],
 ["      if(!anchors.length)return reader.db.prepare(`${select} FROM intel_world_memory_objects o ${index} ${scoped} ${order} LIMIT ? OFFSET ?`).all(...params,...keywordParams,limit+1,offset) as any[];",
  "      if(!anchors.length)return reader.db.prepare(`${select} FROM intel_world_memory_objects o ${index} ${where} ${order} LIMIT ? OFFSET ?`).all(...params,limit+1,offset) as any[];"],
 ["first=reader.db.prepare(`${select} FROM intel_world_memory_objects o INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ${scoped} AND o.id IN (${marks}) ${order}`).all(...params,...keywordParams,...anchors) as any[];",
  "first=reader.db.prepare(`${select} FROM intel_world_memory_objects o INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ${where} AND o.id IN (${marks}) ${order}`).all(...params,...anchors) as any[];"],
 ["reader.db.prepare(`${select} FROM intel_world_memory_objects o ${index} ${scoped} AND o.id NOT IN (${marks}) ${order} LIMIT ? OFFSET ?`).all(...params,...keywordParams,...anchors,remaining,Math.max(0,offset-first.length))",
  "reader.db.prepare(`${select} FROM intel_world_memory_objects o ${index} ${where} AND o.id NOT IN (${marks}) ${order} LIMIT ? OFFSET ?`).all(...params,...anchors,remaining,Math.max(0,offset-first.length))"]
);
// 27 Nov (Claude): a plain word query takes its candidates from the records' full-text index (3.8-4.7 s cold to under
// 0.5 s for 'Texas county' on a clone of the operator store after the World Map registry import), with the exact old
// read as the fallback. Reverse the wrapper and the candidate block first.
exactOnly.unshift(
 ["/** Full-text pre-filter for a plain word query (27 Nov 2026). The catalog's keyword search is a substring LIKE over\n * label, description, aliases and identifiers, which reads every record: measured on a copy of the operator store\n * after the World Map registry import (124,378 records), 3.8 s cold for \"Texas county\" against 0.04 s for the same\n * words in the records' full-text index. For a one-page read without totals, the words first select candidates from\n * the full-text index (word prefixes) and the unchanged LIKE conditions then apply to those candidates only. If that\n * returns fewer records than asked (an identifier, a fragment inside a word, a filtered-out candidate), the read runs\n * again exactly as before, so a sparse result is never cut short. */\nconst FTS_WORD=/^[\\p{L}\\p{N}]{3,}$/u;\nconst FULL_TEXT_SCOPE=5_000;\nexport function catalogFullTextQuery(query:unknown){\n  const text=String(query||'').trim();\n  if(!text||/^(text|topic):/.test(text))return null;\n  const words=text.toLowerCase().split(/[^\\p{L}\\p{N}]+/u).filter(Boolean);\n  if(!words.length||words.length>8||!words.every(word=>FTS_WORD.test(word)))return null;\n  return words.map(word=>`\"${word}\"*`).join(' AND ');\n}\nexport function readWorldMemoryCatalog(reader:WorldMemoryCatalogReader,input:WorldMemoryCatalogInput={}):WorldMemoryCatalogResult{\n  const fullText=catalogFullTextQuery(input.query);\n  if(fullText&&!input.includeDeleted&&input.includeTotal===false&&!input.after&&!input.offset&&!input.wordSearch&&!input.objectIds){\n    const limit=Math.max(1,Math.min(Number(input.limit||250),2_000));\n    const fast=readWorldMemoryCatalogOnce(reader,input,fullText);\n    if(fast.objects.length>=limit)return fast;\n  }\n  return readWorldMemoryCatalogOnce(reader,input,null);\n}\nfunction readWorldMemoryCatalogOnce(reader:WorldMemoryCatalogReader,input:WorldMemoryCatalogInput,fullText:string|null):WorldMemoryCatalogResult{",
  "export function readWorldMemoryCatalog(reader:WorldMemoryCatalogReader,input:WorldMemoryCatalogInput={}):WorldMemoryCatalogResult{"],
 ["      // Full-text candidates (27 Nov 2026): counting them takes milliseconds, where the covering-index count reads the\n      // whole index (3.3 s cold after the registry import). Up to FULL_TEXT_SCOPE candidates, the page reads only\n      // those ids; the LIKE conditions and every filter still apply, so a match is still a substring match.\n      if(fullText&&index==='INDEXED BY idx_world_memory_objects_live_updated'&&likeStatus==='match'){\n        const found=reader.db.prepare(`SELECT count(*) n FROM (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ? LIMIT ${FULL_TEXT_SCOPE+1})`).get(fullText) as {n:number};\n        if(found.n<=FULL_TEXT_SCOPE){index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';\n          keywordScope=' AND o.id IN (SELECT k.id FROM intel_world_memory_objects k WHERE k.rowid IN (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ?))';keywordParams.push(fullText);}\n      }\n      if(!keywordScope&&index==='INDEXED BY idx_world_memory_objects_live_updated'&&likeStatus==='match'){",
  "      if(index==='INDEXED BY idx_world_memory_objects_live_updated'&&likeStatus==='match'){"],
);
// 30 Nov (Claude, owner: connections never finished while news was collected): a relation page may continue below the last
// relation it read instead of at an offset. Reverse those two exact blocks first.
exactOnly.unshift(
 ["    /** Continue a relation page below this position (updated_at, id) instead of at an offset, so new relations committed\n     * between two pages cannot shift the next page. */\n    relationAfter?: { updatedAt: string; id: string };\n",""],
 ["      if(input.relationAfter){relationClauses.push('(r.updated_at < ? OR (r.updated_at = ? AND r.id < ?))');relationParams.push(input.relationAfter.updatedAt,input.relationAfter.updatedAt,input.relationAfter.id);}\n",""],
);
// 27 Nov (Claude, owner decision "Yes, speed it up"): a Library read with a total counts whole-word matches through
// the full-text index, and its count and Places type test seek those ids (Texas in Places: 20 s to 0.8 s cold on a
// clone of the operator store). Reverse those blocks first.
exactOnly.unshift(
 [" * again exactly as before, so a sparse result is never cut short.\n *\n * A read with a total (the Library) counts whole-word matches (owner decision, 27 Nov 2026: \"Yes, speed it up\"): every\n * page and the total take only records whose indexed words start with each query word, so \"austin\" finds Austin and\n * Austintown but no longer \"Kaustinen\". The LIKE conditions and every filter still apply to those records. A query\n * with a digit (an identifier) keeps the substring search. Measured before on the operator\n * store copy: 5.4 s for \"Texas\" with its total. */\n",
  " * again exactly as before, so a sparse result is never cut short. */\n"],
 ["  const eligible=Boolean(fullText)&&!input.includeDeleted&&!input.wordSearch&&!input.objectIds;\n  // Identifiers (words with a digit: Q1439, 4736286) are not in the full-text index: they keep the substring search.\n  // A word with no whole-word match finds nothing (a substring rescan of every record took 12 s for an empty tab).\n  if(eligible&&input.includeTotal!==false&&!/\\d/.test(String(input.query)))return readWorldMemoryCatalogOnce(reader,input,fullText,true);\n  if(eligible&&input.includeTotal===false&&!input.after&&!input.offset){\n",
  "  if(fullText&&!input.includeDeleted&&input.includeTotal===false&&!input.after&&!input.offset&&!input.wordSearch&&!input.objectIds){\n"],
 ["    const fast=readWorldMemoryCatalogOnce(reader,input,fullText,false);\n",
  "    const fast=readWorldMemoryCatalogOnce(reader,input,fullText);\n"],
 ["  return readWorldMemoryCatalogOnce(reader,input,null,false);\n",
  "  return readWorldMemoryCatalogOnce(reader,input,null);\n"],
 ["const FULL_TEXT_IDS='o.id IN (SELECT k.id FROM intel_world_memory_objects k WHERE k.rowid IN (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ?))';\nfunction readWorldMemoryCatalogOnce(reader:WorldMemoryCatalogReader,input:WorldMemoryCatalogInput,fullText:string|null,wholeWords:boolean):WorldMemoryCatalogResult{\n",
  "function readWorldMemoryCatalogOnce(reader:WorldMemoryCatalogReader,input:WorldMemoryCatalogInput,fullText:string|null):WorldMemoryCatalogResult{\n"],
 ["        // A whole-word read lets its full-text ids drive the seek and tests each candidate's type in the row: building\n        // the whole type set first (about 100k places after the registry import) took 17-20 s per Places search on a\n        // clone of the operator store (27 Nov 2026). Same records: o.deleted_at is checked below.\n        if(wholeWords)expressions[input.collection]=`(${librarySubtypeSql('o')} IN (${wanted.map(()=>'?').join(',')}) ${input.collection==='topics'?\"AND o.kind='entity'\":''} OR o.kind='${kind}')`;\n        else expressions[input.collection]=`o.id IN (\n",
  "        expressions[input.collection]=`o.id IN (\n"],
 ["    // Whole-word reads: the same full-text scope bounds every page and the total.\n    if(wholeWords&&fullText&&likeStatus==='match'){clauses.push(FULL_TEXT_IDS);params.push(fullText);}\n",
  ""],
 ["    // A selective keyword's candidate ids bound both the page and the total.\n    let keywordScope='';const keywordParams:unknown[]=[];\n",
  ""],
 ["      // (same results, same order). A broad keyword keeps the newest-first walk, which stops at the page limit.\n      // Full-text candidates (27 Nov 2026): counting them takes milliseconds, where the covering-index count reads the\n",
  "      // (same results, same order). A broad keyword keeps the newest-first walk, which stops at the page limit.\n      let keywordScope='';const keywordParams:unknown[]=[];\n      // Full-text candidates (27 Nov 2026): counting them takes milliseconds, where the covering-index count reads the\n"],
 ["          if(!wholeWords){keywordScope=` AND ${FULL_TEXT_IDS}`;keywordParams.push(fullText);}}\n",
  "          keywordScope=' AND o.id IN (SELECT k.id FROM intel_world_memory_objects k WHERE k.rowid IN (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ?))';keywordParams.push(fullText);}\n"],
 ["      // A broad whole-word read keeps the newest-first walk: its full-text scope is already in the conditions.\n      if(!keywordScope&&!wholeWords&&index==='INDEXED BY idx_world_memory_objects_live_updated'&&likeStatus==='match'){\n",
  "      if(!keywordScope&&index==='INDEXED BY idx_world_memory_objects_live_updated'&&likeStatus==='match'){\n"],
 ["      // A whole-word count seeks its full-text ids; left to the planner it walked every record (14 s on a clone of the\n      // operator store for 11 matches, 27 Nov 2026); so does a small substring candidate set (an identifier: 13 s).\n      ? timer.stage('countMs', () => {\n        const byId=(wholeWords&&likeStatus==='match')||keywordScope.trim()?'INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ':'';\n        const scopedCount=keywordScope?(countWhere?`${countWhere}${keywordScope}`:`WHERE 1${keywordScope}`):countWhere;\n        return Number((reader.db.prepare(`SELECT COUNT(*) AS value FROM intel_world_memory_objects o ${byId}${scopedCount}`).get(...countParams,...keywordParams) as any)?.value || 0);\n      })\n",
  "      ? timer.stage('countMs', () => Number((reader.db.prepare(`SELECT COUNT(*) AS value FROM intel_world_memory_objects o ${countWhere}`).get(...countParams) as any)?.value || 0))\n"]

);
// 28 Nov (Claude): a large type tab (more than 5,000 live records of its kind, Places after the registry import) is
// walked newest first with a per-record type test (unfiltered Places page 22.8 s cold to 6 ms). Reverse it first.
exactOnly.unshift(
 ["    let dense=false;\n",
  ""],
 ["        // A large type (more than 5,000 live records of its kind: places after the registry import, 87,000) is walked\n        // newest first and tested per record, stopping at the page: building the whole type set first took 5.8 s warm\n        // and 22.8 s cold for the unfiltered Places tab (28 Nov 2026). A sparse type keeps the id-set seek below.\n        dense=!input.includeDeleted&&!wholeWords&&(reader.db.prepare(`SELECT count(*) n FROM (SELECT 1 FROM intel_world_memory_objects INDEXED BY idx_world_memory_objects_kind WHERE kind=? AND deleted_at IS NULL LIMIT 5001)`).get(kind) as {n:number}).n>5000;\n        if(wholeWords||dense)expressions[input.collection]=`(${librarySubtypeSql('o')} IN (${wanted.map(()=>'?').join(',')}) ${input.collection==='topics'?\"AND o.kind='entity'\":''} OR o.kind='${kind}')`;\n",
  "        if(wholeWords)expressions[input.collection]=`(${librarySubtypeSql('o')} IN (${wanted.map(()=>'?').join(',')}) ${input.collection==='topics'?\"AND o.kind='entity'\":''} OR o.kind='${kind}')`;\n"],
 ["      if(input.objectIds||input.collection&&['topics','events','places'].includes(input.collection))index=dense?'INDEXED BY idx_world_memory_objects_live_updated':'INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';\n",
  "      if(input.objectIds||input.collection&&['topics','events','places'].includes(input.collection))index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';\n"]

);
// 30 Nov (Claude): a rare record type drives the read by the type index (Timeline's 589 videos walked 160,000 live
// records and held the server for 57 s). Reverse it first.
exactOnly.unshift([
 "      // A rare record type does too (30 Nov 2026: Timeline's 589 videos and 369 posts walked all 160,000 live records\n      // newest first, 23 s and 30 s on a clone of the operator store, and the read held the whole server for 57 s in the\n      // app). The type index counts and lists the candidates; every filter above still applies to them, in the same order.\n      if(index==='INDEXED BY idx_world_memory_objects_live_updated'&&input.subtypes?.length){\n        const wanted=input.subtypes.slice(0,16).map(value=>String(value).toLowerCase());\n        const typed=`SELECT k.id FROM intel_world_memory_objects k INDEXED BY idx_memory_library_subtype WHERE k.deleted_at IS NULL AND ${librarySubtypeSql('k')} IN (${wanted.map(()=>'?').join(',')})`;\n        const found=reader.db.prepare(`SELECT count(*) n FROM (${typed} LIMIT ${SMALL_SCOPE+1})`).get(...wanted) as {n:number};\n        if(found.n<=SMALL_SCOPE){index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';keywordScope=` AND o.id IN (${typed})`;keywordParams.push(...wanted);}\n      }\n",
 ''
]);
// 3 Dec (Claude, 2c589db4): the model-use comment states the owner's rule for records kept for local models. Reverse it first.
exactOnly.unshift([
 " * allow model processing, or to keep it for local models without being private\n * (owner, 3 Dec 2026); a local model accepts any 'local_only' source. Restricted\n",
 " * allow model processing; a local model also accepts 'local_only'. Restricted\n"
]);
// 12 Dec (Claude): the compact metadata names the revision whose feed photo is kept in Memory (newsPhotos.ts). Reverse
// that one line first.
exactOnly.unshift(
 ["      -- The article's own feed photo kept in Memory (newsPhotos.ts): its revision, when one is kept.\n      'savedPhotoRevisionId', CASE WHEN o.kind = 'evidence' AND json_extract(o.metadata_json, '$.upstreamId') IN ('canonical-news-revision:' || json_extract(o.metadata_json, '$.canonicalRevisionId'), 'canonical-news-article:' || json_extract(o.metadata_json, '$.canonicalArticleId')) AND EXISTS (SELECT 1 FROM intel_news_revision_photos p WHERE p.revision_id = json_extract(o.metadata_json, '$.canonicalRevisionId')) THEN json_extract(o.metadata_json, '$.canonicalRevisionId') ELSE NULL END,\n",
  ""]
);
// 4 Dec (Claude): graph pages leave out the infrastructure kinds the Neural Map never draws (excludeKinds), so the
// header count matches the drawn nodes. Reverse it first.
exactOnly.unshift(
 ["    /** Kinds to leave out (graph pages skip infrastructure records the map never draws). */\n    excludeKinds?: WorldMemoryObjectKind[];\n",
  ""],
 ["    if (input.excludeKinds?.length) {\n      clauses.push(`o.kind NOT IN (${input.excludeKinds.map(() => '?').join(',')})`);\n      params.push(...input.excludeKinds);\n    }\n",
  ""]
);
// 19 Dec (Claude): a library page names the feed photo kept with the exact revision it shows (libraryPhotos.ts). The
// query, its order and its filters are unchanged. Reverse it first.
exactOnly.unshift(
 ["import {withRevisionPhotos} from './libraryPhotos';\n",
  ""],
 ["      objects: input.collection && !input.compactMetadata\n        ? withRevisionPhotos(reader.db, pageRows.map((row) => reader.objectFromRow(row)))\n        : pageRows.map((row) => reader.objectFromRow(input.compactMetadata\n          ? { ...row, metadata_json: row.projection_metadata_json }\n          : row)),\n",
  "      objects: pageRows.map((row) => reader.objectFromRow(input.compactMetadata\n        ? { ...row, metadata_json: row.projection_metadata_json }\n        : row)),\n"]
);
// 19 Dec (Claude): the count of a sparse type tab or of a list of ids seeks those ids (memoryReadPlans.test.ts). The same
// records are counted. Reverse it first.
exactOnly.unshift(
 ["        // Likewise a sparse type tab or a list of ids: the count seeks those ids instead of walking every live record.\n        const byId=(wholeWords&&likeStatus==='match')||keywordScope.trim()||input.objectIds||(!dense&&!wholeWords&&input.collection&&['topics','events','places'].includes(input.collection))?'INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ':'';\n",
  "        const byId=(wholeWords&&likeStatus==='match')||keywordScope.trim()?'INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ':'';\n"]
);
// 21 Dec (Claude): saved sheets and tables are part of Sources & saved work. Only that collection's kind test changed,
// still led by the same kind list. Reverse it first.
exactOnly.unshift(
 [`        // Sheets and tables a person made are dataset kind; search history and imported public datasets stay out.
        sources:"o.kind IN ('evidence','source','investigation_run','dataset') AND (o.kind<>'dataset' OR o.subtype IN ('workbook','live_dataset','dataset_import','dataset_export'))",
`,
  `        sources:"o.kind IN ('evidence','source','investigation_run')",
`]
);
// 21-22 Dec (Claude): a turn about a public topic leaves out the person's own kinds of record, and up to 40 subtypes can be
// asked for (Alerts, own records). The page, order and counts of every other read stay. Reverse it first.
exactOnly.unshift(
 ["    /** Record subtypes to leave out (a research turn about a public topic leaves out the person's own records). */\n    withoutSubtypes?: readonly string[];\n",
  ""],
 ["      const wanted = input.subtypes.slice(0, 40);\n      clauses.push(`o.subtype IN (${wanted.map(() => '?').join(',')})`);\n      params.push(...wanted);\n    }\n    if (input.withoutSubtypes?.length) {\n      clauses.push(\"(o.subtype IS NULL OR o.subtype NOT IN (SELECT value FROM json_each(?)))\");\n      params.push(JSON.stringify(input.withoutSubtypes.slice(0, 60)));\n    }\n",
  "      clauses.push(`o.subtype IN (${input.subtypes.map(() => '?').join(',')})`);\n      params.push(...input.subtypes.slice(0, 16));\n    }\n"],
 ["const wanted=input.subtypes.slice(0,40)","const wanted=input.subtypes.slice(0,16)"]
);
// 23 Dec (Claude): a search by the start of words (`wordStarts`) stops after the full-text page, so a plain word no longer
// reads every record a second time. A read without it keeps its rows, order and counts. Reverse it first.
exactOnly.unshift(
 ["    /** Only records whose words start with the typed words, as in the Library. Without it a search with fewer matches than\n     * `limit` reads every record a second time for parts of words: 5.1 s on the main thread for the name of a company\n     * (23 Dec 2026, the owner's store). Parts of words and short words keep the old search when nothing else matches. */\n    wordStarts?: boolean;\n",
  ""],
 ["export const JOINED_SCRIPT=/[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}\\p{Script=Arabic}\\p{Script=Hebrew}]/u;\nexport function catalogFullTextQuery(query:unknown,longWordsOnly=false){\n",
  "export function catalogFullTextQuery(query:unknown){\n"],
 ["  // The LIKE conditions test every word again, so the index can leave out the short ones.\n  const words=text.toLowerCase().split(/[^\\p{L}\\p{N}]+/u).filter(word=>longWordsOnly?FTS_WORD.test(word):Boolean(word));\n",
  "  const words=text.toLowerCase().split(/[^\\p{L}\\p{N}]+/u).filter(Boolean);\n"],
 ["  // Scripts that write no spaces between words are found anywhere in a name.\n  const wordStarts=Boolean(input.wordStarts)&&!JOINED_SCRIPT.test(String(input.query)),fullText=catalogFullTextQuery(input.query,wordStarts);\n",
  "  const fullText=catalogFullTextQuery(input.query);\n"],
 ["    if(fast.objects.length>=limit||(wordStarts&&(fast.objects.length||!/\\d/.test(String(input.query)))))return fast;\n",
  "    if(fast.objects.length>=limit)return fast;\n"]
);
// 24 Dec (Claude): a map asks only for links between its own records (`relationsWithin`), and for links without their records
// (`relationsOnly`). A read without these keeps its rows, links, order and counts. Reverse it first.
exactOnly.unshift(
 ["    /** With includeRelations and objectIds: the links alone, without the records themselves (a graph has those already). */\n    relationsOnly?: boolean;\n    /** With relationsOnly: only links whose other end is one of these records. `from` reads the links that start at\n     * objectIds, `to` those that end there. A map of 1,000 records used to read every link of every shared topic and\n     * country, tens of thousands, to keep the few hundred between its own records (24 Dec 2026: 12 to 25 s). */\n    relationsWithin?: { side: 'from' | 'to'; ids: string[] };\n",
  ""],
 ["}\n/** The links between `objectIds` (first list) and `within` (second list), from the side with fewer links to look at. */\nfunction withinSql(db:Database.Database,within:NonNullable<WorldMemoryCatalogInput['relationsWithin']>,objectIds:string[]){\n  const most=Math.max(1_000,within.ids.length*20);\n  // A country or a broad topic has many thousands of links; the records of the map have a few each.\n  const hub=within.side==='to'&&(db.prepare(`SELECT COUNT(*) n FROM (SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target WHERE target_object_id IN (SELECT value FROM json_each(?)) LIMIT ${most+1})`).get(JSON.stringify(objectIds)) as {n:number}).n>most;\n  const [own,other]=within.side==='from'?['source','target']:['target','source'];\n  return `r.id IN (WITH own(id) AS MATERIALIZED (SELECT value FROM json_each(?)), others(id) AS MATERIALIZED (SELECT value FROM json_each(?))\n    SELECT link.id FROM ${hub?'others':'own'} start CROSS JOIN intel_world_memory_relations link INDEXED BY idx_world_memory_relations_${hub?other:own} ON link.${hub?other:own}_object_id=start.id\n    WHERE link.${hub?own:other}_object_id IN (SELECT id FROM ${hub?'own':'others'}))`;\n",
  ""],
 ["    const rows = input.relationsOnly || input.exactMatchesOnly && input.includeExactLabelMatches ? [] as any[] : timer.stage('pageMs', () => {\n",
  "    const rows = input.exactMatchesOnly && input.includeExactLabelMatches ? [] as any[] : timer.stage('pageMs', () => {\n"],
 ["    const objectIds = [...new Set(input.relationsOnly ? input.objectIds || [] : [...exactRows,...pageRows].map((row) => String(row.id)))], within = input.relationsWithin;\n",
  "    const objectIds = [...new Set([...exactRows,...pageRows].map((row) => String(row.id)))];\n"],
 ["      const degree = within ? { n: 0 } : reader.db.prepare(`SELECT\n",
  "      const degree = reader.db.prepare(`SELECT\n"],
 ["        orderedHubRead ? `(r.source_object_id IN (${placeholders}) OR r.target_object_id IN (${placeholders}))` : within ? withinSql(reader.db, within, objectIds) : `r.id IN (\n",
  "        orderedHubRead ? `(r.source_object_id IN (${placeholders}) OR r.target_object_id IN (${placeholders}))` : `r.id IN (\n"],
 ["      const relationParams: unknown[] = within ? [JSON.stringify(objectIds), JSON.stringify(within.ids)] : [...objectIds, ...objectIds];\n",
  "      const relationParams: unknown[] = [...objectIds, ...objectIds];\n"]
);
let reviewedHead=headSource;
for(const [after,before] of exactOnly){assert.equal(reviewedHead.split(after).length,2,'each 23 Nov block is exact and unique');reviewedHead=reviewedHead.replace(after,()=>before);}
assert.equal(reviewedHead,execFileSync('git',['show','41bdcce3:'+ledger.module],{encoding:'utf8'}));
const preScopeSource=execFileSync('git',['show','e9d9abdd:'+ledger.module],{encoding:'utf8'});
assert.equal(createHash('sha256').update(preScopeSource).digest('hex'),mainEdits.sha256,'The catalog module changed outside its reviewed records');
let revisedSource=preScopeSource;
for(const block of mainEdits.replacements){assert.equal(revisedSource.split(block.after).length,2,'each reviewed block is exact and unique');revisedSource=revisedSource.replace(block.after,()=>block.before);}
assert.equal(createHash('sha256').update(revisedSource).digest('hex'),mainEdits.beforeSha256);
assert.equal(revisedSource,execFileSync('git',['show',mainEdits.originCommit+':'+ledger.module],{encoding:'utf8'}),'Only the recorded main edits are reversed');
const scopedHub=JSON.parse(fs.readFileSync('tests/ledgers/catalog-scoped-hub-refinement.json','utf8'));
assert.equal(createHash('sha256').update(revisedSource).digest('hex'),scopedHub.sha256);
assert.equal(revisedSource.split(scopedHub.after).length,scopedHub.count+1);
const displaySource=revisedSource.replace(scopedHub.after,scopedHub.before);
assert.equal(createHash('sha256').update(displaySource).digest('hex'),scopedHub.beforeSha256);
assert.equal(displaySource,execFileSync('git',['show',scopedHub.originCommit+':'+ledger.module],{encoding:'utf8'}),'Only the exact source-scoped hub heuristic is reversed');
const display=JSON.parse(fs.readFileSync('tests/ledgers/catalog-display-index-refinement.json','utf8'));
assert.equal(createHash('sha256').update(displaySource).digest('hex'),display.sha256);
assert.equal(displaySource.split(display.after).length,display.count+1);
const displayBase=displaySource.split(display.after).join(display.before);
assert.equal(createHash('sha256').update(displayBase).digest('hex'),display.beforeSha256);
assert.equal(displayBase,execFileSync('git',['show',display.originCommit+':'+ledger.module],{encoding:'utf8'}),'Only the reviewed display-index hints are reversed');
const cleanup=JSON.parse(fs.readFileSync('tests/ledgers/catalog-unused-import-refinement.json','utf8'));
assert.equal(createHash('sha256').update(displayBase).digest('hex'),cleanup.sha256);
assert.equal(displayBase.split(cleanup.after).length,2);
const scopedSource=displayBase.replace(cleanup.after,cleanup.before);
assert.equal(createHash('sha256').update(scopedSource).digest('hex'),cleanup.beforeSha256);
assert.equal(scopedSource,execFileSync('git',['show',cleanup.originCommit+':'+ledger.module],{encoding:'utf8'}),'Only the exact unused import is reversed');
const identity=JSON.parse(fs.readFileSync('tests/ledgers/catalog-identity-provenance-refinement.json','utf8'));
const materialized=JSON.parse(fs.readFileSync('tests/ledgers/catalog-materialized-scope-refinement.json','utf8'));
assert.equal(createHash('sha256').update(scopedSource).digest('hex'),materialized.sha256);
const priorMaterialized=execFileSync('git',['show',materialized.originCommit+':'+ledger.module],{encoding:'utf8'});
assert.equal(createHash('sha256').update(priorMaterialized).digest('hex'),materialized.beforeSha256);
let seekSource=scopedSource;
for(const replacement of materialized.replacements){assert.equal(seekSource.split(replacement.after).length,replacement.count+1);seekSource=seekSource.replace(replacement.after,replacement.before);}
assert.equal(seekSource,priorMaterialized,'Only the exact reviewed receipt-scope materialization is reversed');
const seeks=JSON.parse(fs.readFileSync('tests/ledgers/catalog-source-seek-refinement.json','utf8'));
assert.equal(createHash('sha256').update(seekSource).digest('hex'),seeks.sha256,'Only reviewed source-index seeks extend the publication adapter');
const seekBase=execFileSync('git',['show',seeks.originCommit+':'+ledger.module],{encoding:'utf8'});
assert.equal(createHash('sha256').update(seekBase).digest('hex'),seeks.beforeSha256);
let publicationSource=seekSource;
for(const replacement of seeks.replacements){assert.equal(publicationSource.split(replacement.after).length,replacement.count+1);publicationSource=publicationSource.split(replacement.after).join(replacement.before);}
assert.equal(publicationSource,seekBase,'Reverse only the exact source-index hints');
const publication=JSON.parse(fs.readFileSync('tests/ledgers/catalog-publication-revision-refinement.json','utf8'));
assert.equal(createHash('sha256').update(publicationSource).digest('hex'),publication.sha256,'Only the independently qualified retained publication revision adapter extends the prior catalog proof');
assert.ok(execFileSync('git',['show',publication.originCommit+':'+ledger.module],{encoding:'utf8'}).includes(publication.before));
assert.equal(publicationSource.split(publication.after).length,2);
assert.equal(createHash('sha256').update(publicationSource.replace(publication.after,publication.before)).digest('hex'),identity.sha256,'Every new identity/provenance byte belongs to the explicit reviewed refinement');
assert.doesNotMatch(revisedSource,/\b(?:INSERT INTO|UPDATE intel_|DELETE FROM)\b/,'the revised catalog remains read-only');
const liveSource=execFileSync('git',['show',identity.originCommit+':'+ledger.module],{encoding:'utf8'});
const anchor=JSON.parse(fs.readFileSync('tests/ledgers/catalog-anchor-refinement.json','utf8'));assert.ok(execFileSync('git',['show',anchor.originCommit+':'+ledger.module],{encoding:'utf8'}).includes(anchor.before));assert.equal(liveSource.split(anchor.after).length,2,'Only the exact indexed record-priority extension is reversed');const currentSource=liveSource.replace(anchor.after,anchor.before);
const selection=JSON.parse(fs.readFileSync('tests/ledgers/catalog-selection-refinement.json','utf8'));const selectionBase=execFileSync('git',['show',selection.originCommit+':'+ledger.module],{encoding:'utf8'});assert.ok(selectionBase.includes(selection.before));assert.equal(currentSource.split(selection.after).length,2,'Only the exact independently tested bounded selection extension is reversed');const selectedSource=currentSource.replace(selection.after,selection.before);

const eventIdentity=JSON.parse(fs.readFileSync('tests/ledgers/catalog-event-identity-refinement.json','utf8'));
assert.equal(eventIdentity.originCommit,'9758d9f');
const eventIdentityBase=execFileSync('git',['show',eventIdentity.originCommit+':'+ledger.module],{encoding:'utf8'});
assert.ok(eventIdentityBase.includes(eventIdentity.before),'Event identity reversal must preserve the qualified prior projection');
assert.equal(currentSource.split(eventIdentity.after).length,2,'Only the exact bounded retained-identifier projection is reversed');
const source=selectedSource.replace(eventIdentity.after,eventIdentity.before);
const refinement=JSON.parse(fs.readFileSync('tests/ledgers/catalog-media-refinement.json','utf8'));
assert.equal(refinement.originCommit,'e6be08d');
const prior=execFileSync('git',['show',refinement.originCommit+':'+ledger.module],{encoding:'utf8'});
assert.ok(prior.includes(refinement.before),'The reversal preserves the independently reviewed prior projection');
assert.equal(source.split(refinement.after).length,2,'Only the exact qualified media projection is reversed');
const discovery=JSON.parse(fs.readFileSync('tests/ledgers/catalog-discovery-refinement.json','utf8'));
assert.equal(discovery.originCommit,'5ab37f2');
const discoveryBase=execFileSync('git',['show',discovery.originCommit+':'+ledger.module],{encoding:'utf8'});
assert.ok(discoveryBase.includes(discovery.before));
assert.equal(source.split(discovery.after).length,2,'Only the exact qualified topic/word search extension is reversed');
const restoredSource=source.replace(discovery.after,discovery.before).replace(refinement.after,refinement.before);
const start=restoredSource.indexOf('export function readWorldMemoryCatalog('),bodyStart=restoredSource.indexOf('{',restoredSource.indexOf('):WorldMemoryCatalogResult',start));
const body=restoredSource.slice(bodyStart+1,restoredSource.lastIndexOf('\n}')).replace(/reader\.db/g,'this.db').replace(/reader\.getGraphRevision/g,'this.getWorldMemoryGraphRevision').replace(/reader\.objectFromRow/g,'this.worldObjectFromRow').replace(/reader\.relationFromRow/g,'this.worldRelationFromRow');
const original=ledger.method as string,boundary=original.indexOf('  } = {}) {');
assert.equal(body,original.slice(boundary+'  } = {}) {'.length,original.lastIndexOf('\n  }')),'All original snapshot SQL/filter/timing/projection bytes survive reversing scoped reader ports and the exact qualified media projection');
assert.doesNotMatch(source,/\b(?:INSERT INTO|UPDATE intel_|DELETE FROM)\b/,'catalog composition is read-only');
const store=fs.readFileSync(ledger.source,'utf8');
assert.match(store,/listWorldMemoryObjects\(input: WorldMemoryCatalogInput = \{\}\) \{[\s\S]*?return readWorldMemoryCatalog/);
console.log('Catalog query has an explicit read-only owner and four scoped ports; original snapshot query body is byte-exact after exact reviewed feature reversals.');
