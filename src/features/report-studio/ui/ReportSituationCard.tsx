
import React, { useEffect, useRef, useState } from 'react';
import type { ResearchCitation } from '../../../shared/externalResearch';
import type { AnswerSceneContext } from '../../ask-ai/ui/research/ResearchAnswer';
import InlineResearchScene from '../../ask-ai/ui/research/InlineResearchScene';
import { MAP_ARTICLE_CHANGED } from '../contracts/reportArticles';
import { CARD_UNAVAILABLE, confirmedCardCode, type CardReport } from '../runtime/reportCard';

/** Re-read the exact saved view and reconstruct the card before the scene
 * sandbox sees it. Relinquish the live frame on invalidation or when hidden. */
export default function ReportSituationCard({ report, supplied, context, onOpenCitation }: {
  report: CardReport; supplied: string; context: AnswerSceneContext; onOpenCitation(citation: ResearchCitation): void;
}) {
  const place = useRef<HTMLDivElement>(null), [attempt, retry] = useState(0);
  const [checked, setChecked] = useState<{ report: CardReport; supplied: string; code?: string; reason?: string }>();
  useEffect(() => {
    const doc = place.current?.ownerDocument, host = doc?.defaultView;
    if (!doc || !host) return;
    let owner: AbortController | undefined, timer: number | undefined;
    const reset = () => {
      host.clearTimeout(timer);
      owner?.abort();
      setChecked(undefined);
    };
    const check = () => {
      reset();
      if (doc.hidden) return;
      const request = new AbortController();
      owner = request;
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]);
      void confirmedCardCode(report, supplied, signal).then(code => {
        if (!request.signal.aborted) setChecked({ report, supplied, code });
      }, (error: unknown) => {
        const reason = error instanceof Error && error.message === MAP_ARTICLE_CHANGED
          ? 'This is a historical snapshot. ' + MAP_ARTICLE_CHANGED : CARD_UNAVAILABLE;
        if (!request.signal.aborted) setChecked({ report, supplied, reason });
      });
    };
    const later = () => { reset(); timer = host.setTimeout(check, 150); };
    doc.addEventListener('visibilitychange', later);
    host.addEventListener('focus', later);
    window.addEventListener('world-memory:invalidated', later);
    check();
    return () => {
      owner?.abort();
      host.clearTimeout(timer);
      doc.removeEventListener('visibilitychange', later);
      host.removeEventListener('focus', later);
      window.removeEventListener('world-memory:invalidated', later);
    };
  }, [report, supplied, attempt]);
  const result = checked?.report === report && checked.supplied === supplied ? checked : undefined;
  return <div className="studio-situation-card" ref={place} role="group" aria-label="Saved situation card">
    {result?.code ? <InlineResearchScene code={result.code} {...context} quote="" frameTitle="World Map situation and operator checks" onOpenCitation={onOpenCitation}/>
      : <p role="status" className="studio-draft-disclaimer">{result ? result.reason : 'Checking the saved situation…'}
        {result && <> <button className="ge-btn ge-btn-small" type="button" onClick={() => retry(n => n + 1)}>Retry card</button></>}</p>}
  </div>;
}
