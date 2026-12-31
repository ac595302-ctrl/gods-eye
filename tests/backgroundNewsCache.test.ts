import assert from 'node:assert/strict';
import { useNewsStore } from '../src/store/useNewsStore';
useNewsStore.setState({currentTopic:'WORLD'});
const article={id:'bg',title:'Background report',source:'Fixture',link:'https://example.com/report',pubDate:'2026-10-05',contentSnippet:'Source reporting.',image:''};
useNewsStore.getState().setGlobalFeedPage('bg-tech','TECHNOLOGY',0,[article],{hasMore:false,nextPage:null,background:true});
assert.equal(useNewsStore.getState().currentTopic,'WORLD');assert.equal(useNewsStore.getState().globalFeedPages['bg-tech'].pages['0'].length,1);
useNewsStore.getState().setGlobalFeedPage('visible-tech','TECHNOLOGY',0,[article],{hasMore:false,nextPage:null});assert.equal(useNewsStore.getState().currentTopic,'TECHNOLOGY');
console.log('Background page warming fills caches without silently navigating the active topic.');
