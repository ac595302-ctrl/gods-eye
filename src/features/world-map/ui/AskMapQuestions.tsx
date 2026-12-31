import { useMemo } from 'react';
import type { MapResearchSnapshot } from '../../../shared/mapResearch';
import { askMapHudModel } from '../runtime/askMapHudModel';
import './askMapQuestions.css';

/** Questions about this view, by the composer in Ask Map's full view (owner, 29 Nov 2026: the questions belong with
 * the conversation, not in a card on the far side of the map). Choosing one only fills the composer. */
export default function AskMapQuestions({ snapshot, capturedAt, onAsk }: { snapshot: MapResearchSnapshot | null; capturedAt: number; onAsk(question: string): void }) {
  const questions = useMemo(() => askMapHudModel(snapshot, capturedAt || Date.now()).questions, [snapshot, capturedAt]);
  return <ul className="ask-map-questions" aria-label="Questions about this view">
    {questions.map(question => <li key={question}><button type="button" onClick={() => onAsk(question)}>{question}</button></li>)}
  </ul>;
}
