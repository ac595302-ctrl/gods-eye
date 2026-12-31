import {SituationGraphPicker} from './SituationGraphPicker';
import { useMemo, useState } from 'react';
import {usePublisherPhoto} from '../../../global-feed/runtime/usePublisherPhoto';
import { ChevronRight, Database, LocateFixed, Radar, RefreshCw } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import type { Article } from '../../../../store/useNewsStore';
import { situationStart, type SituationStart } from '../../contracts/situationStart';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { suggestedSituations } from '../situationCoverage';
import type { SituationContext } from '../useSituationCoverage';
import { geoFeedImage } from '../newsPresentation';

const openRecord = (objectId: string) => useAppStore.getState().openWindow('database', 'Unified Memory', { objectId });

/** Keep the primary brief and the map usable on short hosts. Secondary media expands inline in
 * the one scrollable feed. A place in a video/post is not an automatically verified event. */
export function SituationSources({ context, inArea, onRead }: {
  context: SituationContext; inArea: number; onRead(article: Article): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { objectId, media, unplaced, related, onFit } = context;
  const extras = media.length + unplaced.length;
  if (!objectId && !context.issue) return null;
  return <div className="map-source-links" role="group" aria-label="Situation coverage" aria-busy={context.loading}>
    {(related.length > 0 || onFit) && <div className="map-coverage-summary">
      <span>{inArea} in area{related.length > 0 && <> · {context.onFitRelated
        ? <button type="button" title="Fit the area and nearby reported places" onClick={context.onFitRelated}>{related.length} related elsewhere</button>
        : <>{related.length} related elsewhere</>}</>}</span>
      {onFit && <button type="button" title="Fit the selected area" onClick={onFit}>
        <LocateFixed size={14} aria-hidden="true"/>Fit</button>}
    </div>}
    {context.loading && <span className="sr-only" role="status">Checking Unified Memory…</span>}
    <div className="map-coverage-buttons">
      {objectId && <button type="button" title="Open the saved situation" onClick={() => openRecord(objectId)}>
        <Database size={13} aria-hidden="true"/>Unified Memory</button>}
      {objectId&&<SituationGraphPicker rows={context.mapChoices||[]} partial={!!context.partial}/>}
      {extras > 0 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(open => !open)}>
        <ChevronRight size={14} aria-hidden="true"/>{extras} more {extras === 1 ? 'source' : 'sources'}</button>}
    </div>
    {(context.issue || context.partial) && <div className="map-coverage-recovery">
      <small role="status">{context.issue || 'Some saved sources could not be checked.'}</small>
      <button type="button" disabled={context.loading} onClick={context.refresh}>
        <RefreshCw size={13} aria-hidden="true"/>Retry
      </button>
    </div>}
    {expanded && <div className="map-coverage-more">
      {media.map(item => <button key={item.id} type="button" onClick={() => openRecord(item.id)}>
        <Picture image={item.image}/>
        <span><small>{[item.kind === 'video' ? 'Video' : item.kind === 'social_post' ? 'Post' : 'Station', item.publisher, item.place].filter(Boolean).join(' · ')}</small>
          {item.title}</span>
      </button>)}
      {unplaced.length > 0 && <small>Related reports without a confirmed map location</small>}
      {unplaced.map(({ article }) => <button key={article.id} type="button" onClick={() => onRead(article)}>
        <ArticlePhoto article={article}/><span><small>{article.source}</small>{article.title}</span>
      </button>)}
    </div>}
  </div>;
}

function ArticlePhoto({article}:{article:Article|NewsGeoPoint}) {
  const {anchor,src,fail}=usePublisherPhoto<HTMLImageElement>(article,{small:true});
  return <img ref={anchor} alt="" src={src||undefined} referrerPolicy="no-referrer" loading="lazy" decoding="async"
    style={src?undefined:{position:'absolute',width:1,height:1,opacity:0,pointerEvents:'none'}} onError={src?fail:undefined}/>;
}

function Picture({ image }: { image?: string }) {
  const url = geoFeedImage(image);
  const [failed, setFailed] = useState('');
  return url && failed !== url ? <img alt="" src={url} referrerPolicy="no-referrer" loading="lazy"
    decoding="async" fetchPriority="low" onError={() => setFailed(url)}/> : null;
}

export function SituationSuggestions({ points, onStart }: {
  points: readonly NewsGeoPoint[]; onStart(draft: SituationStart): void;
}) {
  const rows = useMemo(() => suggestedSituations(points), [points]);
  const [more, setMore] = useState(false);
  if (!rows.length) return null;
  return <div className="map-suggestions" role="group" aria-label="Suggested situations">
    {rows.slice(0, more ? 3 : 1).map(({ key, point, publishers }) => {
      const draft = situationStart('story', { lat: point.lat, lng: point.lng, label: point.locationName,
        range: point.geoPrecision === 'region' ? 1_000_000 : 280_000 }, point);
      return draft && <button type="button" className="map-start-suggestion" key={key}
        aria-label={'Start situation from ' + point.title} onClick={() => onStart(draft)}>
        <ArticlePhoto article={point}/>
        <span><small><Radar size={13} aria-hidden="true"/> {point.locationName} · {publishers} publishers</small>
          {point.title}<small>Start situation <ChevronRight size={13} aria-hidden="true"/></small></span>
      </button>;
    })}
    {rows.length > 1 && <button type="button" aria-expanded={more} onClick={() => setMore(show => !show)}>
      {more ? 'Show fewer suggestions' : 'More situations · ' + (rows.length - 1)}</button>}
  </div>;
}
