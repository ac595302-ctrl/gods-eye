import {useState} from 'react';
import {Newspaper} from 'lucide-react';
import {brokenPhoto,noteBrokenPhoto} from '../../../components/media/photoHints';
import type {Article} from '../../../store/useNewsStore';
import {getArticlePublisherDisplayName,publisherIconUrl} from '../runtime/sources-review/newsPublisher';
/** Publisher-owned icon, never a guessed logo or an article illustration. */
/** With `withName`, the publisher's readable name follows the mark; without a mark the name stands alone (owner, 16 Dec
 * 2026: Coverage Lens showed the same newspaper glyph on every story). */
/** `missing` says what stands in for a publisher with no mark of its own (owner, 17 Dec 2026: "Unrated publishers show a
 * plain page icon in place of their logo"): 'none' where the readable name is already beside it, 'name' where the mark
 * stands alone (it shows the name), and 'glyph' (the older newspaper glyph) only where a caller still asks for it. */
export default function PublisherMark({article,withName=false,missing='glyph'}:{article:Pick<Article,'source'>&Partial<Article>;withName?:boolean;missing?:'glyph'|'none'|'name'}){
 const src=publisherIconUrl(article),[failed,setFailed]=useState(''),[opened]=useState(Date.now),name=getArticlePublisherDisplayName(article);
 // A mark that did not load a moment ago is not drawn again: it stood there for one frame at each opening, and the names moved.
 const hasMark=Boolean(src&&failed!==src&&!brokenPhoto(src,opened)),fail=()=>{noteBrokenPhoto(src!);setFailed(src!);};
 if(withName)return <span className="news-publisher-named">{hasMark&&<span className="news-publisher-mark" aria-hidden="true"><img src={src!} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={fail} onLoad={event=>{if(event.currentTarget.naturalWidth<8)fail();}}/></span>}<span className="news-publisher-name">{name}</span></span>;
 if(!hasMark&&missing==='none')return null;
 if(!hasMark&&missing==='name')return <span className="news-publisher-mark-name">{name}</span>;
 return <span className="news-publisher-mark" aria-label={name}>{hasMark?<img src={src!} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={fail} onLoad={event=>{/* A 1×1 placeholder is not a mark (Middle East Eye, 29 Nov 2026). */if(event.currentTarget.naturalWidth<8)fail();}}/>:<Newspaper aria-hidden="true" size={18}/>}</span>;
}
