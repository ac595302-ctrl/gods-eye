import {useEffect,useState} from 'react';
import {Blocks,LoaderCircle} from 'lucide-react';
import type {ResearchClient} from './researchClient';
import type {ResearchEngineId,ResearchExtensionCatalog} from '../../../../shared/externalResearch';
export default function ResearchAccountExtensions({engine,client}:{engine:ResearchEngineId;client:ResearchClient}) {
  const [catalog, setCatalog] = useState<ResearchExtensionCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [discover, setDiscover] = useState(0);
  useEffect(() => { setCatalog(null); setDiscover(0); setError(''); }, [engine]);
  useEffect(() => {
    if (!discover) return;
    const controller = new AbortController();
    let retired = false, timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 22000);
    setLoading(true); setError('');
    if (!client.getExtensions) { setError('Extension discovery is unavailable.'); setLoading(false); clearTimeout(timer); return; }
    client.getExtensions(engine, controller.signal).then(value => {
      if (!retired && !controller.signal.aborted) setCatalog(value);
    }).catch(reason => {
      if (!retired) setError(timedOut ? 'Extension discovery timed out. Try again.' : reason instanceof Error ? reason.message : 'Discovery failed.');
    }).finally(() => { clearTimeout(timer); if (!retired) setLoading(false); });
    return () => { retired = true; clearTimeout(timer); controller.abort(); };
  }, [discover, engine, client]);
  return <>
    <button type="button" aria-label="Discover account extensions" disabled={loading} onClick={() => setDiscover(value => value + 1)}>{loading ? <LoaderCircle size={17} strokeWidth={1.7} className="research-spin" aria-hidden="true" /> : <Blocks size={17} strokeWidth={1.7} aria-hidden="true" />}{catalog ? 'Read the account again' : 'Account extensions'}</button>
    {loading && <p role="status">Reading native extension metadata…</p>}
    {catalog && <><div className="research-extension-list">{catalog.items.map(item => <details key={`${item.kind}:${item.id}`}><summary><span>{item.name}</span><small>{item.state}</small></summary><p>{item.description}</p><p>{item.callable ? 'Available through the gateway.' : engine === 'codex' ? 'Catalog only · check Plugins in Intel Search for access.' : 'Native only · not callable in this chat.'}</p></details>)}</div><p>{catalog.items.length ? catalog.note : `No native extension metadata returned. ${catalog.note}`}</p></>}
    {error && <p role="alert">{error}</p>}
  </>;
}
