import React from 'react';
import type {MemoryRecord} from '../../../../platform/memory/server/recordDetail';
import {researchOutputUrl} from '../../../../shared/researchOutputUrl';

type Source = MemoryRecord['sources'][number]['source'];

export function articleAddress(source: Source) {
  const meta = source.metadata;
  return researchOutputUrl(meta.normalizedUrl || meta.sourceUrl || meta.url);
}

export function isEntityRecord(data: MemoryRecord) {
  return data.object.kind === 'entity' || data.object.kind === 'source';
}

function excerpt(data: MemoryRecord, source: Source) {
  // Match only evidence attached to this source and this entity. Never use
  // passages from a different edition or a nearby article.
  const mention = data.relations.find(r => r.relationType === 'mentions' &&
    r.targetObjectId === data.object.id && r.originSourceId === source.id && r.status !== 'rejected')
    ?.evidence?.find(e => e.sourceId === source.id && typeof e.text === 'string' &&
      (!e.canonicalRevisionId || e.canonicalRevisionId === source.metadata.canonicalRevisionId));
  const names = [mention?.rawText, data.object.displayLabel, ...(data.object.aliases || [])]
    .filter((n): n is string => typeof n === 'string' && n.trim().length > 1)
    .slice(0, 24).sort((a,b) => b.length - a.length);
  const texts = mention ? [String(mention.text)] : data.chunks.filter(c => c.sourceId === source.id)
    .map(c => c.text || c.preview || '');
  for (const passage of texts) {
    const text = passage.slice(0, 6000).replace(/\s+/g, ' ').trim();
    for (const name of names) {
      const at = text.toLowerCase().indexOf(name.toLowerCase());
      if (at < 0) continue;
      const end = at + name.length;
      if (/[\p{L}\p{N}]/u.test(text[at-1] || '') || /[\p{L}\p{N}]/u.test(text[end] || '')) continue;
      return <blockquote>{at > 85 && '…'}{text.slice(Math.max(0,at-85),at)}
        <mark>{text.slice(at,end)}</mark>{text.slice(end,end+130)}{text.length>end+130 && '…'}</blockquote>;
    }
  }
  return null;
}

export function RelatedReporting({data, source, chosen, disabled, choose, children}: {
  data: MemoryRecord; source?: Source; chosen: boolean; disabled: boolean;
  choose(id: string): void; children: React.ReactNode;
}) {
  const rows = data.sources.map(row => row.source).filter(s => articleAddress(s) &&
    (s.metadata.canonicalRevisionId || s.sourceApp === 'global-feed' || s.id === source?.id));
  if (source && !rows.some(s => s.id === source.id)) rows.push(source);
  if (!rows.length) return null;
  const stamp = (s: Source) => Date.parse(String(s.metadata.publishedAt || '')) || 0;
  rows.sort((a,b) => stamp(b)-stamp(a));
  const context = source && chosen ? excerpt(data,source) : null;
  return <section className="record-reporting" aria-label="Related reporting">
    <h4>Related reporting</h4>
    {rows.map(s => {
      const selected = chosen && s.id === source?.id;
      const date = stamp(s);
      const publisher = s.metadata.publisherDisplayName || s.metadata.publisher;
      return <React.Fragment key={s.id}>
        <button type="button" disabled={disabled} aria-pressed={selected} onClick={()=>choose(s.id)}>
          <small>{[typeof publisher==='string'?publisher:'', date?new Date(date).toLocaleDateString():null]
            .filter(Boolean).join(' · ') || 'Linked source'}</small>
          <strong>{s.title}</strong>
        </button>
        {selected && <div className="record-reporting-selection">
          {context && <><small>Mention in this source</small>{context}</>}
          {children}
        </div>}
      </React.Fragment>;
    })}
    {data.sourceHasMore && <small>More reports are available under Sources.</small>}
  </section>;
}
