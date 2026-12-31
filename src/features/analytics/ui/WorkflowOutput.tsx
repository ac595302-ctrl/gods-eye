import { useEffect, useState } from 'react';
import { ArrowUpRight, Workflow } from 'lucide-react';
import { canonicalParentPinSchema } from '../../../shared/canonicalParentPins';
import { useAppStore } from '../../../store/useAppStore';
import type { AnalyticsWorkflowSnapshot } from '../server/workflowOutput';
import './derivedOutput.css';

function CapturedPublisherOriginal({ launch, inputRecordId }: { launch: unknown; inputRecordId: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ text?: string; error?: string }>({});
  useEffect(() => {
    if (!open) return;
    const owner = new AbortController();
    setResult({});
    void fetch('/api/analytics/workflow-outputs/publisher-original', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: owner.signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: launch, inputRecordId }),
    }).then(async response => {
      const value = await response.json();
      if (!response.ok) throw Error(value.error || 'The captured publisher text could not be opened.');
      if (!owner.signal.aborted) setResult({ text: value.text });
    }).catch(error => {
      if (!owner.signal.aborted) setResult({ error: error instanceof Error ? error.message : 'The captured publisher text could not be opened.' });
    });
    return () => owner.abort();
  }, [launch, inputRecordId, open]);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Read captured publisher text</summary>
    {open && (result.error ? <p role="alert">{result.error}</p> : result.text !== undefined
      ? <pre className="derived-output-publisher-text">{result.text}</pre> : <p role="status">Checking the publisher's text…</p>)}
  </details>;
}

export default function WorkflowOutput({ launch, onLibrary, onBack }: { launch: unknown; onLibrary(): void; onBack?(): void }) {
  const openWindow = useAppStore(state => state.openWindow);
  const [invalidation, setInvalidation] = useState(0);
  const [result, setResult] = useState<{ snapshot?: AnalyticsWorkflowSnapshot; error?: string }>({});
  useEffect(() => {
    const invalidate = () => setInvalidation(value => value + 1);
    window.addEventListener('world-memory:invalidated', invalidate);
    return () => window.removeEventListener('world-memory:invalidated', invalidate);
  }, []);

  useEffect(() => {
    const pin = canonicalParentPinSchema.safeParse(launch);
    if (!pin.success) {
      setResult({ error: 'Choose a versioned workflow output in Unified Files.' });
      return;
    }
    const owner = new AbortController();
    setResult({});
    void fetch('/api/analytics/workflow-outputs/open', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: owner.signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pin.data),
    }).then(async response => {
      const value = await response.json();
      if (!response.ok) throw Error(value.error || 'The workflow output could not be opened.');
      if (!owner.signal.aborted) setResult({ snapshot: value });
    }).catch(error => {
      if (!owner.signal.aborted) setResult({ error: error instanceof Error ? error.message : 'The workflow output could not be opened.' });
    });
    return () => owner.abort();
  }, [launch, invalidation]);

  const { snapshot, error } = result;
  return <section className="derived-output" aria-label="Saved workflow result">
    <header>
      <div className="derived-output-heading"><Workflow size={22} /><div><small>Analytics · workflow output</small><h1>{snapshot?.title || 'Saved workflow result'}</h1></div></div>
      <div className="derived-output-actions">
        {onBack && <button type="button" onClick={onBack}>Back to the source</button>}
        <button type="button" onClick={onLibrary}>All outputs</button>
        <button type="button" onClick={() => setInvalidation(value => value + 1)}>Check inputs again</button>
      </div>
    </header>
    {error ? <p role="alert">{error}</p> : !snapshot ? <p role="status">Verifying saved output and source access…</p> :
      <div className="derived-output-body">
        <main><p>{snapshot.summary}</p><details className="derived-output-recipe">
          <summary>Complete captured output</summary><pre>{JSON.stringify(snapshot.capturedOutput, null, 2)}</pre>
        </details></main>
        <aside aria-label="Output inputs and dependency status">
          <section><h2>Saved inputs</h2>
            {snapshot.inputs.map(input => <div className="derived-output-input" key={input.objectId}>
              <strong>{input.title}</strong><small>Revision {input.revision} · {input.changed ? 'Input changed since capture' : 'Matches saved version'}</small>
              {input.publisherOriginal && <CapturedPublisherOriginal launch={launch} inputRecordId={input.objectId} />}
              <button type="button" onClick={() => openWindow('files', 'Unified Files', { objectId: input.objectId })}>Inspect current record <ArrowUpRight size={13} /></button>
            </div>)}
          </section>
        </aside>
      </div>}
  </section>;
}
