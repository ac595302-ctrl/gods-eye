import assert from 'node:assert/strict';
import { extractReadableArticle } from '../src/features/article-reader/server/parse/readability';
const url='https://publisher.test/news/current',lead='The publisher describes a detailed public event and its source evidence. '.repeat(12);
const page=(node:unknown,media='')=>`<!doctype html><html><head><title>Detailed public event</title><link rel="canonical" href="${url}"><script type="application/ld+json">${JSON.stringify(node)}</script></head><body><article><h1>Detailed public event</h1><p>${lead}</p>${media}<p>${lead}</p></article></body></html>`;
const source={'@type':'https://schema.org/NewsArticle',url,headline:'Detailed public event',image:{'@type':'ImageObject',url:'https://cdn.publisher.test/photos/actual.jpg',caption:'Publisher supplied photograph'}};
const parsed=extractReadableArticle(page(source),url)!;
assert.ok(parsed.content?.includes('https://cdn.publisher.test/photos/actual.jpg'),'matching publisher metadata recovers a hero even when source markup has no image node');
assert.ok(parsed.content?.includes('Publisher supplied photograph'));
assert.ok(parsed.textContent?.includes(lead.trim()));
const withInline=extractReadableArticle(page(source,'<figure><img src="https://cdn.publisher.test/photos/inline.jpg"><figcaption>Inline photo</figcaption></figure>'),url)!;
assert.ok(withInline.content?.includes('/photos/actual.jpg'));assert.ok(withInline.content?.includes('/photos/inline.jpg'),'hero repair must not discard inline media');
{ // The body's copy of the lead photo at another size is the same photo: it is not added again (18 Dec 2026).
  const original='https%3A%2F%2Fstore.publisher.test%2Fphotos%2Flead.jpg', sized=(size:string)=>`https://images.publisher.test/dims3/crop/7020x4044+0+0/resize/${size}/format/webp/?url=${original}`;
  const lead2={...source,image:{'@type':'ImageObject',url:sized('7020x4044!')}};
  const once=extractReadableArticle(page(lead2,`<figure><img src="${sized('1800')}"><figcaption>Lead photo</figcaption></figure>`),url)!;
  assert.equal((once.content?.match(/<img/g)||[]).length,1,'one lead photo');
  assert.ok(once.content?.includes('resize/1800'),'the body keeps its own copy');
  // A different photo from the same service is still a different photo.
  const other=extractReadableArticle(page(lead2,`<figure><img src="https://images.publisher.test/dims3/resize/1800/?url=https%3A%2F%2Fstore.publisher.test%2Fphotos%2Fother.jpg"></figure>`),url)!;
  assert.equal((other.content?.match(/<img/g)||[]).length,2,'the lead photo is added beside another photo');
}
const related=extractReadableArticle(page({...source,url:'https://publisher.test/news/unrelated'}),url)!;
assert.ok(!related.content?.includes('/photos/actual.jpg'),'related story metadata is not evidence for this article');
const conflicting=extractReadableArticle(page({...source,url:'https://publisher.test/news/unrelated','@id':url+'#article'}),url)!;
assert.ok(!conflicting.content?.includes('/photos/actual.jpg'),'a conflicting explicit source URL cannot be overridden by a matching graph fragment');
const privateImage=extractReadableArticle(page({...source,image:'http://127.0.0.1/private-photo'}),url)!;assert.ok(!privateImage.content?.includes('private-photo'));
const logo=extractReadableArticle(page({...source,image:'https://publisher.test/assets/logo.png'}),url)!;assert.ok(!logo.content?.includes('/assets/logo.png'));
const restricted=extractReadableArticle(page({...source,isAccessibleForFree:false,articleBody:lead+'\n\nSubscriber-only extra text.'}),url)!;
assert.ok(!restricted.content?.includes('Subscriber-only extra text.'));assert.ok(!restricted.content?.includes('/photos/actual.jpg'),'do not recover restricted structured content');
const sharedLead=lead+lead+'\n\n'+'Wrong-story closing paragraphs. '.repeat(100);
const wrongTail=extractReadableArticle(page({...source,url:'https://publisher.test/news/unrelated',articleBody:sharedLead}),url)!;
assert.ok(!wrongTail.content?.includes('Wrong-story closing paragraphs.'),'matching visible lead is not enough to append another article body');
const restrictedString=extractReadableArticle(page({...source,isAccessibleForFree:'false',articleBody:sharedLead}),url)!;
assert.ok(!restrictedString.content?.includes('Wrong-story closing paragraphs.'));
console.log('Primary article metadata identity, original inline/hero fidelity, full schema URI and restricted/related-story refusal passed.');

const chrome=extractReadableArticle('<html><head><title>Public preview</title></head><body><h1>Public preview</h1><p>Only a short preview is available.</p><div class="Footer-container"><p>'+('Subscribe to newsletters. Licensing and reprints. '.repeat(80))+'</p></div></body></html>','https://www.cnbc.com/story.html');
assert.ok(!chrome?.textContent?.includes('Licensing and reprints'),'Publisher footer must never become inspected article evidence');
