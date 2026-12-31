import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, GitMerge, Loader2, Split, Undo2 } from 'lucide-react';
import { intelRuntimeClient } from '../../../../application/clients/intelRuntimeClient';
import type { WorldMemoryIdentityCandidate } from '../../../../types/worldMemory';
import { identityEvidence, identityRuleStrength } from './identityEvidence';
import { addComparisons, groupComparisons } from './identityComparisons';
import './identityReview.css';

type RowState =
  | { kind: 'idle' }
  | { kind: 'confirm-merge' }
  | { kind: 'busy'; label: string }
  | { kind: 'merged'; mergeId: string; survivor: string }
  | { kind: 'separate' }
  | { kind: 'undone' }
  | { kind: 'failed'; message: string };

type Lane = 'mentions' | 'records';
const PAGE = 20;
/** Record-level pairs (existing records) use the object merge and keep-separate routes. */
const isRecordPair = (candidate: WorldMemoryIdentityCandidate) => candidate.id.startsWith('obj:');
const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/** The identity review queue (B4): possible duplicates with plain per-field evidence and three decisions.
 * Merge is audited and can be undone; Keep separate is lasting. Nothing merges without the operator. */
export default function IdentityReviewQueue({ onOpenRecord, onChanged }: { onOpenRecord?: (objectId: string) => void; onChanged?: () => void | Promise<void> }) {
  const [rows, setRows] = useState<WorldMemoryIdentityCandidate[]>([]);
  const [states, setStates] = useState<Record<string, RowState>>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState({mentions:true,records:true});
  const [issues, setIssues] = useState({mentions:'',records:''});
  const [expanded,setExpanded] = useState<string[]>([]);
  const readers = useRef<Partial<Record<Lane,AbortController>>>({});
  const [batch, setBatch] = useState<'idle' | 'confirm' | 'running'>('idle');

  // A short page of pending mentions and a scan of existing records have very
  // different costs. Each can be read, retried and retired independently.
  const load = useCallback(async (lane: Lane, next?: string) => {
    readers.current[lane]?.abort();
    const controller = new AbortController();
    readers.current[lane] = controller;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(45_000)]);
    setLoading(current=>({...current,[lane]:true}));
    setIssues(current=>({...current,[lane]:''}));
    try {
      const page = lane === 'mentions'
        ? await intelRuntimeClient.listWorldMemoryIdentityCandidatePage({status:'review',limit:PAGE,cursor:next,signal})
        : await intelRuntimeClient.listWorldMemoryObjectIdentityCandidates(100,signal);
      if (controller.signal.aborted) return;
      if (!Array.isArray(page?.candidates)) throw Error('This part of the review could not be read.');
      setRows(current=>addComparisons(current,page.candidates));
      if ('hasNext' in page && 'nextCursor' in page) setCursor(page.hasNext && typeof page.nextCursor==='string' ? page.nextCursor : null);
    } catch (error) {
      if (!controller.signal.aborted) setIssues(current=>({...current,[lane]:message(error,'Possible duplicates could not be read.')}));
    } finally {
      if (!controller.signal.aborted) setLoading(current=>({...current,[lane]:false}));
    }
  }, []);
  useEffect(() => {
    void load('mentions');
    void load('records');
    return () => { readers.current.mentions?.abort(); readers.current.records?.abort(); };
  }, [load]);

  const setRow = (id: string, state: RowState) => setStates((current) => ({ ...current, [id]: state }));
  const merge = async (candidate: WorldMemoryIdentityCandidate) => {
    setRow(candidate.id, { kind: 'busy', label: 'Merging…' });
    try {
      const result = isRecordPair(candidate)
        ? await intelRuntimeClient.mergeWorldMemoryObjects(candidate.leftObjectId, candidate.rightObjectId, 'identity_review_queue')
        : await intelRuntimeClient.mergeWorldMemoryIdentityCandidate(candidate.id, 'identity_review_queue');
      setRow(candidate.id, { kind: 'merged', mergeId: String(result.report?.mergeId || ''), survivor: result.object?.displayLabel || candidate.leftLabel });
      await onChanged?.();
    } catch (error) { setRow(candidate.id, { kind: 'failed', message: message(error, 'The merge was not saved. Both records are unchanged.') }); }
  };
  const keepSeparate = async (candidate: WorldMemoryIdentityCandidate) => {
    setRow(candidate.id, { kind: 'busy', label: 'Saving…' });
    try { if (isRecordPair(candidate)) await intelRuntimeClient.keepWorldMemoryEntitiesSeparate(candidate.leftObjectId, candidate.rightObjectId, 'identity_review_queue'); else await intelRuntimeClient.reviewWorldMemoryIdentityCandidate(candidate.id, 'rejected'); setRow(candidate.id, { kind: 'separate' }); await onChanged?.(); }
    catch (error) { setRow(candidate.id, { kind: 'failed', message: message(error, 'The decision was not saved.') }); }
  };
  const undo = async (candidate: WorldMemoryIdentityCandidate, mergeId: string) => {
    setRow(candidate.id, { kind: 'busy', label: 'Undoing…' });
    try { await intelRuntimeClient.reverseWorldMemoryMerge(mergeId, 'Undone from the identity review queue'); setRow(candidate.id, { kind: 'undone' }); await onChanged?.(); }
    catch (error) { setRow(candidate.id, { kind: 'failed', message: message(error, 'The merge could not be undone here. Use Past corrections.') }); }
  };

  const complete = !loading.records && !loading.mentions && !issues.mentions && !issues.records;
  const groups = groupComparisons(rows);
  const strong = rows.filter((candidate) => identityRuleStrength(candidate.candidateScore) === 'Strong' && (states[candidate.id]?.kind ?? 'idle') === 'idle');
  const mergeStrong = async () => {
    setBatch('running');
    for (const candidate of strong) await merge(candidate);
    setBatch('idle');
  };
  return (
    <section className="identity-review" aria-label="Possible duplicates">
      <p className="identity-review-intro">Compare the evidence for each pair. You can undo a merge. Keep separate applies to future reporting too.</p>
      {loading.mentions && !cursor && <p className="identity-review-quiet" role="status">Reading suggested names…</p>}
      {loading.records && <p className="identity-review-quiet" role="status">Checking existing records and articles…</p>}
      {(['mentions','records'] as const).map(lane=>issues[lane] && <p key={lane} className="identity-review-problem" role="alert">
        {lane==='mentions'?'Name suggestions':'Record suggestions'} unavailable. {issues[lane]}
        <button type="button" onClick={()=>void load(lane,lane==='mentions'?cursor||undefined:undefined)}>Try again</button>
      </p>)}
      {complete && !rows.length && !cursor && <p className="identity-review-quiet">No possible duplicates are waiting.</p>}
      {!rows.length && cursor && <p className="identity-review-quiet">No open comparisons on this page. More names are available.</p>}
      {complete && (strong.length >= 2 || batch==='running') && <div className="identity-review-batch">
        {batch === 'idle' && <button type="button" onClick={() => setBatch('confirm')}><GitMerge size={13} aria-hidden="true" />Merge all {strong.length} strong matches</button>}
        {batch === 'confirm' && <>
          <span className="identity-review-note">Merge {strong.length} pairs with strong evidence (same identifier or the same article received twice)? Each merge can be undone.</span>
          <button type="button" className="is-primary" onClick={() => void mergeStrong()}>Merge {strong.length}</button>
          <button type="button" onClick={() => setBatch('idle')}>Cancel</button>
        </>}
        {batch === 'running' && <span className="identity-review-note" role="status"><Loader2 size={13} className="identity-review-spin" aria-hidden="true" />Merging strong matches…</span>}
      </div>}
      <ul>
        {groups.map(group => {
          const anchor = group[0];
          const open = group.length===1 || expanded.includes(anchor.leftObjectId);
          return <li key={anchor.leftObjectId} className="identity-review-group">
            {group.length>1 && <button type="button" className="identity-review-group-toggle"
              aria-expanded={open} onClick={()=>setExpanded(ids=>open?ids.filter(id=>id!==anchor.leftObjectId):[...ids,anchor.leftObjectId])}>
              <strong>{anchor.leftLabel}</strong><span>{group.length} comparisons</span><span>{open?'Hide pairs':'Review pairs'}</span>
            </button>}
            {open && group.map((candidate,position) => {
          const state = states[candidate.id] || { kind: 'idle' };
          const evidence = identityEvidence(candidate);
          const strength = identityRuleStrength(candidate.candidateScore);
          const settled = state.kind === 'merged' || state.kind === 'separate' || state.kind === 'undone';
          return (
            <article key={candidate.id} className="identity-review-pair" data-settled={settled || undefined}>
              {group.length>1 && <small>Pair {position+1} of {group.length}</small>}
              <div className="identity-review-sides">
                {[{ id: candidate.leftObjectId, label: candidate.leftLabel, type: candidate.leftType, summary: candidate.leftSummary }, { id: candidate.rightObjectId, label: candidate.rightLabel, type: candidate.rightType, summary: candidate.rightSummary }].map((side, index) => (
                  <div key={index} className="identity-review-side">
                    <strong title={side.label}>{side.label}</strong>
                    <small>{(side.type || 'record').replace(/[_-]+/g, ' ')}</small>
                    {candidate.leftLabel===candidate.rightLabel && <details><summary>Record ID</summary><code>{side.id}</code></details>}
                    {side.summary && <p className="identity-review-summary" title={side.summary}>{side.summary}</p>}
                    {onOpenRecord && <button type="button" aria-label={`Open ${side.label}`} title="Open the record" onClick={() => onOpenRecord(side.id)}><ArrowUpRight size={13} aria-hidden="true" /></button>}
                  </div>
                ))}
              </div>
              <div className="identity-review-evidence">
                <span className="identity-review-strength" data-strength={strength.toLowerCase()}>{strength} match</span>
                <ul aria-label="Why this pair is here">{evidence.map((line) => <li key={line.text} data-weight={line.weight}>{line.text}</li>)}</ul>
              </div>
              <footer>
                {state.kind === 'idle' && <>
                  <button type="button" onClick={() => setRow(candidate.id, { kind: 'confirm-merge' })}><GitMerge size={13} aria-hidden="true" />Merge</button>
                  <button type="button" onClick={() => void keepSeparate(candidate)}><Split size={13} aria-hidden="true" />Keep separate</button>
                </>}
                {state.kind === 'confirm-merge' && <>
                  <span className="identity-review-note">Merge into “{candidate.leftLabel}”? Links and sources move to one record. You can undo this.</span>
                  <button type="button" className="is-primary" onClick={() => void merge(candidate)}>Merge</button>
                  <button type="button" onClick={() => setRow(candidate.id, { kind: 'idle' })}>Cancel</button>
                </>}
                {state.kind === 'busy' && <span className="identity-review-note" role="status"><Loader2 size={13} className="identity-review-spin" aria-hidden="true" />{state.label}</span>}
                {state.kind === 'merged' && <>
                  <span className="identity-review-note" role="status">Merged into “{state.survivor}”.</span>
                  {state.mergeId && <button type="button" onClick={() => void undo(candidate, state.mergeId)}><Undo2 size={13} aria-hidden="true" />Undo</button>}
                </>}
                {state.kind === 'separate' && <span className="identity-review-note" role="status">Kept separate. This is remembered.</span>}
                {state.kind === 'undone' && <>
                  <span className="identity-review-note" role="status">Merge undone. The two records are separate again and stay separate.</span>
                  <button type="button" onClick={() => void merge(candidate)}><GitMerge size={13} aria-hidden="true" />Merge again</button>
                </>}
                {state.kind === 'failed' && <>
                  <span className="identity-review-problem" role="alert">{state.message}</span>
                  <button type="button" onClick={() => setRow(candidate.id, { kind: 'idle' })}>Back</button>
                </>}
              </footer>
            </article>
          );
            })}
          </li>;
        })}
      </ul>
      {cursor && !issues.mentions && <button type="button" className="identity-review-more" disabled={loading.mentions} onClick={() => void load('mentions',cursor)}>{loading.mentions ? 'Reading…' : 'Show more'}</button>}
    </section>
  );
}
