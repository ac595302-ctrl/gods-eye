import { Suspense, useEffect, useMemo, useState } from 'react';
import { lazy } from '../../lazyView';
import type { ResearchCitation } from '../../../shared/externalResearch';
import type { ChatTurn } from '../../../features/ask-ai/ui/research/ResearchPanel';
import { checkNumbersTool } from '../shared/studioTools';
import { drawingTexts, withoutScaleMarks } from '../shared/drawingText';

const InlineResearchScene = lazy(() => import('../../../features/ask-ai/ui/research/InlineResearchScene'));

/** A proposed drawing as it will stand in the report: the real one, run in its isolated frame. Under it, the values it
 * shows that the report does not state, so that the person sees a new figure before it goes in. */
export default function DrawingChange({ code, title, citations, known, onFailed }: {
  code: string;
  title: string;
  citations: ResearchCitation[];
  /** The numbers of the report and of the live data that the request read. */
  known: readonly number[];
  /** The program does not run: the change should not be applied. */
  onFailed(): void;
}) {
  const turn = useMemo<ChatTurn>(() => ({ id: `drawing:${title}`, engine: 'codex', question: title, answer: '', streamedText: '', state: 'completed', traces: [], citations }), [title, citations]);
  const [other, setOther] = useState<string[]>([]);
  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      try {
        const { executeSceneProgram, sceneProgramSource } = await import('../../../features/ask-ai/runtime/sceneProgram');
        const result = await executeSceneProgram(sceneProgramSource(code, citations, 'report', {}, null), stop.signal);
        if (stop.signal.aborted) return;
        const checked = checkNumbersTool({ proseSegments: withoutScaleMarks(drawingTexts(result.html)).map(text => ({ location: title, text })), knownNumbers: known });
        setOther([...new Set(checked.unsourced.map(item => item.text.trim()))].slice(0, 12));
      } catch { if (!stop.signal.aborted) onFailed(); }
    })();
    return () => stop.abort();
    // The callback is new on each render; the drawing is not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, citations, known, title]);
  return (
    <div className="ge-ai-drawing">
      <Suspense fallback={<p className="ge-ai-drawing-wait" role="status">Opening the drawing…</p>}>
        <InlineResearchScene code={code} turn={turn} active onActivate={() => undefined} onOpenCitation={() => undefined} quote="" />
      </Suspense>
      {other.length > 0 && <p className="ge-ai-drawing-note">Not stated in the report: {other.join(' · ')}. Check that these are calculations before you apply.</p>}
    </div>
  );
}
