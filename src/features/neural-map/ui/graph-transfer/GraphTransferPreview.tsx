import { graphValidity } from '../../../../shared/graphValidity';
import GraphFigure from '../../../unified-memory/ui/graph-consumer/GraphFigure';
import { ArrowDown, ArrowLeftRight, Check, FileText, Network } from 'lucide-react';
import type { GraphTransferPreview as Preview } from './graphTransferModel';

const human = (value: string) => value.replace(/[_-]+/g, ' ');

export default function GraphTransferPreview({ preview }: { preview: Preview }) {
  const normalizedNames = new Map<string, number>();
  for (const record of preview.records) {
    const name = (record.title || 'Untitled record').toLocaleLowerCase();
    normalizedNames.set(name, (normalizedNames.get(name) ?? 0) + 1);
  }
  const records = new Map(preview.records.map(record => {
    const name = record.title || 'Untitled record';
    return [record.id, { name, duplicate: (normalizedNames.get(name.toLocaleLowerCase()) ?? 0) > 1 }];
  }));
  return (
    <section className="graph-transfer-preview" aria-label="Verified transfer preview">
      <div className="graph-transfer-preview-heading">
        <span className="graph-transfer-ready"><Check size={15} aria-hidden="true" /> Access checked</span>
        <p>We'll check for changes before delivery.</p>
      </div>
      <dl className="graph-transfer-counts">
        <div><dt>Records</dt><dd>{preview.records.length.toLocaleString()}</dd></div>
        <div><dt>Relationships</dt><dd>{preview.relationships.length.toLocaleString()}</dd></div>
        <div><dt>Source links</dt><dd>{preview.sourceMemberships.toLocaleString()}</dd></div>
        <div><dt>Original files</dt><dd>{preview.originalDigests.toLocaleString()}</dd></div>
      </dl>
      {preview.geographic && <p className="graph-transfer-note">
        World Map can place {preview.geographic.placed} of {preview.records.length} records.
        {preview.geographic.unlocated > 0 && preview.geographic.hasRecordList && ' The rest stay in the list with their links.'}
      </p>}
      {preview.figure === 'omitted-bounded' && <p className="graph-transfer-note">The complete tables are included. The diagram exceeds this report’s figure bounds and is omitted.</p>}
      {preview.relationships.length>0&&preview.figure!=='omitted-bounded'&&<GraphFigure graph={{
        items:preview.records.map(({id,title})=>({objectId:id,title})),
        relations:preview.relationships.map(({id,sourceId,targetId,status,direction})=>({relationId:id,
          sourceObjectId:sourceId,targetObjectId:targetId,status,direction})),
      }}/>}
      <details className="graph-transfer-disclosure" open={preview.records.length <= 8 && !preview.relationships.length}>
        <summary><Network size={15} aria-hidden="true" /> Records <span>{preview.records.length}</span></summary>
        <ul className="graph-transfer-records">
          {preview.records.map(record => <li key={record.id}>
            <strong>{records.get(record.id)?.name}</strong>
            <details className="graph-transfer-record-id" open={records.get(record.id)?.duplicate}>
              <summary>Version {record.revision} · Record ID</summary><code>{record.id}</code>
            </details>
            {record.operator&&<span>Operator record · no publisher source</span>}
            <span>{[record.kind, record.subtype, record.reviewStatus, record.epistemicClass].filter(Boolean).map(value => human(value!)).join(' · ')}</span>
          </li>)}
        </ul>
      </details>
      <details className="graph-transfer-disclosure" open={preview.relationships.length > 0 && preview.relationships.length <= 4}>
        <summary><ArrowLeftRight size={15} aria-hidden="true" /> Relationships <span>{preview.relationships.length}</span></summary>
        {preview.relationships.length ? <ul className="graph-transfer-links">
          {preview.relationships.map(relation => {
            const Direction = relation.direction === 'symmetric' ? ArrowLeftRight : ArrowDown;
            return <li key={relation.id}>
              <div className="graph-transfer-link-endpoint">{records.get(relation.sourceId)?.name}{records.get(relation.sourceId)?.duplicate && <small className="graph-transfer-record-id">{relation.sourceId}</small>}</div>
              <div className="graph-transfer-link-direction">
                <Direction size={14} aria-hidden="true" />
                <span>{relation.label || human(relation.relationType)} · {relation.direction === 'symmetric' ? 'Both ways' : 'Directed to'}</span>
              </div>
              <div className="graph-transfer-link-endpoint">{records.get(relation.targetId)?.name}{records.get(relation.targetId)?.duplicate && <small className="graph-transfer-record-id">{relation.targetId}</small>}</div>
              <span className="graph-transfer-record-id">{relation.id}{relation.revision!=null&&' · revision '+relation.revision}</span>
              <p>{[relation.relationType, relation.status, relation.epistemicStatus, relation.validationStatus, relation.basis, relation.scheme]
                .filter(Boolean).map(value => human(value!)).join(' · ')}</p>
              {(relation.validFrom || relation.validTo) && <p>{graphValidity(relation)}</p>}
            </li>;
          })}
        </ul> : <p className="graph-transfer-note">This selection contains records only.</p>}
      </details>
      <p className="graph-transfer-witness-note"><FileText size={14} aria-hidden="true" /> Counts include repeated sources and files across records and links.</p>
    </section>
  );
}
