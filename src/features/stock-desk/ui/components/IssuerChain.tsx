import { noJson } from '../../../../shared/noJson';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { Suspense, useEffect, useState } from 'react';
import { Building2, Fingerprint } from 'lucide-react';
import UniversalHandoffMenu from '../../../unified-memory/ui/UniversalHandoffMenuLazy';
import { RelatedMemory } from '../../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { lazy } from '../../../../platform/lazyView';
import { useAppStore } from '../../../../store/useAppStore';
import { IssuerRelationships } from './IssuerRelationships';
import './issuerChain.css';
const FollowControl = lazy(() => import('../../../unified-memory/ui/attention/FollowControl'));

type SavedIdentifiers = { cik?: string; registrantName?: string; secUrl?: string; formerNames?: Array<{ name: string; from: string; to: string }>; exchanges?: string[]; stateOfIncorporation?: string; sicDescription?: string;
  figi?: string; compositeFigi?: string; shareClassFigi?: string; securityType?: string; retrievedAt?: string };
type IssuerLink = { symbol: string; instrument: { objectId: string; label: string } | null; issuer: { objectId: string; label: string; basis: string } | null; identifiers?: SavedIdentifiers };
const year = (iso: string) => iso ? iso.slice(0, 4) : '';

/** Instrument → issuer → reporting (owner, 20 Nov 2026). The issuer is the organization the retained
 * equity profile names; the card says so, hands issuer and instrument on together through the shared Handoff menu
 * (Neural Map, Unified Files, World Map, Intel Search, Report Studio), and lists reporting about the issuer from
 * Unified Memory. */
export function IssuerChain({ symbol, companyName }: { symbol: string; companyName?: string }) {
  const openWindow = useAppStore((state) => state.openWindow);
  const [link, setLink] = useState<{ state: 'loading' } | { state: 'ready'; value: IssuerLink } | { state: 'failed'; reason: string }>({ state: 'loading' });
  const [lookup, setLookup] = useState<{ busy: boolean; notes: string[] }>({ busy: false, notes: [] }), [epoch, setEpoch] = useState(0);
  // Asks SEC EDGAR and OpenFIGI only when the operator presses the button; the answer is saved on the records.
  const lookUp = async () => {
    setLookup({ busy: true, notes: [] });
    try {
      const response = await fetch('/api/market/issuer/identifiers', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol }) });
      const body = await response.json().catch(noJson);
      if (!response.ok) throw Error(body?.error || `Identifier lookup failed (${response.status}).`);
      // The ISIN/CUSIP limit is already stated in the Source row; the notes keep only what is new.
      setLookup({ busy: false, notes: [body.secNote, body.figiNote, ...(body.notes || [])].filter((note: unknown): note is string => typeof note === 'string' && !note.startsWith('ISIN and CUSIP')).slice(0, 4) });
      window.dispatchEvent(new Event('world-memory:invalidated')); setEpoch((value) => value + 1);
    } catch (error) { setLookup({ busy: false, notes: [error instanceof Error ? error.message : 'Identifier lookup failed.'] }); }
  };
  useEffect(() => {
    const owner = new AbortController();
    setLink({ state: 'loading' });
    fetch(`/api/market/issuer?symbol=${encodeURIComponent(symbol)}`, { credentials: 'same-origin', signal: owner.signal })
      .then(async (response) => { const body = await response.json().catch(noJson); if (!response.ok) throw Error(body?.error || `Issuer lookup failed (${response.status}).`); return body as IssuerLink; })
      .then((value) => { if (!owner.signal.aborted) setLink({ state: 'ready', value: { symbol: value?.symbol || symbol, instrument: value?.instrument || null, issuer: value?.issuer || null, identifiers: value?.identifiers || {} } }); })
      .catch((error) => { if (!owner.signal.aborted) setLink({ state: 'failed', reason: error instanceof Error ? error.message : 'Issuer lookup failed.' }); });
    return () => owner.abort();
  }, [symbol, epoch]);
  const issuer = link.state === 'ready' ? link.value.issuer : null;
  const instrument = link.state === 'ready' ? link.value.instrument : null;
  const ids = link.state === 'ready' ? link.value.identifiers : undefined;
  const reportingQuery = issuer?.label || [symbol, companyName].filter(Boolean).join(' ');
  return (
    <section className="stock-issuer-chain" aria-label={`${symbol} issuer and reporting`}>
      <header><Building2 size={14} aria-hidden="true" /><h3>Issuer</h3></header>
      {link.state === 'loading' && <LoadingSkeleton label="Reading the issuer in Memory" shape="lines" count={3} />}
      {link.state === 'failed' && <p className="stock-issuer-quiet">{link.reason}</p>}
      {link.state === 'ready' && (issuer ? <>
        <p className="stock-issuer-name">{issuer.label}</p>
        <p className="stock-issuer-quiet">{issuer.basis}</p>
        {/* Follow the company (its issuer record), not the ticker: news, events and people linked to it show as new.
            Follow and Handoff share one row in the card's control size (4 Dec 2026). */}
        <div className="stock-issuer-actions">
        <Suspense fallback={null}><FollowControl compact objectId={issuer.objectId} label={issuer.label} onOpen={() => openWindow('files', 'Unified Files', { objectId: issuer.objectId, focus: 'following' })} /></Suspense>
        {/* The same Open in / Send to menu as every other feature, for the instrument and its issuer together. */}
        <UniversalHandoffMenu origin="alco" className="stock-issuer-handoff" records={[
          ...(instrument ? [{ id: instrument.objectId, displayLabel: instrument.label, kind: 'entity', subtype: 'market_instrument', metadata: { symbol } }] : []),
          { id: issuer.objectId, displayLabel: issuer.label, kind: 'entity', subtype: 'organization' }]} />
        </div>
        {ids?.cik || ids?.figi ? <dl className="stock-issuer-ids" aria-label={`${symbol} public identifiers`}>
          {ids.cik && <><dt>SEC CIK</dt><dd>{ids.secUrl ? <a href={ids.secUrl} target="_blank" rel="noreferrer">{ids.cik}</a> : ids.cik}{ids.registrantName ? ` · ${ids.registrantName}` : ''}{ids.stateOfIncorporation ? ` · incorporated ${ids.stateOfIncorporation}` : ''}</dd></>}
          {!!ids.formerNames?.length && <><dt>Former names</dt><dd>{ids.formerNames.slice(0, 4).map((item) => `${item.name} (${year(item.from)}–${year(item.to)})`).join(' · ')}</dd></>}
          {ids.figi && <><dt>FIGI</dt><dd>{ids.figi}{ids.shareClassFigi ? ` · share class ${ids.shareClassFigi}` : ''}{ids.securityType ? ` · ${ids.securityType}` : ''}</dd></>}
          <dt>Source</dt><dd>{[ids.cik && 'SEC EDGAR', ids.figi && 'OpenFIGI'].filter(Boolean).join(' and ')}{ids.retrievedAt ? `, looked up ${new Date(ids.retrievedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}. ISIN and CUSIP are licensed and not shown.</dd>
        </dl> : <p className="stock-issuer-quiet">No public identifiers saved yet. The lookup asks SEC EDGAR and OpenFIGI (public, free) about {symbol} only and saves the answer on these records.</p>}
        <button type="button" disabled={lookup.busy} onClick={() => void lookUp()}><Fingerprint size={13} aria-hidden="true" /> {lookup.busy ? 'Looking up…' : ids?.cik || ids?.figi ? 'Look up again' : 'Look up public identifiers'}</button>
        {lookup.notes.map((note) => <p key={note} className="stock-issuer-quiet" role="status">{note}</p>)}
        <IssuerRelationships symbol={symbol} issuerLabel={issuer.label} />
      </> : <p className="stock-issuer-quiet">No issuer is recorded for {symbol} yet. It appears once the company profile is saved to Memory; funds and indexes have none.</p>)}
      {reportingQuery && <RelatedMemory featureId="market-terminal" query={reportingQuery} title={issuer ? `${issuer.label} in Memory` : `${symbol} in Memory`} />}
    </section>
  );
}
