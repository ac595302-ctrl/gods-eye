import assert from 'node:assert/strict';
import { useNewsStore } from '../src/store/useNewsStore';
useNewsStore.setState({currentTopic:'WORLD'});
const article={id:'bg',title:'Background report',source:'Fixture',link:'https://example.com/report',pubDate:'2026-10-05',contentSnippet:'Source reporting.',image:''};
useNewsStore.getState().setGlobalFeedPage('bg-tech','TECHNOLOGY',0,[article],{hasMore:false,nextPage:null,background:true});
assert.equal(useNewsStore.getState().currentTopic,'WORLD');assert.equal(useNewsStore.getState().globalFeedPages['bg-tech'].pages['0'].length,1);
useNewsStore.getState().setGlobalFeedPage('visible-tech','TECHNOLOGY',0,[article],{hasMore:false,nextPage:null});assert.equal(useNewsStore.getState().currentTopic,'TECHNOLOGY');
console.log('Background page warming fills caches without silently navigating the active topic.');

const write = useNewsStore.getState().setGlobalFeedPage;
write('preview','WORLD',0,[article],{hasMore:true,nextPage:1,generatedAt:'2027-01-01T10:00:00Z',diagnostics:{refreshing:true}});
write('preview','WORLD',1,[article],{hasMore:false,nextPage:null,generatedAt:'2027-01-01T10:02:00Z',diagnostics:{}});
const cached = () => useNewsStore.getState().globalFeedPages.preview;
assert.equal(cached().pageMeta['0'].refreshing, true, 'an older page cannot complete the front page');
assert.equal(cached().generatedAt, '2027-01-01T10:00:00Z');
assert.equal(cached().diagnostics?.refreshing, true);
write('preview','WORLD',0,[article],{hasMore:true,nextPage:1,diagnostics:{}});
assert.equal(cached().pageMeta['0'].refreshing, false);
