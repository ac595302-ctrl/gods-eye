import assert from 'node:assert/strict';
import fs from 'node:fs';
import {buildReaderWorldMemoryPacket} from '../src/features/article-reader/runtime/readerKnowledgePacket';
import {normalizeKnowledgeExtractionPacket} from '../src/features/article-reader/runtime/readerKnowledgePacket';

// An email's analysis is normalized as an 'article' knowledge packet, so without an
// explicit grant the Memory packet fell back to 'internal'. The Reader must pass the
// message's own sensitivity; the builder must honour it.
const knowledge=normalizeKnowledgeExtractionPacket({synopsis:'Private message synopsis.'},{kind:'article',title:'Re: contract',content:'Private message body. '.repeat(40),url:'https://mail.google.com/mail/u/0/#inbox/abc',modelRoute:'fixture'});
const packet=buildReaderWorldMemoryPacket({packet:knowledge,sourceApp:'gmail-secure-reader',sensitivity:'sensitive',sourceKind:'feed_item'} as any);
assert.equal(packet.sensitivity,'sensitive');
assert.equal(buildReaderWorldMemoryPacket({packet:knowledge} as any).sensitivity,'internal','the article default is what an email previously received');
const reader=fs.readFileSync(new URL('../src/features/article-reader/ui/ArticleReader.tsx',import.meta.url),'utf8');
assert.match(reader,/sourceType === 'email' \? \{ sourceApp: 'gmail-secure-reader', sensitivity: 'sensitive'/,'the Reader passes the email grant to its Memory packet');
// A World Map point made from a Flash Wire email used to open as a public article.
const {extractNewsGeoPointBatch}=await import('../src/features/world-map/runtime/geographic-data/newsGeoExtraction');
const mail={id:'gmail-1',title:'Shipment delayed at the Port of Chicago',summary:'The Chicago warehouse reports a delayed shipment.',source:'Logistics desk',sourceType:'email',url:'https://mail.google.com/mail/u/0/#inbox/1',timestamp:Date.now(),metadata:{preParsed:true}};
const points=extractNewsGeoPointBatch({flashEvents:[mail as any,{...mail,id:'wire-1',sourceType:'news',url:'https://example.test/wire'} as any]});
assert.equal(points.find(point=>point.id==='flash-gmail-1')?.privateSourceType,'email','an email point keeps its private kind');
assert.equal(points.find(point=>point.id==='flash-wire-1')?.privateSourceType,undefined,'a public wire item does not');
const {newsReaderArticle}=await import('../src/features/world-map/ui/newsReader');
const opened=newsReaderArticle({newsGeoPoint:{...points.find(point=>point.id==='flash-gmail-1')!,summary:'Pay <b>now</b> & "sign"'}}) as any;
assert.equal(opened.sourceType,'email','the map opens an email as an email');
assert.equal(opened.preParsed,true,'its text comes with it: nothing is read from its address');
assert.equal(opened.article.htmlContent,'<p>Pay &lt;b&gt;now&lt;/b&gt; &amp; &quot;sign&quot;</p>','the email text is escaped before it becomes reader HTML');
assert.equal(opened.article.extractionMethod,'email-preview');
assert.equal((newsReaderArticle({newsGeoPoint:points.find(point=>point.id==='flash-wire-1')}) as any).preParsed,undefined,'a public wire item is read from its publisher');
console.log('Email analysis reaches Memory as sensitive; articles keep their default; map emails open as email.');
