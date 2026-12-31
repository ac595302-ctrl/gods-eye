import React, {useState} from 'react';
import ProgressiveNewsBrief from '../../../src/features/global-feed/ui/ProgressiveNewsBrief';
import '../../../src/features/global-feed/ui/liveWire.css';
import GlobalFeedSettings from '../../../src/features/global-feed/ui/GlobalFeedSettings';
import {createRoot} from 'react-dom/client';
import ReaderSummarySettings from '../../../src/features/article-reader/ui/ReaderSummarySettings';
import './appStyles';
import '../../../src/features/settings/ui/settingsWorkspace.css';
function BriefFixture(){
 const [second,setSecond]=useState(false),[revision,setRevision]=useState(1),[opened,setOpened]=useState('');
 const id=second?'b':'a',canonical=location.search.includes('canonical');
 const article={id,title:second?'Second synthetic article':'First synthetic article',link:'https://example.com/synthetic/'+id,source:'Fixture News',image:'',pubDate:'2026-10-01',contentSnippet:'A source-only synthetic brief for cache qualification.',...(canonical?{canonicalArticleId:'article-'+id,canonicalRevisionId:'revision-'+id+'-'+revision}:{})};
 return <><button onClick={()=>setSecond(true)}>Next article</button><button onClick={()=>setRevision(value=>value+1)}>New revision</button><output>{opened}</output><ProgressiveNewsBrief article={article} onOpenReader={value=>setOpened('Reader opened: '+value.title)}/></>;
}
createRoot(document.getElementById('root')!).render(location.search.includes('feed-settings')?<GlobalFeedSettings onClose={()=>{document.getElementById('root')!.textContent='Settings closed';}}/>:location.search.includes('brief')?<BriefFixture/>:<main style={{maxWidth:700,margin:'24px auto',padding:16}}><ReaderSummarySettings onChange={()=>{}}/></main>);
