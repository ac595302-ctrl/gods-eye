import assert from 'node:assert/strict';
import {createProjectionCache,markGraphSeed,prepareGraphPage,projectWorldMemoryNodes} from '../src/features/neural-map/runtime/canonicalGraphProjection';
import type {WorldMemoryNode} from '../src/types/worldMemory';

// A text search that matched only documents drew only the topic context: documents were hidden whenever any analytical
// node existed (F-322). A matched record is the answer to the request, so it is drawn; documents that are only context
// stay hidden next to analytical records.
const node=(id:string,kind:WorldMemoryNode['kind'],label:string,objectType:string):WorldMemoryNode=>({id,sourceId:'s',nodeKey:'object:'+id,label,kind,weight:1,metadata:{canonicalObjectId:id,objectType}});
const topic=node('topic-1','entity','Harbor safety','topic');
const matched=node('doc-1','source','Harbor inspection memo, March 2026','document');
const context=node('doc-2','source','Ferry schedule attachment','document');
const drawn=(nodes:WorldMemoryNode[])=>projectWorldMemoryNodes(nodes).map(entity=>entity.id).sort();
assert.deepEqual(drawn([topic,matched,context]),['object:topic-1'],'without a seed mark, documents next to analytical records stay hidden');
assert.deepEqual(drawn([markGraphSeed(matched),topic,context]),['object:doc-1','object:topic-1'],'the matched document is drawn; the context document is not');
assert.equal(matched.metadata.graphSeed,undefined,'marking returns a copy');
console.log('Neural Map draws matched documents and hides context-only documents');

// Load all pages can be formatted before the next paint. The complete scope
// still owns seed visibility, deduplication, source counts and revision changes.
const cache = createProjectionCache();
const pending = markGraphSeed(matched);
const invalid = { ...topic, id: 'bad', nodeKey: 'object:bad', label: '   ' };
const weaker = { ...topic, id: 'other', label: 'Older spelling', weight: .4, sourceId: 'second' };
const article = node('story', 'evidence', 'Inspections &amp; arrivals', 'document');
prepareGraphPage([topic, pending], cache);
prepareGraphPage([weaker, context, invalid, article], cache);
const prepared = cache.templates.get(article);
assert.ok(prepared);
assert.equal(cache.templates.has(invalid), false);
assert.equal(cache.templates.has(context), false);
const all = [topic, pending, weaker, context, invalid, article];
const projected = projectWorldMemoryNodes(all, cache);
assert.deepEqual(projected, projectWorldMemoryNodes(all), 'warm and fresh projections agree');
assert.deepEqual(projected.map(record => record.name), ['Harbor safety', matched.label, 'Inspections & arrivals']);
assert.equal(projected[0].worldMemorySourceCount, 2);
assert.equal(projected[2].entity, prepared.entity, 'reuse work for an unchanged page record');
assert.equal(projected[2].entity.metadata?.worldMemoryRawLabel, article.label);
assert.notEqual(projected[2], prepared, 'the renderer receives its own position wrapper');
assert.equal(projectWorldMemoryNodes([topic], cache)[0].worldMemorySourceCount, 1);
assert.equal(projectWorldMemoryNodes([context], cache)[0].name, context.label, 'all-document fallback still works');
const corrected = { ...article, label: 'Corrected arrivals' };
prepareGraphPage([corrected], cache);
const fresh = projectWorldMemoryNodes([corrected], cache);
assert.deepEqual(fresh.map(record => record.name), [corrected.label]);
assert.notEqual(fresh[0].entity, prepared.entity);
assert.deepEqual(projectWorldMemoryNodes([], cache), [], 'a withdrawn page cannot be restored by the cache');

// Decoding and the shorter caption limit cannot replace the complete evidence
// title. Include a decomposed accent, astral characters and encoded markup.
const title = 'Café 東海 🌐. ' + 'A second sentence explains what the inspectors actually reported at the harbor.';
const unicode = { ...article, label: title.replace('Café', 'Cafe\u0301').replace('🌐', '&#127760;') };
const encoded = { ...article, id:'encoded', nodeKey:'object:encoded', label:'Åland &amp; 東海 🌐' };
prepareGraphPage([unicode, encoded], cache);
const [longTitle, shortTitle] = projectWorldMemoryNodes([unicode, encoded], cache);
assert.equal(longTitle.name.normalize('NFC'), 'Café 東海 🌐.');
assert.ok(longTitle.entity.description?.normalize('NFC').includes(title));
assert.equal(shortTitle.name, 'Åland & 東海 🌐');
assert.equal(shortTitle.entity.metadata?.worldMemoryRawLabel, encoded.label);
