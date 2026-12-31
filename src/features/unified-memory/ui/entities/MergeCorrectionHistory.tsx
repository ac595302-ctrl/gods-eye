import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { Suspense, useEffect, useState } from "react";
import { lazy } from "../../../../platform/lazyView";
import { intelRuntimeClient } from "../../../../application/clients/intelRuntimeClient";
import "./identityReview.css";
const ReviewedSplitEditor=lazy(()=>import('./ReviewedSplitEditor'));
type Correction = {
  correctionType?:string|null;
  id: string;
  createdAt: string;
  labels: string[];
  reversedAt: string | null;
  primaryObjectId?: string;
  secondaryObjectId?: string;
};
export default function MergeCorrectionHistory({
  revision,
  onChanged,
}: {
  revision: number | null;
  onChanged: () => Promise<void>;
}) {
  const [splitId,setSplitId]=useState('');
  const [loading,setLoading]=useState(true);
  const [rows, setRows] = useState<Correction[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(""),
    [version, setVersion] = useState(0);
  useEffect(() => {
    const owner = new AbortController();
    setLoading(true);setError("");
    void fetch("/api/world-memory/identity/merge-corrections", {
      signal: AbortSignal.any([owner.signal, AbortSignal.timeout(10000)]),
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw Error("Merge history is unavailable.");
        const body = await response.json();
        if (!Array.isArray(body.merges) || body.merges.length > 12)
          throw Error("Unexpected merge history.");
        if (!owner.signal.aborted) setRows(body.merges);
      })
      .catch((e) => {
        if (!owner.signal.aborted) setError(e.message);
      }).finally(()=>{if(!owner.signal.aborted)setLoading(false);});
    return () => owner.abort();
  }, [revision, version]);
  const undo = async (row: Correction) => {
    setBusy(row.id);
    setError("");
    try {
      await intelRuntimeClient.reverseWorldMemoryMerge(
        row.id,
        "Operator requested identity correction from duplicate review.",
      );
      await onChanged();
      setVersion((value) => value + 1);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Correction could not be applied.",
      );
    } finally {
      setBusy("");
    }
  };
  return (
    <section className="memory-merge-history" aria-label="Recent merge history">
      <h3>Recent merge history</h3>
      <p>
        Undo restores original contributions when no later evidence has changed.
        A corrected pair stays separate.
      </p>
            {loading && <p role="status">Reading past corrections…</p>}
      {error && <p role="alert">{error}<button type="button" onClick={()=>setVersion(value=>value+1)}>Try again</button></p>}
      {!splitId && rows.map((row) => (
        <div key={row.id}>
          <span>
            <strong>{row.labels.join(" · ")}</strong>
            <small>{new Date(row.createdAt).toLocaleString()}</small>
          </span>
          <span className="flex flex-wrap gap-2">{row.reversedAt&&row.correctionType!=='reviewed_selective_split'&&row.primaryObjectId&&row.secondaryObjectId&&<button className="neural-command-button" disabled={Boolean(busy)} onClick={async()=>{setBusy(row.id);setError('');try{await intelRuntimeClient.mergeWorldMemoryObjects(row.primaryObjectId!,row.secondaryObjectId!,'reapplied_after_undo');setVersion(value=>value+1);await onChanged();}catch(reason){setError(reason instanceof Error?reason.message:'The merge was not reapplied.');}finally{setBusy('');}}}>Merge again</button>}{!row.reversedAt&&<button className="neural-command-button" disabled={Boolean(busy)} onClick={()=>setSplitId(row.id)}>Review split</button>}<button
            className="neural-command-button"
            disabled={Boolean(busy) || Boolean(row.reversedAt)}
            onClick={() => void undo(row)}
          >
            {row.reversedAt
              ? row.correctionType==='reviewed_selective_split'?"Split reviewed":"Undone"
              : busy === row.id
                ? "Restoring…"
                : "Undo merge"}
          </button></span>
        </div>
      ))}
      {splitId&&<Suspense fallback={<LoadingSkeleton label="Opening split review" shape="lines" />}><ReviewedSplitEditor mergeId={splitId} onClose={()=>setSplitId('')} onChanged={async()=>{await onChanged();setVersion(v=>v+1);}}/></Suspense>}
      {!rows.length && !loading && !error && <p>No recent merges to review.</p>}
    </section>
  );
}
