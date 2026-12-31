import { noJson } from '../../../../shared/noJson';
import { useEffect, useState } from 'react';
import { ArrowUpRight, Network } from 'lucide-react';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { intelRuntimeClient } from '../../../../application/clients/intelRuntimeClient';
import { useAppStore } from '../../../../store/useAppStore';
import { openAlcoArticleInReader } from '../lib/newsReader';
import type { IssuerRelationships as Relationships, BusinessLinkGroup, IssuerBusinessLink } from '../../server/market/issuerRelationships';

const GROUP_TITLE: Record<BusinessLinkGroup, string> = {
  suppliers: 'Suppliers', customers: 'Customers', competitors: 'Competitors', owns: 'Owns', owned_by: 'Owned by',
  depends_on: 'Depends on', depended_on_by: 'Depended on by', people: 'People', other: 'Other reported links',
};
const PER_GROUP = 5;
const day = (iso: string) => { const at = Date.parse(iso); return Number.isFinite(at) ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''; };

/** F-331 (7 Dec 2026): the issuer's suppliers, customers, competitors, owners and people as Unified Memory records them,
 * each with its wording, quote, review state and source article. A company record extracted from reporting under the
 * same name is offered for a decision, never linked by name: "This is …" uses the existing reversible merge (with Undo
 * here), "Not this company" records a keep-separate decision. Opening the card never runs a model or a provider call. */
export function IssuerRelationships({ symbol, issuerLabel }: { symbol: string; issuerLabel: string }) {
  const openWindow = useAppStore((state) => state.openWindow);
  const [view, setView] = useState<{ state: 'loading' } | { state: 'ready'; value: Relationships } | { state: 'failed'; reason: string }>({ state: 'loading' });
  const [epoch, setEpoch] = useState(0), [busy, setBusy] = useState(''), [note, setNote] = useState<{ text: string; mergeId?: string } | null>(null);
  const [open, setOpen] = useState<Set<BusinessLinkGroup>>(new Set());
  useEffect(() => {
    const owner = new AbortController();
    setView((current) => current.state === 'ready' ? current : { state: 'loading' });
    fetch(`/api/market/issuer/relationships?symbol=${encodeURIComponent(symbol)}`, { credentials: 'same-origin', signal: owner.signal })
      .then(async (response) => { const body = await response.json().catch(noJson); if (!response.ok) throw Error(body?.error || `Business relationships unavailable (${response.status}).`); return body as Relationships; })
      .then((value) => { if (!owner.signal.aborted) setView({ state: 'ready', value: { ...value, links: value.links || [], candidates: value.candidates || [] } }); })
      .catch((error) => { if (!owner.signal.aborted) setView({ state: 'failed', reason: error instanceof Error ? error.message : 'Business relationships unavailable.' }); });
    return () => owner.abort();
  }, [symbol, epoch]);
  useEffect(() => { setView({ state: 'loading' }); setNote(null); setOpen(new Set()); }, [symbol]);
  const changed = () => { window.dispatchEvent(new Event('world-memory:invalidated')); setEpoch((value) => value + 1); };
  const decide = async (candidateId: string, label: string, same: boolean) => {
    const issuerId = view.state === 'ready' ? view.value.issuer?.objectId : '';
    if (!issuerId) return;
    setBusy(candidateId); setNote(null);
    try {
      if (same) {
        const result = await intelRuntimeClient.mergeWorldMemoryObjects(issuerId, candidateId, 'stock_desk_issuer_identity_review');
        setNote({ text: `${label} is now part of ${issuerLabel}; its reported links are shown here.`, mergeId: result.report?.mergeId });
      } else {
        await intelRuntimeClient.keepWorldMemoryEntitiesSeparate(issuerId, candidateId, 'stock_desk_issuer_identity_review');
        setNote({ text: `${label} is kept apart from ${issuerLabel} and is not offered again.` });
      }
      changed();
    } catch (error) { setNote({ text: error instanceof Error ? error.message : 'The decision was not saved.' }); }
    finally { setBusy(''); }
  };
  const undo = async (mergeId: string) => {
    setBusy(mergeId);
    try { await intelRuntimeClient.reverseWorldMemoryMerge(mergeId, 'stock_desk_issuer_identity_review_undo'); setNote({ text: 'The merge is undone; the two records are separate again.' }); changed(); }
    catch (error) { setNote({ text: error instanceof Error ? error.message : 'The merge could not be undone.' }); }
    finally { setBusy(''); }
  };
  const openRecord = (link: IssuerBusinessLink) => openWindow('neural-map', 'Neural Map', { initialEntityId: link.counterpart.objectId, initialEntityLabel: link.counterpart.label, initialIncludeNeighbours: true });
  const groups = view.state === 'ready' ? [...new Set(view.value.links.map((link) => link.group))] : [];
  return (
    <section className="stock-issuer-business" aria-label={`${issuerLabel} business relationships`}>
      <h4><Network size={13} aria-hidden="true" /> Business relationships</h4>
      {view.state === 'loading' && <LoadingSkeleton label="Reading business relationships in Memory" shape="lines" count={2} />}
      {view.state === 'failed' && <p className="stock-issuer-quiet" role="status">{view.reason} <button type="button" className="stock-issuer-inline" onClick={() => setEpoch((value) => value + 1)}>Try again</button></p>}
      {view.state === 'ready' && <>
        {view.value.candidates.map((candidate) => (
          <div key={candidate.objectId} className="stock-issuer-candidate" role="group" aria-label={`Possible match: ${candidate.label}`}>
            <p><strong>{candidate.label}</strong> has {candidate.businessLinks === 1 ? '1 reported business link' : `${candidate.businessLinks} reported business links`}. Same name as {issuerLabel}, not verified.</p>
            <div className="stock-issuer-actions">
              <button type="button" disabled={Boolean(busy)} onClick={() => void decide(candidate.objectId, candidate.label, true)}>This is {issuerLabel}</button>
              <button type="button" disabled={Boolean(busy)} onClick={() => void decide(candidate.objectId, candidate.label, false)}>Not this company</button>
            </div>
          </div>
        ))}
        {note && <p className="stock-issuer-quiet" role="status">{note.text}{note.mergeId && <> <button type="button" className="stock-issuer-inline" disabled={Boolean(busy)} onClick={() => void undo(note.mergeId!)}>Undo</button></>}</p>}
        {!view.value.links.length && <p className="stock-issuer-quiet">No supplier, customer or competitor links in Memory yet. They come from articles that Reader or background extraction has read.</p>}
        {groups.map((group) => {
          const links = view.value.links.filter((link) => link.group === group), shown = open.has(group) ? links : links.slice(0, PER_GROUP);
          return (
            <div key={group} className="stock-issuer-group">
              <h5>{GROUP_TITLE[group]} <span>{links.length}</span></h5>
              <ul>
                {shown.map((link) => (
                  <li key={link.counterpart.objectId}>
                    <button type="button" className="stock-issuer-counterpart" aria-label={`Open ${link.counterpart.label} in Neural Map`} onClick={() => openRecord(link)}>{link.counterpart.label}<ArrowUpRight size={12} aria-hidden="true" /></button>
                    {link.statements.slice(0, 2).map((statement) => (
                      <div key={statement.relationId} className="stock-issuer-statement">
                        <p>{statement.text} <span className="stock-issuer-state">{statement.reviewed ? 'Reviewed' : 'As reported, not reviewed'}</span></p>
                        {statement.quote && <blockquote>“{statement.quote}”</blockquote>}
                        {statement.source && <div className="stock-issuer-source">
                          {statement.source.url
                            ? <button type="button" className="stock-issuer-counterpart" aria-label={`Read ${statement.source.title || 'the source'} in Reader`} onClick={() => openAlcoArticleInReader(openWindow, { url: statement.source!.url, title: statement.source!.title || statement.source!.url, source: statement.source!.publisher, pubDate: statement.source!.publishedAt })}>{statement.source.title || 'Read the source'}<ArrowUpRight size={12} aria-hidden="true" /></button>
                            : statement.source.title && <p>{statement.source.title}</p>}
                          {(statement.source.publisher || statement.source.publishedAt) && <p className="stock-issuer-quiet">{[statement.source.publisher, day(statement.source.publishedAt)].filter(Boolean).join(' · ')}</p>}
                        </div>}
                      </div>
                    ))}
                    {link.statements.length > 2 && <p className="stock-issuer-quiet">{link.statements.length - 2} more {link.statements.length - 2 === 1 ? 'report' : 'reports'} in Neural Map.</p>}
                  </li>
                ))}
              </ul>
              {links.length > PER_GROUP && <button type="button" className="stock-issuer-inline" onClick={() => setOpen((current) => { const next = new Set(current); if (next.has(group)) next.delete(group); else next.add(group); return next; })}>{open.has(group) ? 'Show fewer' : `Show all ${links.length}`}</button>}
            </div>
          );
        })}
      </>}
    </section>
  );
}
