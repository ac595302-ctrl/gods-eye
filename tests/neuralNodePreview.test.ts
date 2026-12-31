import assert from 'node:assert/strict';
import {neuralNodePreview} from '../src/features/neural-map/runtime/nodePreview';
import type {Entity} from '../src/store/useEntityStore';
const entity:Entity={id:'record',name:'Supplied source document',type:'document',description:'Full source description',createdAt:1,updatedAt:2,aliases:['Supplied source document','Earlier title'],metadata:{imageUrl:'https://publisher.example/actual.jpg',url:'https://publisher.example/report',publisher:'Recorded publisher',publishedAt:'2026-10-12',sourceCount:2,reviewStatus:'unreviewed'}};
const value=neuralNodePreview(entity);assert.equal(value.image,entity.metadata!.imageUrl);assert.equal(value.publisher,'Recorded publisher');assert.equal(value.sourceCount,2);assert.deepEqual(value.aliases,['Earlier title']);assert.equal(value.review,'unreviewed');assert.equal(neuralNodePreview({...entity,metadata:{publishedAt:'2022-07-12'}}).date,'Jul 12, 2022','UTC midnight date is never shifted into the previous local day');
for(const imageUrl of ['javascript:alert(1)','https://user:secret@example.org/a','http://127.0.0.1/private','https://host.local/a'])assert.equal(neuralNodePreview({...entity,metadata:{imageUrl}}).image,null);
assert.equal(neuralNodePreview({...entity,source:'gmail'}).image,null,'Public-image preview does not forward private connector media');assert.equal(neuralNodePreview({...entity,metadata:{...entity.metadata,sensitivity:'internal'}}).image,null,'Internal record imagery cannot be forwarded to public image transport');assert.equal(neuralNodePreview({...entity,metadata:{}}).image,null,'No guessed portrait, connected-source image or web search');assert.equal(neuralNodePreview({...entity,description:'x'.repeat(2000)}).description.length,1200);
console.log('Neural preview uses only bounded recorded source media, displays honest context and excludes unknown/private/unsafe imagery.');

assert.equal(neuralNodePreview({...entity,metadata:{...entity.metadata,sensitivity:'sensitive'}}).image,null,'Sensitive records cannot forward media to public image transport');

const canonical={...entity,metadata:{sensitivity:'internal',recordType:'evidence',mediaBasis:'retained_canonical_revision',publicSourceImageUrl:'https://publisher.example/retained.jpg',imageUrl:'https://private.example/override'}};
assert.equal(neuralNodePreview(canonical).image,'https://publisher.example/retained.jpg','Internal-by-default news displays only its separately retained public source photo');
assert.equal(neuralNodePreview({...canonical,metadata:{...canonical.metadata,sensitivity:'sensitive'}}).image,null);
assert.equal(neuralNodePreview({...canonical,source:'gmail'}).image,null);
assert.equal(neuralNodePreview({...canonical,metadata:{...canonical.metadata,recordType:'entity'}}).image,null,'A news mention is not a private entity portrait');

for (const publicSourceImageUrl of [undefined, null, 12, {}, '']) {
  const preview=neuralNodePreview({...canonical,metadata:{...canonical.metadata,publicSourceImageUrl}});
  assert.equal(preview.image,null,'Text-only retained evidence cannot crash the graph preview');
  assert.equal(preview.description,entity.description);
}
const news=neuralNodePreview({...entity,metadata:{canonicalArticleId:'article-test',publisher:'bbc',url:'https://www.bbc.com/news/test'}});
assert.equal(news.typeLabel,'Article');assert.equal(news.publisher,'BBC');
// 21 Dec 2026: the map showed "pbs-newshour" under one article and "Unknown publisher" under another with a recorded publisher.
for(const [publisher,url,shown] of [['pbs-newshour','https://pbs.org/newshour/show/a','PBS Newshour'],['sydney-morning-herald','https://smh.com.au/world/a','Sydney Morning Herald']])
  assert.equal(neuralNodePreview({...entity,metadata:{canonicalArticleId:'article-test',publisher,url}}).publisher,shown);

const contextualEvent={...entity,type:'event' as const,metadata:{sensitivity:'public',recordType:'event',canonicalRevisionId:'revision:mentioned',imageUrl:'https://publisher.example/other-record.jpg'}};
assert.equal(neuralNodePreview(contextualEvent).photo,null,'A source revision attached as event context cannot become the event token photo');
assert.ok(neuralNodePreview({...contextualEvent,metadata:{sensitivity:'public',recordType:'event',imageUrl:'https://publisher.example/own-event.jpg'}}).photo,'An event with its own public image still has a photo');
