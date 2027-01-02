import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import ReaderModal from '../../../src/components/modals/ReaderModal';
import { useAppStore } from '../../../src/store/useAppStore';
import { useNewsStore } from '../../../src/store/useNewsStore';
import { normalizeKnowledgeExtractionPacket } from '../../../src/features/article-reader/runtime/readerKnowledgePacket';
import './appStyles';

const paragraphs = [
  'The awards are open to NAB radio member stations and recognize outstanding community service efforts over the past year.',
  'Entries are now open for the 41st annual National Association of Broadcasters Crystal Radio Awards.',
  'The awards recognize radio stations for outstanding community service efforts over the past year. They have been presented each year since 1987.',
  'NAB member stations must submit online entries detailing their local public service work. The deadline for entries is Oct. 31.',
  'Winners will be honored during a ceremony at the NAB State Leadership Conference in Washington, D.C., on March 2.',
  'A panel of judges representing the radio industry and community service organizations will review applications to select 50 finalists and 10 winners.',
  'Stations can review the entry rules and prepare supporting materials before submitting their applications.',
  'This is isolated fixture content, based on the design reference supplied by the user. No publisher, account or live model is contacted.',
];
const content = paragraphs.join('\n\n');
const article = { title: 'NAB Opens Crystal Radio Awards Entry Window', content, htmlContent: paragraphs.map(p => '<p>' + p + '</p>').join('') + '<p><a href="https://example.test/rules">Read the entry rules</a></p>', excerpt: paragraphs[0], byline: 'Synthetic News Desk', siteName: 'Fixture News', length: content.length, extractionMethod: 'structured-api' };
const staleFooter=location.search.includes('stale-footer');
if (location.search.includes('promo')) {
  article.byline = 'Latest NewsPublishedNov 17, 2026';
  article.htmlContent = '<p>Sign up for our free newsletter to get the latest headlines delivered to your inbox every weekday.</p>' + article.htmlContent;
}
if(staleFooter){article.content='Got a confidential news tip? We want to hear from you. Sign up for free newsletters and get more CNBC delivered to your inbox. Get this delivered to your inbox, and more info about our products and services. All Rights Reserved. Data is a real-time snapshot. Stock Quotes and Market Data.';article.htmlContent='<p>'+article.content+'</p>';article.length=article.content.length;}
const financePreview = location.search.includes('finance-preview');
const publisher = location.search.includes('publisher') || financePreview;
const savedReaderRecord = location.search.includes('saved-analysis')
  ? {id:'saved-reader-receipt',sourceId:'receipt-source-v1',analysisVersion:'reader-version-fixture'} : undefined;
if (location.search.includes('cached')) {
  const summary = { strategicImpact: ['Cached impact one', 'Cached impact two', 'Cached impact three'], entityRadar: [{ name: 'NAB', type: 'organization', description: 'Fixture' }], chronology: [{ time: 'Oct 1', event: 'Entries open' }], threatMatrix: { riskLevel: 'low', primaryVector: 'Fixture risk', secondaryRisks: [], mitigation: 'Verify' }, knowledge: normalizeKnowledgeExtractionPacket({ synopsis: 'Cached article analysis.' }, { kind: 'article', title: article.title, content, url: 'https://example.test/article', publisher: 'Fixture News', modelRoute: location.search.includes('provenance')?'openrouter:captured-fixture':'fixture' }) };
  useNewsStore.getState().cacheArticle(financePreview ? 'https://www.marketwatch.com/story/fixture' : 'https://example.test/article', article, summary);
}
const width = Math.min(1300, window.innerWidth - 24), height = window.innerHeight - 24;
useAppStore.setState({ windows: [{ id: 'reader-fixture', type: 'reader', title: 'SECURE READER', isMinimized: false, isMaximized: false, position: { x: 12, y: 12 }, size: { width, height }, zIndex: 2, data: { savedReaderRecord, preParsed: !publisher, ...(!publisher ? { article } : {}), ...(location.search.includes('email') ? { sourceType: 'email' } : {}), ...(location.search.includes('social-link') ? {} : { contentSnippet: 'Feed preview only. '.repeat(20) }), ...(location.search.includes('feed-image') ? { image: 'https://cdn.example.com/preview.svg' } : {}), title: article.title, source: financePreview ? 'MarketWatch' : 'Fixture News', pubDate: '2026-10-01', link: financePreview ? 'https://www.marketwatch.com/story/fixture' : 'https://example.test/article' } }], activeWindowId: 'reader-fixture' });
(window as any).readerFixtureWindows=()=>useAppStore.getState().windows;
// Switches the open Reader to another article, as the Feed does when a new card opens.
(window as any).readerFixtureReplace=(patch:Record<string,unknown>)=>useAppStore.setState(state=>({windows:state.windows.map(item=>item.id==='reader-fixture'?{...item,data:{...item.data,...patch}}:item)}));
const IntelSearch = React.lazy(() => import('../../../src/features/intel-search/ui'));
const SettingsModal = React.lazy(() => import('../../../src/components/modals/SettingsModal'));
function ReaderFixture() {
  const windows = useAppStore(state => state.windows);
  const handoff = location.search.includes('handoff') ? windows.find(window => window.type === 'intel-search') : null;
  const settings=windows.find(window=>window.type==='settings');
  return <><ReaderModal windowId="reader-fixture" />{settings&&<Suspense fallback={null}><SettingsModal windowId={settings.id}/></Suspense>}{handoff && <div style={{position:'fixed',inset:12,zIndex:10,background:'#07121e'}}><Suspense fallback={null}><IntelSearch launchData={handoff.data} /></Suspense></div>}</>;
}
createRoot(document.getElementById('root')!).render(<ReaderFixture />);
