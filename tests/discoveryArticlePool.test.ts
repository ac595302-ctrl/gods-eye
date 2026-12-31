import assert from 'node:assert/strict';
import type {Article} from '../src/store/useNewsStore';
import {mergeDiscoveryArticlePool,hasDiscoveryMediaAccess} from '../src/features/global-feed/runtime/for-you/discoveryArticlePool';
import {discoveryRankingInput} from '../src/features/global-feed/runtime/for-you/useDiscoveryRanking';
import {canonicalNewsCacheUpdate} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsCacheUpdate';
const current:Article={id:'a',title:'Exact story',source:'MarketWatch',sourceId:'marketwatch',link:'https://marketwatch.com/exact',pubDate:'2026-10-19T00:00:00Z',contentSnippet:'Retained publisher text',image:'',canonicalProjectionId:'active-projection'};
const photo={...current,image:'https://images.mktw.net/exact.jpg?sig=retain',canonicalProjectionId:'other-projection'};
const result=mergeDiscoveryArticlePool([current,photo]);
assert.equal(result.length,1);assert.equal(result[0].image,photo.image);assert.equal(result[0].canonicalProjectionId,'active-projection');
for(const different of [{...photo,contentSnippet:'Revised text'},{...photo,sourceId:'other'},{...photo,pubDate:'2026-10-18T00:00:00Z'},{...photo,canonicalRevisionId:'old'}]){
 const row={...current,canonicalRevisionId:'current'};
 assert.equal(mergeDiscoveryArticlePool([row,different])[0].image,'','A different revision/source cannot supply the missing photo');
}
assert.equal(discoveryRankingInput([current]),discoveryRankingInput([{...current,canonicalRevisionId:'metadata-only',canonicalProjectionStatus:'projected'}]));
assert.notEqual(discoveryRankingInput([current]),discoveryRankingInput([{...current,contentSnippet:'Actual revised reporting'}]));
assert.notEqual(discoveryRankingInput([current]),discoveryRankingInput([photo]));
assert.equal(hasDiscoveryMediaAccess(current),true);assert.equal(hasDiscoveryMediaAccess({...current,sourceId:'wsj-markets'}),false);assert.equal(hasDiscoveryMediaAccess({...photo,sourceId:'wsj-markets'}),true);
const lateReceipt=canonicalNewsCacheUpdate({...current,canonicalRevisionId:'retained-old-photo'});
assert.equal(Object.hasOwn(lateReceipt,'image'),false);
assert.equal({...photo,...lateReceipt}.image,photo.image,'A slow canonical receipt cannot remove a photo delivered while it was in flight');
console.log('Discovery image reconciliation retains exact source/revision identity and ignores metadata-only ranking writes.');
