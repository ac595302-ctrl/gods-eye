import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Network, X } from 'lucide-react';
import type { NeuralCluster } from './neuralGraphTypes';
import type { StoryNode } from './NeuralFocusLabels';
import './neuralClusterStory.css';
import {neuralNodePreview} from '../runtime/nodePreview';

import {storyGroupingBasis} from './neuralStoryRelevance';
import {nodeIsEvidence} from './neuralGraphSemantics';
import {smallPictureUrl} from '../../../shared/smallPictureUrl';
import type {NeuralGraphModeLink} from './neuralGraphTypes';
import {storyLead} from './neuralStorySelection';
export {storyLead} from './neuralStorySelection';

export default function NeuralStoryPicker({ clusters, nodes, onSelect, onClose, rail=false, links=[] }: {
  clusters: readonly NeuralCluster[]; nodes: readonly StoryNode[];
  links?:readonly NeuralGraphModeLink[]; rail?:boolean; onSelect(cluster: NeuralCluster): void; onClose(): void;
}) {
  const [showContext,setShowContext]=useState(false);
  const contextCount=clusters.filter(cluster=>cluster.relevance==='context'&&cluster.semanticDimension!=='event').length;
  const sections=[
    {key:'event',label:'Recorded event groups',items:clusters.filter(cluster=>cluster.relevance==='event'||cluster.semanticDimension==='event')},
    {key:'coverage',label:'Related coverage',items:clusters.filter(cluster=>cluster.relevance!=='context'&&cluster.relevance!=='event'&&cluster.semanticDimension!=='event')},
    {key:'context',label:'Broad context',items:showContext?clusters.filter(cluster=>cluster.relevance==='context'&&cluster.semanticDimension!=='event'):[]},
  ];
  const shown=sections.flatMap(section=>section.items).slice(0,30);
  const indexed = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const trigger = (root.current?.ownerDocument ?? document).activeElement as HTMLElement | null;
    root.current?.focus();
    return () => { if (trigger?.isConnected) trigger.focus(); };
  }, []);
  return <section ref={root} tabIndex={-1} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose();}}} className={`neural-story-picker ${rail?'is-rail':''}`} aria-label="Choose a story">
    <header><div><small>Explore this map</small><h3>Stories & coverage</h3></div>
      <button type="button" onClick={onClose} aria-label="Close story chooser"><X size={16}/></button></header>
    <p>Open a recorded event group or related coverage. Shared topics stay separate.</p>
    <div className="neural-story-options">{sections.flatMap(section => {
     const items=section.items.filter(cluster=>shown.includes(cluster));
     return items.length?[<h4 key={section.key}>{section.label}<span>{items.length}</span></h4>,...items.map(cluster => {
      const members = cluster.nodeIds.flatMap(id => indexed.has(id) ? [indexed.get(id)!] : []);
      const lead = storyLead(members, cluster.representativeNodeIds);
      const Icon = lead ? FileText : Network;
      const photo=lead?.entity?neuralNodePreview(lead.entity).photo:undefined,image=photo?smallPictureUrl(photo):undefined;
      const sources=members.filter(nodeIsEvidence),sourceCount=sources.length,contextCount=members.length-sourceCount;
      const publications=sources.flatMap(node=>{const metadata=node.entity?.metadata,raw=metadata?.publishedAt||metadata?.article?.pubDate;return typeof raw==='string'&&Number.isFinite(Date.parse(raw))?[Date.parse(raw)]:[];}).sort((a,b)=>a-b);
      const date=(timestamp:number)=>new Date(timestamp).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
      const first=publications[0],last=publications[publications.length-1];
      const dateLabel=publications.length?`Published ${date(first)}${date(first)!==date(last)?' – '+date(last):''}${publications.length<sourceCount?' · '+(sourceCount-publications.length)+' undated':''}`:'Publication dates not recorded';
      const labelPrefix=cluster.label.replace(/[.…]+$/u,'').trim().toLocaleLowerCase();
      const repeatsLead=Boolean(lead?.name?.toLocaleLowerCase().startsWith(labelPrefix));
      return <button type="button" key={cluster.id} onClick={() => onSelect(cluster)}>
        <span className="neural-story-thumbnail" aria-hidden="true"><Icon size={19}/>{image&&<img loading="lazy" decoding="async" src={image} alt="" onError={event=>{event.currentTarget.style.display='none';}}/>}</span><span className="neural-story-copy"><strong>{cluster.relevance==='coverage'&&lead?.name?lead.name:cluster.label}</strong>
          {cluster.relevance!=='coverage'&&lead?.name&&!repeatsLead&&<small>{lead.name}</small>}
          <em>{sourceCount?`${sourceCount} source ${sourceCount===1?'record':'records'}${contextCount?' · '+contextCount+' context':''}`:`${contextCount} context records`}</em>
          {cluster.loadedMemberCount && cluster.loadedMemberCount>members.length && <small>{members.length} of {cluster.loadedMemberCount} loaded records shown</small>}
          <small className="neural-story-basis">{storyGroupingBasis(cluster,links)}</small>
          {sourceCount>0&&<small className="neural-story-dates" title="Publication dates in UTC; these are not event dates.">{dateLabel}</small>}</span>
      </button>;
    })]:[];
    })}</div>
    {contextCount>0&&<label className="neural-topic-toggle"><input type="checkbox" checked={showContext} onChange={event=>setShowContext(event.target.checked)}/>Show broad topic groups ({contextCount})</label>}
    {!shown.length && <p className="neural-story-empty">{contextCount?'Only broad context groups are available. Turn on broad topics to browse them.':'No related coverage found in this loaded view. Try a narrower source or topic search.'}</p>}
    {sections.reduce((sum,section)=>sum+section.items.length,0) > 30 && <small>First 30 groups shown · narrow the view to inspect more</small>}
  </section>;
}
