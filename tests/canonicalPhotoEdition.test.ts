import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retainRecoveredNewsMedia } from '../src/features/global-feed/runtime/recoveredNewsMedia';
import { useNewsStore, type Article, type ArticleCanonicalUpdate } from '../src/store/useNewsStore';

for (const bulk of [false,true]) test('canonical photo stays with the exact edition in ' + (bulk ? 'bulk' : 'individual') + ' feed updates', () => {
  const article: Article = {id:'network-1',source:'Fixture',link:'https://example.com/one',title:'Port schedules',
    pubDate:'2026-11-01', contentSnippet:'Terminal changes.',canonicalArticleId:'report-1',
    canonicalRevisionId:'edition-1', image:'https://example.com/first.jpg'};
  const update = (next: Partial<ArticleCanonicalUpdate>) => {
    const {id,link,title,canonicalArticleId}=article;
    const patch={id,link,title,canonicalArticleId,...next};
    const state=useNewsStore.getState();
    if(bulk) state.updateArticlesCanonical([patch]);
    else state.updateArticleCanonical(patch);
  };
  const page = () => useNewsStore.getState().globalFeedPages['editions'].pages['0'];
  useNewsStore.getState().setGlobalFeedPage('editions','WORLD',0,[article],{hasMore:false,nextPage:null});
  const first=page();
  update({canonicalRevisionId:'other',canonicalArticleId:'unrelated',image:'https://example.com/other.jpg'});
  assert.equal(page()[0].image,article.image);
  assert.equal(page()[0].canonicalArticleId,article.canonicalArticleId);
  update({canonicalRevisionId:'edition-1'});
  assert.equal(page()[0].image,article.image);
  if(bulk) assert.equal(page(),first);
  update({canonicalRevisionId:'edition-2', title:'New port schedules'});
  assert.equal(page()[0].image,'');
  assert.equal(page()[0].title,'New port schedules');
  retainRecoveredNewsMedia([{id:'report-1', revision:'edition-1', image:'https://example.com/stale.jpg'}]);
  assert.equal(page()[0].image,'');
  retainRecoveredNewsMedia([{id:'report-1', revision:'edition-2', image:'https://example.com/recovered.jpg'}]);
  assert.equal(page()[0].image,'https://example.com/recovered.jpg');
  update({canonicalRevisionId:'edition-2',image:'https://example.com/second.jpg'});
  assert.equal(page()[0].image,'https://example.com/second.jpg');
});
