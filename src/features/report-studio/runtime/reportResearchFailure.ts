/** Presentation only: retained encrypted turn errors and their outcome stay intact. */
export function reportResearchFailure(error: string, restored = false, state?: 'running' | 'completed' | 'cancelled' | 'failed'): string {
  let message = error;
  if (error === 'Deep Think did not finish its host-observed expert batch. Retry or disable Deep Think for a normal research turn.')
    message = 'This report attempt did not complete its expert review. Partial text and sources are retained. Choose Standard research for the next turn, or Eight-expert review to try again.';
  if (error === 'Deep Think could not prepare its host-observed expert batch. No parallel report was certified. Retry the report; your sources and draft are retained.')
    message = 'The expert review could not be prepared. Your sources and draft are retained. Choose Standard research for the next turn, or Eight-expert review to try again.';
  if (error === 'The signed-in Codex catalog does not qualify this Luna expert setting. Refresh model status or disable Deep Think; no model substitution or API-key fallback was attempted.')
    message = 'The eight-expert setting is unavailable for the signed-in account. Refresh models or choose Standard research. Your sources are retained; no model substitution was attempted.';
  if(error==='Research stopped or reached its time limit.')message='This earlier report stopped before a final answer. The saved result does not distinguish Stop from timeout. Its partial text and source candidates are retained; Prepare retry lets you review the question before sending.';
  return restored ? (state==='cancelled'?'Saved incomplete attempt · ':'Saved failed attempt · ')+message : message;
}
