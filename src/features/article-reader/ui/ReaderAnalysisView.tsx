import type { ArticleSummary } from '../../../store/useNewsStore';
import type { KnowledgeExtractionPacket } from '../../../types/readerKnowledge';

/** A saved or new analysis of the open article: one column of plain text. A part with nothing in it is not shown. */
const TYPES: Record<string, string> = { person: 'Person', organization: 'Organization', location: 'Place', place: 'Place', event: 'Event' };
const RISKS: Record<string, string> = { CRITICAL: 'Critical', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', UNKNOWN: 'Not assessed' };
const many = (count: number, one: string, several: string) => `${count.toLocaleString()} ${count === 1 ? one : several}`;
const plain = (value: string) => value.replace(/[_-]+/g, ' ');

export default function ReaderAnalysisView({ analysis }: { analysis: ArticleSummary & { knowledge: KnowledgeExtractionPacket } }) {
  const { knowledge, strategicImpact, entityRadar, chronology, threatMatrix } = analysis;
  const nameOf = (id: string) => knowledge.entities.find(entity => entity.id === id)?.name || knowledge.events.find(event => event.id === id)?.label || id;
  const counts = [[knowledge.entities.length, 'name', 'names'], [knowledge.events.length, 'event', 'events'], [knowledge.connections.length + knowledge.causalLinks.length, 'link', 'links']] as const;
  const risk = RISKS[threatMatrix.riskLevel] || threatMatrix.riskLevel;
  return <div className="reader-analysis-details">
    <div className="reader-analysis-intro">
      <p className="reader-analysis-synopsis">{knowledge.synopsis}</p>
      <p className="reader-analysis-counts" aria-label="Extracted records">{counts.map(([count, one, several]) => many(count, one, several)).join(' · ')}</p>
      {knowledge.classifiers.length > 0 && <p className="reader-analysis-counts">{knowledge.classifiers.slice(0, 8).map(item => `${plain(item.dimension)}: ${item.value}`).join(' · ')}</p>}
    </div>
    {strategicImpact.length > 0 && <section><h3>Why it matters</h3><ul className="reader-analysis-points">{strategicImpact.map((impact, index) => <li key={index}>{impact}</li>)}</ul></section>}
    {entityRadar.length > 0 && <section><h3>Names in this article</h3><ul className="reader-analysis-names">{entityRadar.map((entity, index) => <li key={index}>
      <div><strong>{entity.name}</strong><small>{TYPES[entity.type] || plain(entity.type)}</small></div>
      {entity.description && <p>{entity.description}</p>}
    </li>)}</ul></section>}
    {knowledge.connections.length > 0 && <section><h3>How they are linked</h3><ul className="reader-analysis-links">{knowledge.connections.slice(0, 4).map(link => <li key={link.id}><strong>{nameOf(link.sourceId)}</strong> {plain(link.predicate)} <strong>{nameOf(link.targetId)}</strong></li>)}</ul></section>}
    {chronology.length > 0 && <section><h3>Timeline</h3><ol className="reader-analysis-time">{chronology.map((item, index) => <li key={index}><time>{item.time}</time><p>{item.event}</p></li>)}</ol></section>}
    <section><h3>Risk: {risk.toLowerCase()}</h3><dl className="reader-analysis-risk">
      {threatMatrix.primaryVector && <><dt>How it works</dt><dd>{threatMatrix.primaryVector}</dd></>}
      {threatMatrix.secondaryRisks.length > 0 && <><dt>Other risks</dt><dd><ul>{threatMatrix.secondaryRisks.map((item, index) => <li key={index}>{item}</li>)}</ul></dd></>}
      {threatMatrix.mitigation && <><dt>What would lower it</dt><dd>{threatMatrix.mitigation}</dd></>}
    </dl></section>
  </div>;
}
