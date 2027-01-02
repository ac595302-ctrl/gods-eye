import InvestigationPin from '../../../investigations/ui/InvestigationPin';
import {InvestigationScopeBadge} from '../../../investigations/ui/InvestigationLensBar';
import {publicationContextRange} from '../../../../shared/publicationContextRange';
import { usePublisherPhoto } from '../../../global-feed/runtime/usePublisherPhoto';
import { useMapTranslation } from './useMapTranslation';
import { ChevronLeft, ChevronRight, Languages, MapPin } from 'lucide-react';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import './worldMapNewsDetail.css';
import './nearbyStories.css';
import '../worldMapMaterial.css';
import { geoFeedImage, newsMapHashtags, newsMapIsApproximate } from '../newsPresentation';
import {newsPointDateIsAhead,newsPointRecordedDate} from '../../runtime/recordedNewsDate';
import {researchVisualDateLabel} from '../../../../shared/researchVisual';
import { useMemo } from 'react';
import { orderNearbyStories } from '../newsReader';

export default function WorldMapNewsDetail({ point, nearby, nearbyOpen = false, onNearby }: { point: NewsGeoPoint; nearby?: { members: NewsGeoPoint[] } | null; nearbyOpen?: boolean; onNearby?(): void }) {
  const title = point.clusterMembers ? point.title.replace(/^\d+ nearby stories · /, '') : point.title;
  const translation = useMapTranslation(point, title);
  const members = useMemo(() => orderNearbyStories(nearby?.members || []), [nearby?.members]);
  const faces = useMemo(() => [...new Set(members.filter(member => member.id !== point.id && !member.privateSourceType && !member.synthetic && !member.modelGenerated).map(member => geoFeedImage(member.image)).filter((url): url is string => Boolean(url) && url !== point.image))].slice(0, 3), [members, point.id, point.image]);
  const {src:image,anchor,fail}=usePublisherPhoto<HTMLElement>(point);
  const photo = Boolean(image);
  const approximate = newsMapIsApproximate(point);
  const recordDate=newsPointRecordedDate(point);
  const earlier = recordDate && Date.now() - Date.parse(recordDate) > 24 * 3600_000;
  const date = recordDate ? (/T\d/.test(recordDate) ? new Date(recordDate).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : researchVisualDateLabel(recordDate)) : newsPointDateIsAhead(point) ? 'Publisher gives a future time' : 'Date not recorded';
  return <article ref={anchor} className="map-news-detail">
    {/* No picture, or one that failed: the story takes the space (no placeholder box). */}
    <div className="map-news-hero" data-photo={photo}>
      {photo && <img src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={fail} />}
      <div className="map-news-hero-meta"><span>{earlier ? 'Earlier reporting' : recordDate && point.priority === 'breaking' ? 'Breaking' : 'News'}</span><time dateTime={recordDate||undefined}>{date}</time></div>
    </div>
    {/* The bar names the publisher; a story with more than one says how many. */}
    {(point.source || (point.sourceCount || 0) > 1) && <div className="map-news-byline">{point.source && <span>{point.source}</span>}{(point.sourceCount || 0) > 1 && <span>{point.sourceCount} sources</span>}</div>}
    <h2>{translation?.title || title}</h2>
    {translation && <div className="map-news-translate">
      <button type="button" className="ge-btn ge-btn-small" disabled={translation.pending} onClick={translation.toggle}>
        <Languages size={14} aria-hidden="true"/>{translation.label}
      </button>
      <small role="status">{translation.note}</small>
    </div>}
    {nearby && members.length > 1 && onNearby && <button type="button" className="map-news-nearby" aria-expanded={nearbyOpen} onClick={onNearby}>
      {!nearbyOpen && faces.length > 0 && <i aria-hidden="true">{faces.map(url => <img key={url} src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = 'none'; }}/>)}</i>}
      <span>{nearbyOpen ? 'Close nearby stories' : `${members.length} nearby stories`}</span>{nearbyOpen ? <ChevronLeft size={16}/> : <ChevronRight size={16}/>}</button>}
    <div className="map-news-position"><MapPin size={13}/><span>{point.locationName}</span><span className="map-news-precision">{point.pinned ? 'Pinned' : approximate ? 'Approximate' : 'Located'}</span></div>
    {point.summary && point.summary !== point.title && <p className="map-news-summary">{translation?.summary || point.summary}</p>}
    {point.url&&/^https?:\/\//.test(point.url)&&<InvestigationPin context={{kind:'article',title:title.slice(0,500),url:point.url,timeRange:publicationContextRange(recordDate)}}/>}
    <InvestigationScopeBadge item={{text:[point.title,point.summary,point.source].join(' '),date:recordDate||undefined,url:point.url}}/>
    <details className="map-news-evidence"><summary>Location evidence · {approximate?'Approximate':'Recorded match'}</summary>
      <p>Map position: {point.lat.toFixed(4)}°, {point.lng.toFixed(4)}°. {approximate ? 'This is an approximate placement, not a verified incident coordinate.' : 'Placement is based on the evidence below.'}</p>
      {typeof point.geoConfidence==='number'&&<p>Resolver score: {point.geoConfidence.toFixed(2)}. This is not a calibrated probability that the event occurred at these coordinates.</p>}
      <p>{(point.geoEvidence || ['No evidence recorded.']).join(' · ')}</p>
      <p>{[point.category, point.sourceType, point.geoMethod, point.pinned ? 'Manually pinned' : null].filter(Boolean).join(' · ')}</p>
      {point.sourceNames?.length ? <p>Sources: {point.sourceNames.join(' · ')}</p> : null}
      {point.tags?.length ? <p>Source tags: {newsMapHashtags(point.tags).join(' ')}</p> : null}
      {point.canonicalArticleIds?.length ? <p>Canonical articles: {point.canonicalArticleIds.join(' · ')}{point.canonicalRevisionId ? ` · Revision ${point.canonicalRevisionId}` : ''}</p> : null}
    </details>
  </article>;
}
