import {smallPictureUrl} from '../../../shared/smallPictureUrl';
import {normalizeCanonicalNewsUrl} from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';
import {neuralNodeCaption} from './neuralNodeCaption';
import { useMemo, useRef, useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { NeuralCluster } from './neuralGraphTypes';
import type { StoryNode } from './NeuralFocusLabels';
import './neuralClusterStory.css';
import {neuralPublicationDate} from './neuralPublicationDate';
import { storyLead } from './neuralStorySelection';
import {neuralNodePreview} from '../runtime/nodePreview';

/** Publication metadata only: ingestion/creation dates and event-time guesses are excluded. */
export function publicationStory(nodes: readonly StoryNode[]) {
  const articles=new Set<string>(), urls=new Set<string>();
  return [...nodes].sort((a,b)=>Number(b.entity?.metadata?.canonicalRevisionNumber||0)-Number(a.entity?.metadata?.canonicalRevisionNumber||0)).flatMap(node => {
    const metadata = node.entity?.metadata;
    const articleId=metadata?.canonicalArticleId;
    const url=normalizeCanonicalNewsUrl(metadata?.publicSourceUrl||metadata?.sourceUrl||metadata?.url||metadata?.article?.link||metadata?.article?.url);
    if(typeof articleId==='string'&&articles.has(articleId)||url&&urls.has(url))return [];
    const raw = metadata?.publishedAt || metadata?.article?.pubDate;
    const date=neuralPublicationDate(raw);if(!date)return [];
    if(typeof articleId==='string')articles.add(articleId);if(url)urls.add(url);
    return [{node, ...date, publisher:typeof metadata?.publisher === 'string' ? metadata.publisher : node.entity?.source || '', image:node.entity?smallPictureUrl(neuralNodePreview(node.entity).photo||'')||undefined:undefined}];
  }).sort((a, b) => a.timestamp - b.timestamp || a.node.id.localeCompare(b.node.id));
}
export function NeuralClusterHeading({cluster,nodes,onClear,compact=false}:{compact?:boolean;cluster:NeuralCluster;nodes:readonly StoryNode[];onClear():void}) {
  const lead = storyLead(nodes, cluster.representativeNodeIds);
  return (
    <section data-neural-occlusion className="neural-cluster-heading" aria-label="Focused cluster">
      <div title={`Grouping: ${cluster.basis} · ${cluster.method || 'semantic grouping'}`}><small>{compact ? (cluster.relevance==='context'?'Topic group':'Story') : `Community · ${cluster.label}`}</small>
        <h3 title={lead?neuralNodeCaption(lead):cluster.label}>{lead?neuralNodeCaption(lead):cluster.label}</h3><p>{compact?(cluster.relevance==='context'?'Shared topics · not one event':'Coverage isolated'):<>{nodes.length.toLocaleString()} loaded records · {cluster.edgeCount.toLocaleString()} recorded links <span>· Story isolated</span></>}</p></div>
      <button type="button" onClick={onClear} aria-label="Show all clusters" title="Clear cluster focus"><X size={16}/></button>
    </section>
  );
}
export default function NeuralClusterStory({cluster, nodes, selectedNodeId, onSelect, onClear, showHeading=true}: {
  cluster: NeuralCluster; nodes: readonly StoryNode[]; selectedNodeId?: string; showHeading?: boolean;
  onSelect(node: StoryNode): void; onClear(): void;
}) {
  const publications = useMemo(() => publicationStory(nodes), [nodes]);
  const rail = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({previous: false, next: false});
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    const update = () => {
      const previous = el.scrollLeft > 2;
      const next = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setScroll(old => old.previous === previous && old.next === next ? old : {previous, next});
    };
    const measure = () => {
      // Fit complete records when the inspector opens or a sidebar is moved.
      const visible = Math.max(1, Math.min(el.childElementCount, Math.floor((el.clientWidth + 8) / 232)));
      el.style.setProperty('--publication-count', String(visible));
      update();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', update, {passive: true});
    measure();
    return () => {observer.disconnect(); el.removeEventListener('scroll', update);};
  }, [publications]);
  const turn = (direction: number) => {
    const el = rail.current;
    if (el) el.scrollBy({
      left: direction * (el.clientWidth + 8),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };
  return <>
    {showHeading&&<NeuralClusterHeading cluster={cluster} nodes={nodes} onClear={onClear}/>}
    <section data-neural-occlusion className="neural-publication-story" aria-label="Cluster publication timeline">
      <header>
        <strong><CalendarDays size={14}/>Publication timeline</strong>
        <small>{publications.length} dated {publications.length === 1 ? 'record' : 'records'}{publications.some(row => !row.dayOnly) ? ' · times in UTC' : ''}</small>
        {(scroll.previous || scroll.next) && <div className="neural-publication-scroll">
          <button type="button" disabled={!scroll.previous} aria-label="Previous publications" onClick={() => turn(-1)}><ChevronLeft size={16}/></button>
          <button type="button" disabled={!scroll.next} aria-label="Next publications" onClick={() => turn(1)}><ChevronRight size={16}/></button>
        </div>}
      </header>
      {publications.length ? <div ref={rail} className="neural-publication-items">{publications.slice(0,200).map(({node, dateTime, label, publisher, image}) => <button key={node.id} type="button"
        aria-pressed={selectedNodeId === node.id} onClick={() => onSelect(node)} title={`${neuralNodeCaption(node)} · ${publisher}`}>
        {image&&<img key={image} loading="lazy" decoding="async" src={image} alt="" onError={event=>{event.currentTarget.style.display='none';}}/>}<time dateTime={dateTime}>{label}</time>
        <strong>{neuralNodeCaption(node)}</strong><small>{publisher || 'Source not recorded'}</small>
      </button>)}{publications.length>200&&<p className="neural-publication-more">First 200 dated records · narrow the cluster to inspect more</p>}</div> : <p>No retained publication dates in this cluster.</p>}
    </section>
  </>;
}
