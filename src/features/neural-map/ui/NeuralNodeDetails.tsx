import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import MarketRecordContext from './MarketRecordContext';
import InvestigationPin from '../../investigations/ui/InvestigationPin';
import {neuralInvestigationContext} from '../runtime/neuralInvestigationContext';
import { useMemo, useState,Suspense } from 'react';
import { lazy } from '../../../platform/lazyView';
const EditorAccess=lazy(()=>import('../../unified-memory/ui/add-entity/EditorAccess'));
const CanonicalRecordDetails=lazy(()=>import('../../unified-memory/ui/entities/CanonicalRecordDetails'));
import { ArrowUpRight, BookOpen, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, EyeOff, FileText, ImageOff, Plus, X } from 'lucide-react';
import type { Entity, Connection } from '../../../store/useEntityStore';
import { neuralNodePreview } from '../runtime/nodePreview';
import { sentencesWithin } from '../../../shared/wordLines';
import { connectionSupport } from '../runtime/connectionSupport';
import {MEMORY_RECORD_TYPES} from '../../../shared/memoryRecordPresentation';
import {memoryGraphRecordType} from '../../../shared/memoryRecordPresentation';
import {TokenSign} from './TokenSign';
import './neuralNodeDetails.css';
import {EvidenceActions} from '../../investigations/ui/EvidenceNavigation';
import PredictButton,{PREDICTABLE_GRAPH_TYPES} from '../../predictions/ui/PredictButton';
import UniversalHandoffMenu from '../../unified-memory/ui/UniversalHandoffMenu';
type Relation = {
    connection: Connection;
    related: Entity;
};
const PAGE_SIZE=20;
const human = (value: unknown) => String(value || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
const sentence = (value: string) => value ? value[0].toUpperCase() + value.slice(1) : value;
const valueText = (value: unknown) => typeof value === 'object' ? JSON.stringify(value).slice(0, 1200) : String(value);
/** Group order: recorded links first, then name matches, then classification and hints. */
const GROUPS = ['Recorded relationships', 'Mentioned in this record', 'Named in other records', 'Classification and provenance', 'Topics', 'Exploration hints'] as const;
const GROUP_NOTE: Partial<Record<typeof GROUPS[number], string>> = {
  'Named in other records': 'These records contain the name in their title or summary. They are text matches, not reviewed links, and may name someone else.',
  Topics: 'Topic tags classify a source. They do not establish an event or a causal link.',
  'Exploration hints': 'Shared context only. Not a source-backed relationship.',
};
/** A record and what connects it, in the sidebar's visual language (owner, 23 Nov 2026: "de-slopify… make 'What
 * connects this record' more sizey, resize everything, realign everything"). */
export default function NeuralNodeDetails({ entity, relations, totalConnections, onClose, onInspectNode, onInspectConnection, onAddLink, onOpenImportedSource, onOpenArticle, onHide, onTransfer, onRecordRefused, sourceExport, storyReason }: {
    entity: Entity;
    storyReason?:string;
    relations: Relation[] | ((start:number,end:number)=>Relation[]);
    totalConnections: number;
    onClose(): void;
    onInspectNode(id: string): void;
    onInspectConnection(connection: Connection): void;
    onAddLink?(): void;
    onTransfer?():void;
    onHide?():void;
    onRecordRefused?(id:string):void;
    sourceExport?:boolean;
    onOpenImportedSource?(): void;
    onOpenArticle?(): void;
}) {
    const preview = useMemo(() => neuralNodePreview(entity), [entity]), [failed, setFailed] = useState('');
    const memoryContext=neuralInvestigationContext(entity);
    const [canonicalOpened,setCanonicalOpened]=useState(false),[expandedSummary,setExpandedSummary]=useState('');
    // No cut-off text (owner, 4 Dec 2026): the summary opens with its whole leading sentences (up to about 280 characters),
    // so the reading action and the first connections stay in view; the button shows the remaining sentences.
    const summaryLead=useMemo(()=>sentencesWithin(preview.description,280),[preview.description]);
    const summaryHasMore=!!summaryLead&&summaryLead.length<String(preview.description||'').replace(/\s+/g,' ').trim().length;
    // Held per summary text, so another record opens short again.
    const summaryExpanded=!!preview.description&&expandedSummary===preview.description;
    const metadata = entity.metadata || {}, entries = Object.entries(metadata).filter(([key, value]) => value != null && value !== '' && !/^(worldMemory(?:NodeId|NodeKey|SourceId|RawLabel|DisplayLabel)|labelSanitized|rawTitle|objectId)$/i.test(key));
    const recordType = memoryGraphRecordType(String(entity.type || ''), entity.metadata?.worldMemoryRecordType);
    const typeLabel = entity.type === 'document' ? sentence(preview.typeLabel) : entity.type === 'concept' ? 'Topic' : sentence(human(entity.type));
    const meta = [preview.publisher, preview.date && `${preview.dateLabel} ${preview.date}`, preview.sourceCount && `${preview.sourceCount} source ${preview.sourceCount === 1 ? 'record' : 'records'}`, preview.review && sentence(human(preview.review))].filter(Boolean) as string[];
    const [requestedPage,setPage]=useState(0);
    const last=Math.max(0,Math.ceil(totalConnections/PAGE_SIZE)-1);
    const page=Math.min(requestedPage,last);
    // Keep keyboard focus on the control that just reached a boundary.
    // Both clicks and key presses must stay inside the current range.
    const changePage=(next:number)=>setPage(Math.max(0,Math.min(next,last)));
    const start=page*PAGE_SIZE,end=Math.min(totalConnections,start+PAGE_SIZE);
    const grouped = useMemo(() => {
        const rows=typeof relations==='function'?relations(start,end):relations.slice(start,end);
        const groups = new Map<string, Relation[]>();
        for (const relation of rows) {
            const support = connectionSupport(relation.connection);
            const key = support.textMatch ? 'Named in other records' : support.affinity ? 'Exploration hints' : support.association ? support.type === 'tagged_with' ? 'Topics' : 'Classification and provenance' : support.type === 'mentions' ? 'Mentioned in this record' : 'Recorded relationships';
            if (!groups.has(key))
                groups.set(key, []);
            groups.get(key)!.push(relation);
        }
        return [...groups].sort(([a], [b]) => GROUPS.indexOf(a as typeof GROUPS[number]) - GROUPS.indexOf(b as typeof GROUPS[number]));
    }, [relations,start,end]);
    return <aside data-neural-occlusion data-neural-transient className="neural-node-details" aria-label="Record details" data-testid="neural-map-selected-node-panel">
  <header className="neural-detail-head">
   <span className="neural-detail-type"><TokenSign type={recordType} color={MEMORY_RECORD_TYPES[recordType].color} size={20}/>{typeLabel}</span>
   <div className="neural-detail-head-actions">
    {onHide&&<button type="button" aria-label="Hide from this map" title="Hide from this map" onClick={onHide}><EyeOff size={15}/></button>}
    <button type="button" aria-label="Close record details" title="Close" data-testid="neural-map-close-node-btn" onClick={onClose}><X size={17}/></button>
   </div>
  </header>
  <div className="neural-node-detail-scroll">
   {preview.photo && <figure>{failed === preview.photo ? <div className="neural-detail-image-error"><ImageOff size={20}/>Source image unavailable</div> : <img src={preview.photo} alt={'Recorded source image for ' + entity.name} decoding="async" referrerPolicy="same-origin" onError={() => setFailed(preview.photo!)}/>}<figcaption>Image retained with this source record</figcaption></figure>}
   <div className="neural-node-detail-copy">
    <h2>{entity.name}</h2>
    {meta.length>0&&<p className="neural-detail-meta">{meta.map((item,index)=><span key={index}>{item}</span>)}</p>}
    {preview.aliases.length > 0 && <p className="neural-detail-aliases">Also known as {preview.aliases.join(', ')}</p>}
    {preview.description && <div className="neural-detail-description"><p id="neural-record-summary" className="neural-detail-summary">{summaryHasMore&&!summaryExpanded?summaryLead:preview.description}</p>{summaryHasMore&&<button type="button" aria-controls="neural-record-summary" aria-expanded={summaryExpanded} onClick={()=>setExpandedSummary(summaryExpanded?'':String(preview.description))}>{summaryExpanded?'Short summary':'Full summary'}</button>}</div>}
    <div className="neural-detail-actions">
     {onTransfer && <button type="button" className="neural-detail-open-source" onClick={onTransfer}>Send graph</button>}
     {onOpenArticle && <button type="button" className="neural-detail-open-source is-primary" onClick={onOpenArticle}><BookOpen size={14}/>Read article</button>}
     {onOpenImportedSource&&<button type="button" className="neural-detail-open-source" onClick={onOpenImportedSource}><FileText size={14}/>Open file in Analytics</button>}
     {memoryContext.objectId&&<UniversalHandoffMenu className="neural-detail-open-source" records={[{id:memoryContext.objectId,displayLabel:entity.name,kind:entity.type,metadata:entity.metadata}]} origin="neural-map" label="Handoff"/>}
     <InvestigationPin context={memoryContext}/>
     <EvidenceActions context={memoryContext} metadata={entity.metadata}/>
     {PREDICTABLE_GRAPH_TYPES.has(entity.type)&&memoryContext.objectId&&<PredictButton className="neural-detail-open-source" subjectId={memoryContext.objectId} subjectLabel={entity.name}/>}
     {preview.url && <a aria-label="Open original source" className="neural-detail-original" href={preview.url} target="_blank" rel="noopener noreferrer">Original source<ArrowUpRight size={13}/></a>}
    </div>
    {memoryContext.objectId&&<Suspense fallback={null}><EditorAccess key={memoryContext.objectId} id={memoryContext.objectId} from="neural-map" legacyLink={!!onAddLink}/></Suspense>}
    <MarketRecordContext metadata={metadata}/>
    {storyReason&&<section className="neural-detail-story-reason"><h3>Why this belongs</h3><p>{storyReason}</p></section>}
    <section className="neural-detail-connections" aria-labelledby="neural-detail-connections-title">
     <div className="neural-detail-section-heading"><h3 id="neural-detail-connections-title">What connects this record</h3><span className="neural-detail-count" title="Recorded links between this record and others loaded on this map; the source count above is how many sources report the record">{totalConnections} {totalConnections===1?'link':'links'} on this map</span>{onAddLink && <button type="button" onClick={onAddLink}><Plus size={13}/>Add link</button>}</div>
     {last>0&&<nav className="neural-relation-pages" aria-label="Record connections">
      <button type="button" aria-label="First page" title="First page" aria-disabled={!page} onClick={()=>changePage(0)}><ChevronsLeft size={16}/></button>
      <button type="button" aria-label="Previous page" title="Previous page" aria-disabled={!page} onClick={()=>changePage(page-1)}><ChevronLeft size={16}/></button>
      <span role="status">{(start+1).toLocaleString()}–{end.toLocaleString()} of {totalConnections.toLocaleString()}</span>
      <button type="button" aria-label="Next page" title="Next page" aria-disabled={page===last} onClick={()=>changePage(page+1)}><ChevronRight size={16}/></button>
      <button type="button" aria-label="Last page" title="Last page" aria-disabled={page===last} onClick={()=>changePage(last)}><ChevronsRight size={16}/></button>
     </nav>}
     {grouped.map(([group, items]) => <div className="neural-detail-relation-group" key={group}>
      <h4>{group}<span>{items.length}</span></h4>
      {GROUP_NOTE[group as typeof GROUPS[number]]&&<p className="neural-detail-group-context">{GROUP_NOTE[group as typeof GROUPS[number]]}</p>}
      <ul>{items.map(({ connection, related }) => {
        const support = connectionSupport(connection);
        // A name match's explanation is the group note; repeating it on every row was noise (owner native check, 23 Nov).
        const quote = support.textMatch ? '' : support.fragments[0]?.text;
        const incoming=connection.target===entity.id;
        const relationTitle=support.branch?(incoming?'Parent of':'Child of'):sentence(human(connection.label||support.type));
        const direction=support.direction==='symmetric'?'Both ways':incoming?'Incoming':'Outgoing';
        return <li key={connection.id} data-text-match={support.textMatch||undefined}>
         <button type="button" className="neural-detail-related" onClick={() => onInspectNode(related.id)}><strong>{related.name}</strong><ChevronRight size={15} aria-hidden="true"/></button>
         {!support.textMatch&&<div className="neural-detail-relation-row">
          <button type="button" className="neural-detail-relation" onClick={() => onInspectConnection(connection)}>{relationTitle}</button>
          <span className="neural-detail-review">{support.branch?'Your branch':direction+' · '+(support.review==='verified'?'Reviewed':sentence(human(support.review)))}</span>
         </div>}
         {support.period&&<span className="neural-detail-review">{support.period}</span>}
         {quote&&<blockquote><q>{quote}</q>{support.fragments[0]?.field&&<cite>{sentence(human(support.fragments[0].field))}</cite>}</blockquote>}
        </li>;
      })}</ul>
     </div>)}
     {!totalConnections&&<p className="neural-detail-empty">No connections in this view.</p>}
    </section>
    <div className="neural-detail-disclosures">
     <details className="neural-detail-raw" onToggle={event=>{if(event.currentTarget.open)setCanonicalOpened(true);}}><summary>Complete Unified Memory record</summary>{canonicalOpened&&<Suspense fallback={<LoadingSkeleton label="Reading retained record" shape="lines" />}><CanonicalRecordDetails sourceExportHost={sourceExport?'neural-map':undefined} editorControls={false} key={JSON.stringify([memoryContext.objectId,metadata.graphRevision])} id={memoryContext.objectId} onRefused={onRecordRefused}/></Suspense>}</details>
     {!!entries.length && <details className="neural-detail-raw"><summary>Record metadata and provenance</summary><dl>{entries.map(([key, value]) => <div key={key}><dt>{human(key)}</dt><dd>{valueText(value)}</dd></div>)}</dl></details>}
    </div>
   </div>
  </div>
 </aside>;
}
